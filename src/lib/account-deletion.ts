/**
 * Account & Cloud Data Deletion Engine
 *
 * Implements:
 * 1. deleteCloudData: Paginated batch deletion (chunks of 400) of users/{uid}/threads and users/{uid}/vault with retries.
 * 2. deleteUserAccount: Re-authenticates with Google popup, completely deletes cloud data first,
 *    and only then invokes deleteUser. Aborts and preserves account if cloud deletion fails.
 * 3. purgeAllLocalData: Wipes IndexedDB, localStorage (pebble_/byok_/vault_ keys), sessionStorage, and caches.
 */

import {
  collection,
  getDocs,
  query,
  limit,
  writeBatch,
} from 'firebase/firestore';
import {
  GoogleAuthProvider,
  reauthenticateWithPopup,
  deleteUser,
} from 'firebase/auth';
import { db, auth } from './firebase-client';
import {
  IDB_DATABASE_NAME,
  ALL_IDB_STORES,
  cancelPendingIndexedDbWrites,
  lockWorkspaceEncryptionInMemory,
} from './indexeddb-manager';
import { wipeSyncCryptoKeyFromMemory, setSyncPreferences } from './cloud-sync';
import { executeVaultLock } from './inactivity-watchdog';
import { revokeAll as revokeAllAiConsent } from './ai-consent';

export interface DeletionProgressCallback {
  (stage: string, progressRatio?: number): void;
}

const BATCH_SIZE = 400;
const MAX_RETRIES = 3;

/**
 * Executes an async operation with exponential backoff retry logic
 */
async function retryOperation<T>(
  fn: () => Promise<T>,
  retries = MAX_RETRIES,
  delayMs = 800
): Promise<T> {
  let attempt = 0;
  while (attempt < retries) {
    try {
      return await fn();
    } catch (err) {
      attempt++;
      if (attempt >= retries) throw err;
      await new Promise((r) => setTimeout(r, delayMs * Math.pow(2, attempt - 1)));
    }
  }
  throw new Error('Operation exceeded maximum retry attempts.');
}

/**
 * Paginated batch deletion of a Firestore collection in chunks of 400
 */
async function deleteCollectionInBatches(
  colPath: string,
  onProgress?: DeletionProgressCallback,
  progressLabel?: string
): Promise<number> {
  let totalDeleted = 0;
  let hasMore = true;

  while (hasMore) {
    // Query up to BATCH_SIZE documents
    const q = query(collection(db, colPath), limit(BATCH_SIZE));
    const snapshot = await retryOperation(() => getDocs(q));

    if (snapshot.empty) {
      hasMore = false;
      break;
    }

    const batch = writeBatch(db);
    snapshot.docs.forEach((docSnap) => {
      batch.delete(docSnap.ref);
    });

    await retryOperation(() => batch.commit());

    totalDeleted += snapshot.size;
    if (onProgress && progressLabel) {
      onProgress(`${progressLabel} (${totalDeleted} records removed)`);
    }

    // If fewer than BATCH_SIZE docs were returned, we have finished this collection
    if (snapshot.size < BATCH_SIZE) {
      hasMore = false;
    }
  }

  return totalDeleted;
}

/**
 * Deletes all cloud data for the user in users/{uid}/threads and users/{uid}/vault.
 * Local data is untouched; sync is turned off in caller.
 */
export async function deleteCloudData(
  uid: string,
  onProgress?: DeletionProgressCallback
): Promise<{
  threadsDeleted: number;
  vaultDocsDeleted: number;
  connectionsDeleted?: number;
}> {
  if (!uid) throw new Error('A valid user ID is required to delete cloud data.');

  onProgress?.('Preparing cloud data deletion...', 0.1);

  // 1. Delete all threads in users/{uid}/threads
  onProgress?.('Deleting cloud threads...', 0.3);
  const threadsDeleted = await deleteCollectionInBatches(
    `users/${uid}/threads`,
    onProgress,
    'Deleting cloud threads'
  );

  // 2. Delete all vault entries in users/{uid}/vault
  onProgress?.('Deleting cloud vault & sync metadata...', 0.65);
  const vaultDocsDeleted = await deleteCollectionInBatches(
    `users/${uid}/vault`,
    onProgress,
    'Deleting cloud vault'
  );

  // 3. Delete all Topology 3 virtual connection metadata in users/{uid}/connections
  onProgress?.('Deleting virtual key connection metadata...', 0.85);
  const connectionsDeleted = await deleteCollectionInBatches(
    `users/${uid}/connections`,
    onProgress,
    'Deleting virtual key connections'
  );

  wipeSyncCryptoKeyFromMemory();
  setSyncPreferences(uid, { syncChatsEnabled: false, syncKeysEnabled: false });

  onProgress?.('Cloud data deletion complete.', 1.0);

  return { threadsDeleted, vaultDocsDeleted, connectionsDeleted };
}

/**
 * Fully deletes the user's account:
 * 1. Re-authenticates via Google popup.
 * 2. Deletes all cloud data (threads and vault).
 * 3. Calls deleteUser(currentUser) ONLY after all cloud data was deleted.
 * 4. Optionally purges all local data if requested.
 */
export async function deleteUserAccount(
  options: { wipeLocal: boolean },
  onProgress?: DeletionProgressCallback
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('No signed-in user found. Please sign in to delete your account.');
  }

  const uid = currentUser.uid;

  // Step 1: Re-authenticate with Google
  onProgress?.('Re-authenticating with Google...', 0.1);
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  try {
    await reauthenticateWithPopup(currentUser, provider);
  } catch (authError: any) {
    const code = authError?.code || '';
    if (code === 'auth/popup-closed-by-user') {
      throw new Error('Authentication cancelled: The Google sign-in popup was closed.');
    }
    if (code === 'auth/requires-recent-login') {
      throw new Error('Security verification required: Please sign in again and retry account deletion.');
    }
    if (code === 'auth/network-request-failed') {
      throw new Error('Network error during Google re-authentication. Please check your connection.');
    }
    throw new Error(`Authentication verification failed: ${authError?.message || 'Unknown error'}`);
  }

  // Step 2: Delete cloud data from Firestore first
  onProgress?.('Purging cloud records from Firestore...', 0.4);
  try {
    await deleteCloudData(uid, onProgress);
  } catch (dataError: any) {
    // If data deletion fails, ABORT account deletion so user can inspect or retry.
    throw new Error(
      `Failed to purge cloud data from Firestore: ${dataError?.message || 'Unknown error'}. Your account was NOT deleted and remains protected.`
    );
  }

  // Step 3: ONLY if cloud data was completely wiped, delete the Firebase Auth user
  onProgress?.('Deleting Google account link from app...', 0.85);
  try {
    await deleteUser(currentUser);
  } catch (deleteErr: any) {
    throw new Error(
      `Cloud data was deleted, but account deletion failed: ${deleteErr?.message || 'Unknown error'}. Please retry.`
    );
  }

  // Step 4: If local wipe was requested, purge local storage, IndexedDB, and caches
  if (options.wipeLocal) {
    onProgress?.('Erasing local chats, keys, and device storage...', 0.95);
    await purgeAllLocalData();
  }

  onProgress?.('Your account was deleted successfully.', 1.0);
}

function isAppLocalStorageKey(k: string): boolean {
  return (
    k.startsWith('pebble_') ||
    k.startsWith('byok_') ||
    k.startsWith('vault_') ||
    k.includes('sync') ||
    k.includes('consent')
  );
}

/**
 * Thoroughly purges all local state on this device:
 * - Cancels any pending debounced IndexedDB writes & locks in-memory encryption keys
 * - Wipes the 6 IndexedDB workspace stores and verifies 0 remaining records
 * - Deletes all pebble_*, byok_*, and vault_* keys from localStorage & sessionStorage
 * - Clears application CacheStorage
 * Throws an explicit Error if any storage step fails or leaves residual records.
 */
export async function purgeAllLocalData(): Promise<void> {
  if (typeof window === 'undefined') return;

  // Immediately cancel pending timers and wipe volatile keys in memory
  cancelPendingIndexedDbWrites();
  lockWorkspaceEncryptionInMemory();
  wipeSyncCryptoKeyFromMemory();
  executeVaultLock();
  revokeAllAiConsent();

  const failures: string[] = [];

  // 1. Clear IndexedDB stores and verify they are empty
  if (window.indexedDB) {
    try {
      await new Promise<void>((resolve, reject) => {
        const req = window.indexedDB.open(IDB_DATABASE_NAME);
        req.onsuccess = (e) => {
          const idb = (e.target as IDBOpenDBRequest).result;
          const existingStores = ALL_IDB_STORES.filter((s) =>
            idb.objectStoreNames.contains(s)
          );
          if (existingStores.length === 0) {
            idb.close();
            resolve();
            return;
          }
          try {
            const tx = idb.transaction(existingStores, 'readwrite');
            for (const store of existingStores) {
              tx.objectStore(store).clear();
            }
            tx.oncomplete = () => {
              // Verify all cleared stores have 0 remaining items
              const verifyTx = idb.transaction(existingStores, 'readonly');
              let remainingTotal = 0;
              for (const store of existingStores) {
                const countReq = verifyTx.objectStore(store).count();
                countReq.onsuccess = () => {
                  remainingTotal += countReq.result || 0;
                };
              }
              verifyTx.oncomplete = () => {
                idb.close();
                if (remainingTotal > 0) {
                  reject(
                    new Error(
                      `${remainingTotal} record(s) remained in IndexedDB after clear.`
                    )
                  );
                } else {
                  resolve();
                }
              };
              verifyTx.onerror = () => {
                const err =
                  verifyTx.error ||
                  new Error('Failed to verify IndexedDB store clearance.');
                idb.close();
                reject(err);
              };
            };
            tx.onerror = () => {
              const err =
                tx.error || new Error('Failed to clear IndexedDB stores.');
              idb.close();
              reject(err);
            };
            tx.onabort = () => {
              const err =
                tx.error ||
                new Error('Transaction aborted while clearing IndexedDB stores.');
              idb.close();
              reject(err);
            };
          } catch (txErr) {
            idb.close();
            reject(
              txErr instanceof Error
                ? txErr
                : new Error('Failed to start IndexedDB clear transaction.')
            );
          }
        };
        req.onerror = () =>
          reject(
            req.error || new Error('Failed to open IndexedDB for local data purge.')
          );
        req.onblocked = () =>
          reject(
            new Error(
              'IndexedDB open was blocked by another connection during local data purge.'
            )
          );
      });

      try {
        window.indexedDB.deleteDatabase('pebble_workspace_db');
      } catch {
        // legacy db cleanup is best-effort
      }
    } catch (err) {
      failures.push(
        err instanceof Error ? err.message : 'Failed to erase IndexedDB data.'
      );
    }
  }

  // 2. Clear localStorage keys matching app prefixes and verify removal
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && isAppLocalStorageKey(k)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => window.localStorage.removeItem(k));

    const remainingKeys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && isAppLocalStorageKey(k)) {
        remainingKeys.push(k);
      }
    }
    if (remainingKeys.length > 0) {
      failures.push(
        `Failed to remove ${remainingKeys.length} localStorage key(s): ${remainingKeys.join(', ')}`
      );
    }
  } catch (err) {
    failures.push(
      err instanceof Error ? err.message : 'Failed to clear localStorage.'
    );
  }

  // 3. Clear sessionStorage and verify
  try {
    window.sessionStorage.clear();
    if (window.sessionStorage.length > 0) {
      failures.push('sessionStorage retained items after clear().');
    }
  } catch (err) {
    failures.push(
      err instanceof Error ? err.message : 'Failed to clear sessionStorage.'
    );
  }

  // 4. Purge browser CacheStorage
  try {
    if ('caches' in window) {
      const cacheKeys = await window.caches.keys();
      const results = await Promise.all(
        cacheKeys.map((cName) => window.caches.delete(cName))
      );
      if (results.some((deleted) => !deleted)) {
        failures.push('One or more CacheStorage entries could not be deleted.');
      }
    }
  } catch (err) {
    failures.push(
      err instanceof Error ? err.message : 'Failed to clear CacheStorage.'
    );
  }

  if (failures.length > 0) {
    throw new Error(
      `Local data erasure encountered error(s): ${failures.join(' ')}`
    );
  }
}
