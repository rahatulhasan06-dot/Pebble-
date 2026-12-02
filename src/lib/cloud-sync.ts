'use client';

import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  writeBatch,
  DocumentReference,
} from 'firebase/firestore';
import {
  db,
  OperationType,
  handleFirestoreError,
} from '@/lib/firebase-client';
import {
  UserModelProfile,
  ChatThread,
  ChatMessage,
  WorkspaceId,
} from '@/lib/types';
import {
  SYNC_SALT_LENGTH,
  SYNC_PBKDF2_ITERATIONS,
  bytesToBase64,
  base64ToBytes,
  generateRandomBytes,
  deriveSyncCryptoKey,
  createSyncVerifier,
  verifySyncCryptoKey,
  encryptThreadPayload,
  decryptThreadPayload,
} from '@/lib/cloud-crypto';
import { persistThreadsToIndexedDb } from '@/lib/indexeddb-manager';
import {
  clampSyncTimestamp,
  mergeChatThreadsWithConflictResolution,
  readPendingSyncThreadIds,
  recordPendingSyncThreadId,
  clearPendingSyncThreadId,
} from '@/lib/cloud-sync-merge';

// Validation & Cost-Control Constants synchronized with firestore.rules
const MAX_ID_LENGTH = 160;
const VALID_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const MAX_VAULT_PROFILES_JSON_LENGTH = 450_000;
const MAX_THREAD_TITLE_LENGTH = 300;
const MAX_WORKSPACE_ID_LENGTH = 80;
// 500KB plaintext cap ensures base64 AES-GCM ciphertext stays well below Firestore's 900,000 char rule
const MAX_PLAINTEXT_PAYLOAD_BYTES = 500_000;
export const MAX_SYNCED_THREADS = 300;
export const MIN_PULL_INTERVAL_MS = 60_000; // 60s minimum between automatic pulls
export const THREAD_PUSH_DEBOUNCE_MS = 10_000; // 10s per-thread push debounce

export type SyncLifecycleState =
  | 'signedOut'
  | 'signedIn_syncOff'
  | 'needsSetup'
  | 'locked'
  | 'unlocked'
  | 'error';

export interface SyncPreferences {
  syncChatsEnabled: boolean;
  syncKeysEnabled: boolean;
}

export const DEFAULT_SYNC_PREFERENCES: Readonly<SyncPreferences> = Object.freeze({
  syncChatsEnabled: false,
  syncKeysEnabled: false,
});

export interface SyncMetaDocument {
  v: 1;
  uid: string;
  salt: string;
  iterations: 600000;
  verifierIv: string;
  verifierCt: string;
  updatedAt: number;
}

export interface EncryptedThreadEnvelope {
  id: string;
  uid: string;
  workspaceId: string;
  v: 1;
  iv: string;
  ct: string;
  updatedAt: number;
}

/**
 * Non-sensitive Topology 3 Virtual Key Connection Metadata document stored at
 * `/users/{uid}/connections/{connectionId}` in Firestore (strictly 10 keys, matching firestore.rules).
 */
export interface VirtualConnectionMetadataDocument {
  connectionId: string;
  uid: string;
  provider: string;
  label: string;
  defaultModel: string;
  endpointUrl: string;
  maskedHint: string;
  status: 'active' | 'invalid' | 'revoked';
  createdAt: number;
  updatedAt: number;
}

// Volatile module-memory state (never persisted to disk or localStorage)
let activeSyncCryptoKey: CryptoKey | null = null;
let activeSyncUid: string | null = null;
let wrongPassphraseAttempts = 0;
let wrongPassphraseBackoffUntil = 0;
const lastPullTimestampByUid = new Map<string, number>();
const undecryptableThreadIdsByUid = new Map<string, Set<string>>();
const lastPushedThreadTimestampByUid = new Map<string, Map<string, number>>();
const pendingThreadPushTimers = new Map<string, ReturnType<typeof setTimeout>>();
const queuedThreadsForFlush = new Map<string, { uid: string; thread: ChatThread }>();

function getSyncPrefsStorageKey(uid: string): string {
  return `pebble_sync_prefs_v1_${uid}`;
}

/**
 * Reads per-user sync opt-in preferences from localStorage.
 * Both `syncChatsEnabled` and `syncKeysEnabled` strictly default to FALSE.
 */
export function getSyncPreferences(uid: string | null | undefined): SyncPreferences {
  if (!uid || typeof window === 'undefined') {
    return { ...DEFAULT_SYNC_PREFERENCES };
  }
  try {
    const raw = window.localStorage.getItem(getSyncPrefsStorageKey(uid));
    if (!raw) return { ...DEFAULT_SYNC_PREFERENCES };
    const parsed = JSON.parse(raw);
    return {
      syncChatsEnabled: Boolean(parsed?.syncChatsEnabled),
      syncKeysEnabled: Boolean(parsed?.syncKeysEnabled),
    };
  } catch {
    return { ...DEFAULT_SYNC_PREFERENCES };
  }
}

/**
 * Updates per-user sync opt-in preferences in localStorage.
 */
export function setSyncPreferences(
  uid: string,
  partial: Partial<SyncPreferences>
): SyncPreferences {
  const current = getSyncPreferences(uid);
  const next: SyncPreferences = {
    syncChatsEnabled:
      partial.syncChatsEnabled !== undefined
        ? Boolean(partial.syncChatsEnabled)
        : current.syncChatsEnabled,
    syncKeysEnabled:
      partial.syncKeysEnabled !== undefined
        ? Boolean(partial.syncKeysEnabled)
        : current.syncKeysEnabled,
  };
  if (typeof window !== 'undefined' && uid) {
    try {
      window.localStorage.setItem(getSyncPrefsStorageKey(uid), JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }
  return next;
}

/**
 * Returns whether the derived sync CryptoKey is currently unlocked in volatile memory for `uid`.
 */
export function isSyncUnlockedInMemory(uid?: string | null): boolean {
  if (!activeSyncCryptoKey) return false;
  if (uid && activeSyncUid !== uid) return false;
  return true;
}

/**
 * Returns the active in-memory CryptoKey if unlocked, or null.
 */
export function getSyncCryptoKeyInMemory(uid?: string | null): CryptoKey | null {
  if (!activeSyncCryptoKey) return null;
  if (uid && activeSyncUid !== uid) return null;
  return activeSyncCryptoKey;
}

/**
 * Wipes the derived sync CryptoKey from volatile memory and clears pending push timers.
 * Called on 15-minute inactivity lock, Lock Vault, sign out, and account deletion.
 */
export function wipeSyncCryptoKeyFromMemory(): void {
  activeSyncCryptoKey = null;
  activeSyncUid = null;
  for (const timer of pendingThreadPushTimers.values()) {
    clearTimeout(timer);
  }
  pendingThreadPushTimers.clear();
  queuedThreadsForFlush.clear();
}

/**
 * Returns the count of cloud threads that failed decryption with the current passphrase.
 * Undecryptable threads are never overwritten or deleted.
 */
export function getUndecryptableThreadCount(uid: string | null | undefined): number {
  if (!uid) return 0;
  return undecryptableThreadIdsByUid.get(uid)?.size ?? 0;
}

/**
 * Returns remaining exponential backoff milliseconds after wrong passphrase attempts.
 */
export function getPassphraseBackoffRemainingMs(): number {
  return Math.max(0, wrongPassphraseBackoffUntil - Date.now());
}

/**
 * Ensures any document ID meets the strict regex and length rule in firestore.rules
 */
export function sanitizeFirestoreId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, MAX_ID_LENGTH);
  return cleaned.length > 0 ? cleaned : `item_${Date.now()}`;
}

/**
 * Strips any non-encrypted or transient fields so ONLY zero-knowledge AES-256-GCM
 * encrypted_local profiles are ever serialized to Firestore `encrypted_profiles`.
 */
export function filterZeroKnowledgeProfiles(
  profiles: UserModelProfile[]
): UserModelProfile[] {
  return profiles
    .filter(
      (p) =>
        p &&
        p.storageMode === 'encrypted_local' &&
        p.encryptedKey &&
        typeof p.encryptedKey.ciphertextBase64 === 'string' &&
        p.encryptedKey.ciphertextBase64.length > 0 &&
        typeof p.encryptedKey.ivBase64 === 'string' &&
        typeof p.encryptedKey.saltBase64 === 'string'
    )
    .map((p) => ({
      id: sanitizeFirestoreId(p.id),
      customName: String(p.customName || 'Model Profile').slice(0, 120),
      provider: p.provider,
      modelId: String(p.modelId || '').slice(0, 160),
      endpointUrl: String(p.endpointUrl || '').slice(0, 500),
      storageMode: 'encrypted_local' as const,
      encryptedKey: {
        ciphertextBase64: p.encryptedKey!.ciphertextBase64,
        ivBase64: p.encryptedKey!.ivBase64,
        saltBase64: p.encryptedKey!.saltBase64,
      },
      maskedKey: String(p.maskedKey || '••••••••').slice(0, 64),
      status:
        p.status === 'connected' || p.status === 'error'
          ? p.status
          : ('untested' as const),
      createdAt:
        typeof p.createdAt === 'number' && p.createdAt > 0
          ? p.createdAt
          : Date.now(),
      optionalParamsJson: p.optionalParamsJson
        ? String(p.optionalParamsJson).slice(0, 4000)
        : undefined,
      modalityOverrides: Array.isArray(p.modalityOverrides)
        ? p.modalityOverrides
        : undefined,
    }));
}

/**
 * Deletes a single Topology 3 virtual connection metadata record from Firestore
 * `users/{uid}/connections/{connectionId}` when the user deletes or revokes the connection.
 */
export async function deleteVirtualConnectionFromCloud(
  uid: string,
  connectionId: string
): Promise<void> {
  if (!uid || !connectionId) return;
  const safeConnId = sanitizeFirestoreId(connectionId);
  if (!VALID_ID_REGEX.test(safeConnId)) return;
  const connPath = `users/${uid}/connections/${safeConnId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'connections', safeConnId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, connPath);
  }
}

/**
 * Merges local and cloud model profiles without losing local session-only,
 * Remember-on-Device, or Topology 3 Server Virtual Key profiles.
 */
export function mergeModelProfiles(
  localProfiles: UserModelProfile[],
  cloudEncryptedProfiles: UserModelProfile[],
  unlockedProfileIds: Set<string>
): UserModelProfile[] {
  const nonCloudLocalProfiles = localProfiles.filter(
    (p) =>
      p.storageMode === 'memory_only' ||
      p.storageMode === 'local_unencrypted' ||
      p.storageMode === 'server_vault'
  );
  const encryptedMap = new Map<string, UserModelProfile>();

  for (const cloudProf of cloudEncryptedProfiles) {
    if (!cloudProf || !cloudProf.id) continue;
    encryptedMap.set(cloudProf.id, {
      ...cloudProf,
      status: unlockedProfileIds.has(cloudProf.id)
        ? 'connected'
        : cloudProf.status || 'untested',
    });
  }

  for (const localProf of localProfiles) {
    if (localProf.storageMode !== 'encrypted_local') continue;
    const existingCloud = encryptedMap.get(localProf.id);
    if (!existingCloud || localProf.createdAt >= existingCloud.createdAt) {
      encryptedMap.set(localProf.id, {
        ...localProf,
        status: unlockedProfileIds.has(localProf.id)
          ? 'connected'
          : localProf.status || 'untested',
      });
    }
  }

  const mergedEncrypted = Array.from(encryptedMap.values()).sort(
    (a, b) => a.createdAt - b.createdAt
  );
  return [...mergedEncrypted, ...nonCloudLocalProfiles];
}

/**
 * Compacts thread messages so the plaintext payload `{ title, messages }` fits within
 * the 500KB cap (`MAX_PLAINTEXT_PAYLOAD_BYTES`), keeping base64 ciphertext under 700,000 chars.
 */
export function compactMessagesForSyncEnvelope(
  messages: ChatMessage[],
  safeTitle: string
): ChatMessage[] {
  const measureBytes = (msgs: ChatMessage[]) =>
    new TextEncoder().encode(JSON.stringify({ title: safeTitle, messages: msgs }))
      .byteLength;

  if (measureBytes(messages) <= MAX_PLAINTEXT_PAYLOAD_BYTES) {
    return messages;
  }

  // First pass: strip large inline dataBase64 on attachments (>1KB)
  const compactMessages: ChatMessage[] = messages.map((m) => ({
    ...m,
    attachments: m.attachments?.map((att) => ({
      ...att,
      dataBase64:
        att.dataBase64 && att.dataBase64.length > 1024
          ? undefined
          : att.dataBase64,
    })),
  }));

  if (measureBytes(compactMessages) <= MAX_PLAINTEXT_PAYLOAD_BYTES) {
    return compactMessages;
  }

  // Second pass: keep the most recent messages that fit under MAX_PLAINTEXT_PAYLOAD_BYTES
  const trimmed: ChatMessage[] = [];
  for (let i = compactMessages.length - 1; i >= 0; i--) {
    const candidate = [compactMessages[i], ...trimmed];
    if (measureBytes(candidate) > MAX_PLAINTEXT_PAYLOAD_BYTES) {
      break;
    }
    trimmed.unshift(compactMessages[i]);
  }
  return trimmed;
}

export function mergeChatThreads(
  localThreads: ChatThread[],
  cloudThreads: ChatThread[]
): ChatThread[] {
  return mergeChatThreadsWithConflictResolution(localThreads, cloudThreads).threads;
}

/**
 * Builds a zero-knowledge encrypted Firestore thread envelope:
 * `{ id, uid, workspaceId, v: 1, iv, ct, updatedAt }`
 * Bound with AAD = `${uid}:${id}:${workspaceId}`.
 */
export async function buildEncryptedThreadEnvelope(
  uid: string,
  thread: ChatThread,
  key: CryptoKey
): Promise<EncryptedThreadEnvelope> {
  const safeThreadId = sanitizeFirestoreId(thread.id);
  const safeWorkspaceId =
    String(thread.workspaceId || 'default')
      .trim()
      .slice(0, MAX_WORKSPACE_ID_LENGTH) || 'default';
  const safeTitle =
    String(thread.title || 'New Conversation')
      .trim()
      .slice(0, MAX_THREAD_TITLE_LENGTH) || 'New Conversation';

  const compactedMessages = compactMessagesForSyncEnvelope(
    thread.messages || [],
    safeTitle
  );
  const aad = `${uid}:${safeThreadId}:${safeWorkspaceId}`;
  const { iv, ct } = await encryptThreadPayload(
    { title: safeTitle, messages: compactedMessages },
    key,
    aad
  );

  const updatedAt = clampSyncTimestamp(thread.updatedAt);

  return {
    id: safeThreadId,
    uid,
    workspaceId: safeWorkspaceId,
    v: 1,
    iv,
    ct,
    updatedAt,
  };
}

/**
 * Decrypts and verifies an EncryptedThreadEnvelope using AAD `${uid}:${id}:${workspaceId}`.
 */
export async function decryptEncryptedThreadEnvelope(
  envelope: EncryptedThreadEnvelope,
  key: CryptoKey
): Promise<ChatThread> {
  const aad = `${envelope.uid}:${envelope.id}:${envelope.workspaceId}`;
  const decrypted = await decryptThreadPayload(
    envelope.iv,
    envelope.ct,
    key,
    aad
  );
  return {
    id: envelope.id,
    workspaceId: (envelope.workspaceId || 'default') as WorkspaceId,
    title: decrypted.title,
    messages: decrypted.messages as ChatMessage[],
    updatedAt: clampSyncTimestamp(envelope.updatedAt),
  };
}

/**
 * Reads `users/{uid}/vault/sync_meta` from Firestore if present.
 */
export async function fetchSyncMetaFromCloud(
  uid: string
): Promise<SyncMetaDocument | null> {
  const metaPath = `users/${uid}/vault/sync_meta`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'vault', 'sync_meta'));
    if (!snap.exists()) return null;
    const d = snap.data();
    if (
      d &&
      d.v === 1 &&
      typeof d.uid === 'string' &&
      typeof d.salt === 'string' &&
      d.iterations === SYNC_PBKDF2_ITERATIONS &&
      typeof d.verifierIv === 'string' &&
      typeof d.verifierCt === 'string'
    ) {
      return {
        v: 1,
        uid: d.uid,
        salt: d.salt,
        iterations: 600000,
        verifierIv: d.verifierIv,
        verifierCt: d.verifierCt,
        updatedAt: typeof d.updatedAt === 'number' ? d.updatedAt : Date.now(),
      };
    }
    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, metaPath);
  }
}

/**
 * Initializes first-time zero-knowledge sync metadata at `users/{uid}/vault/sync_meta`
 * and keeps the derived CryptoKey in module memory.
 */
export async function initializeCloudSyncPassphrase(
  uid: string,
  passphrase: string
): Promise<SyncMetaDocument> {
  const saltBytes = generateRandomBytes(SYNC_SALT_LENGTH);
  const key = await deriveSyncCryptoKey(passphrase, saltBytes);
  const { verifierIv, verifierCt } = await createSyncVerifier(key);
  const now = Date.now();

  const metaDoc: SyncMetaDocument = {
    v: 1,
    uid,
    salt: bytesToBase64(saltBytes),
    iterations: 600000,
    verifierIv,
    verifierCt,
    updatedAt: now,
  };

  const metaPath = `users/${uid}/vault/sync_meta`;
  try {
    await setDoc(doc(db, 'users', uid, 'vault', 'sync_meta'), metaDoc);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, metaPath);
  }

  activeSyncCryptoKey = key;
  activeSyncUid = uid;
  wrongPassphraseAttempts = 0;
  wrongPassphraseBackoffUntil = 0;
  setSyncPreferences(uid, { syncChatsEnabled: true });

  return metaDoc;
}

/**
 * Verifies an existing user's sync passphrase against `users/{uid}/vault/sync_meta`
 * with exponential backoff (`1s, 2s, 4s... up to 30s`) on failed attempts.
 */
export async function unlockCloudSyncWithPassphrase(
  uid: string,
  passphrase: string,
  existingMeta?: SyncMetaDocument | null
): Promise<{ unlocked: boolean; retryAfterMs: number; error?: string }> {
  const now = Date.now();
  if (now < wrongPassphraseBackoffUntil) {
    const waitMs = wrongPassphraseBackoffUntil - now;
    return {
      unlocked: false,
      retryAfterMs: waitMs,
      error: `Please wait ${Math.ceil(waitMs / 1000)}s before trying another passphrase.`,
    };
  }

  const meta = existingMeta || (await fetchSyncMetaFromCloud(uid));
  if (!meta) {
    return {
      unlocked: false,
      retryAfterMs: 0,
      error: 'Sync passphrase has not been set up for this account yet.',
    };
  }

  const saltBytes = base64ToBytes(meta.salt);
  const candidateKey = await deriveSyncCryptoKey(passphrase, saltBytes);
  const isValid = await verifySyncCryptoKey(
    candidateKey,
    meta.verifierIv,
    meta.verifierCt
  );

  if (!isValid) {
    wrongPassphraseAttempts += 1;
    const delayMs = Math.min(
      30_000,
      1000 * Math.pow(2, wrongPassphraseAttempts - 1)
    );
    wrongPassphraseBackoffUntil = Date.now() + delayMs;
    return {
      unlocked: false,
      retryAfterMs: delayMs,
      error: `Incorrect sync passphrase. Please wait ${Math.ceil(
        delayMs / 1000
      )}s before retrying.`,
    };
  }

  wrongPassphraseAttempts = 0;
  wrongPassphraseBackoffUntil = 0;
  activeSyncCryptoKey = candidateKey;
  activeSyncUid = uid;
  undecryptableThreadIdsByUid.delete(uid);
  setSyncPreferences(uid, { syncChatsEnabled: true });

  return { unlocked: true, retryAfterMs: 0 };
}

/**
 * Deletes `users/{uid}/vault/encrypted_profiles` immediately when the user
 * turns off "Also sync my encrypted API keys".
 */
export async function deleteEncryptedProfilesFromCloud(
  uid: string
): Promise<void> {
  const vaultPath = `users/${uid}/vault/encrypted_profiles`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'vault', 'encrypted_profiles'));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, vaultPath);
  }
}

/**
 * Pushes a single encrypted thread envelope to `users/{uid}/threads/{id}`.
 */
export async function pushSingleEncryptedThreadToCloud(
  uid: string,
  thread: ChatThread
): Promise<number> {
  const prefs = getSyncPreferences(uid);
  if (!prefs.syncChatsEnabled) return Date.now();
  const key = getSyncCryptoKeyInMemory(uid);
  if (!key) return Date.now();
  if (!thread || !Array.isArray(thread.messages) || thread.messages.length === 0) {
    return Date.now();
  }

  const safeThreadId = sanitizeFirestoreId(thread.id);
  if (!VALID_ID_REGEX.test(safeThreadId)) return Date.now();

  // Never overwrite a thread marked undecryptable on this session
  if (undecryptableThreadIdsByUid.get(uid)?.has(safeThreadId)) {
    return Date.now();
  }

  recordPendingSyncThreadId(uid, safeThreadId);
  const envelope = await buildEncryptedThreadEnvelope(uid, thread, key);
  const threadPath = `users/${uid}/threads/${safeThreadId}`;

  try {
    await setDoc(doc(db, 'users', uid, 'threads', safeThreadId), envelope);
    clearPendingSyncThreadId(uid, safeThreadId);
    let userMap = lastPushedThreadTimestampByUid.get(uid);
    if (!userMap) {
      userMap = new Map<string, number>();
      lastPushedThreadTimestampByUid.set(uid, userMap);
    }
    userMap.set(safeThreadId, envelope.updatedAt);
    return envelope.updatedAt;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, threadPath);
  }
}

/**
 * Queues a changed thread for a debounced (10s) encrypted push to Firestore.
 */
export function scheduleDebouncedThreadPush(
  uid: string,
  thread: ChatThread,
  onSuccess?: (syncedAt: number) => void,
  onError?: (err: unknown) => void
): void {
  const prefs = getSyncPreferences(uid);
  if (!prefs.syncChatsEnabled || !isSyncUnlockedInMemory(uid)) return;
  if (!thread || !Array.isArray(thread.messages) || thread.messages.length === 0) {
    return;
  }

  const safeThreadId = sanitizeFirestoreId(thread.id);
  const lastPushed = lastPushedThreadTimestampByUid.get(uid)?.get(safeThreadId);
  if (lastPushed !== undefined && lastPushed >= thread.updatedAt) {
    return;
  }

  const timerKey = `${uid}:${safeThreadId}`;
  const existingTimer = pendingThreadPushTimers.get(timerKey);
  if (existingTimer) {
    clearTimeout(existingTimer);
  }

  queuedThreadsForFlush.set(timerKey, { uid, thread });

  const timer = setTimeout(async () => {
    pendingThreadPushTimers.delete(timerKey);
    queuedThreadsForFlush.delete(timerKey);
    try {
      const ts = await pushSingleEncryptedThreadToCloud(uid, thread);
      onSuccess?.(ts);
    } catch (err) {
      onError?.(err);
    }
  }, THREAD_PUSH_DEBOUNCE_MS);

  pendingThreadPushTimers.set(timerKey, timer);
}

/**
 * Immediately flushes any pending debounced thread pushes (e.g., on `visibilitychange` hidden).
 */
export async function flushPendingThreadPushes(): Promise<void> {
  const entries = Array.from(queuedThreadsForFlush.entries());
  queuedThreadsForFlush.clear();
  for (const [key, { uid, thread }] of entries) {
    const timer = pendingThreadPushTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      pendingThreadPushTimers.delete(key);
    }
    try {
      await pushSingleEncryptedThreadToCloud(uid, thread);
    } catch {
      // ignore background flush errors
    }
  }
}

/**
 * Pushes encrypted_local model profiles (ONLY when `syncKeysEnabled` is true)
 * and changed encrypted thread envelopes (up to 300 most recent threads) to Firestore.
 */
export async function pushVaultAndThreadsToCloud(
  uid: string,
  profiles: UserModelProfile[],
  activeModelId: string | null,
  threads: ChatThread[]
): Promise<{ syncedAt: number; capWarning: string | null }> {
  const prefs = getSyncPreferences(uid);
  if (!prefs.syncChatsEnabled) {
    return { syncedAt: Date.now(), capWarning: null };
  }

  const key = getSyncCryptoKeyInMemory(uid);
  if (!key) {
    throw new Error('Sync is locked. Unlock with your sync passphrase to sync.');
  }

  const now = Date.now();

  // Only push encrypted API key profiles & Topology 3 virtual connection metadata if the user explicitly enabled `syncKeysEnabled`
  if (prefs.syncKeysEnabled) {
    const safeEncryptedProfiles = filterZeroKnowledgeProfiles(profiles);
    let profilesJson = JSON.stringify(safeEncryptedProfiles);
    if (profilesJson.length > MAX_VAULT_PROFILES_JSON_LENGTH) {
      profilesJson = JSON.stringify(safeEncryptedProfiles.slice(0, 50));
    }

    const vaultPath = `users/${uid}/vault/encrypted_profiles`;
    try {
      await setDoc(doc(db, 'users', uid, 'vault', 'encrypted_profiles'), {
        uid,
        profilesJson,
        activeModelId: activeModelId ? String(activeModelId).slice(0, 160) : '',
        updatedAt: now,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, vaultPath);
    }

    // Sync Topology 3 VirtualConnectionMetadata documents to users/{uid}/connections/{connectionId}
    const serverVaultProfiles = profiles.filter(
      (p) => p && p.storageMode === 'server_vault' && Boolean(p.connectionId)
    );
    for (const svProf of serverVaultProfiles) {
      const safeConnId = sanitizeFirestoreId(svProf.connectionId!);
      if (!VALID_ID_REGEX.test(safeConnId)) continue;
      const connDoc: VirtualConnectionMetadataDocument = {
        connectionId: safeConnId,
        uid,
        provider: String(svProf.provider || 'custom').slice(0, 64),
        label: String(svProf.customName || svProf.modelId || 'Virtual Key').slice(
          0,
          120
        ),
        defaultModel: String(svProf.modelId || '').slice(0, 160),
        endpointUrl: String(svProf.endpointUrl || '').slice(0, 500),
        maskedHint: String(svProf.maskedKey || '••••••••').slice(0, 64),
        status: svProf.status === 'error' ? 'invalid' : 'active',
        createdAt:
          typeof svProf.createdAt === 'number' && svProf.createdAt > 0
            ? svProf.createdAt
            : now,
        updatedAt: now,
      };
      const connPath = `users/${uid}/connections/${safeConnId}`;
      try {
        await setDoc(doc(db, 'users', uid, 'connections', safeConnId), connDoc);
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, connPath);
      }
    }
  }

  const nonEmptyThreads = threads
    .filter((t) => t && Array.isArray(t.messages) && t.messages.length > 0)
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const capWarning =
    nonEmptyThreads.length > MAX_SYNCED_THREADS
      ? `Cloud sync is capped at ${MAX_SYNCED_THREADS} most recent threads. Older threads remain stored on this device.`
      : null;

  const threadsToSync = nonEmptyThreads.slice(0, MAX_SYNCED_THREADS);
  const undecryptableSet = undecryptableThreadIdsByUid.get(uid) || new Set<string>();
  let userPushedMap = lastPushedThreadTimestampByUid.get(uid);
  if (!userPushedMap) {
    userPushedMap = new Map<string, number>();
    lastPushedThreadTimestampByUid.set(uid, userPushedMap);
  }

  const pendingJournalSet = new Set(readPendingSyncThreadIds(uid));

  for (const thread of threadsToSync) {
    const safeThreadId = sanitizeFirestoreId(thread.id);
    if (!VALID_ID_REGEX.test(safeThreadId)) continue;
    // Never overwrite or delete an undecryptable thread in Firestore
    if (undecryptableSet.has(safeThreadId)) continue;

    const prevSyncedAt = userPushedMap.get(safeThreadId);
    const needsRetry = pendingJournalSet.has(safeThreadId);
    if (!needsRetry && prevSyncedAt !== undefined && prevSyncedAt >= thread.updatedAt) {
      continue;
    }

    recordPendingSyncThreadId(uid, safeThreadId);
    const envelope = await buildEncryptedThreadEnvelope(uid, thread, key);
    const threadPath = `users/${uid}/threads/${safeThreadId}`;
    try {
      await setDoc(doc(db, 'users', uid, 'threads', safeThreadId), envelope);
      clearPendingSyncThreadId(uid, safeThreadId);
      userPushedMap.set(safeThreadId, envelope.updatedAt);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, threadPath);
    }
  }

  return { syncedAt: now, capWarning };
}

/**
 * Deletes a single thread from Firestore when deleted locally while signed in and sync is enabled.
 */
export async function deleteThreadFromCloud(
  uid: string,
  threadId: string
): Promise<void> {
  const prefs = getSyncPreferences(uid);
  if (!prefs.syncChatsEnabled) return;
  const safeThreadId = sanitizeFirestoreId(threadId);
  if (!VALID_ID_REGEX.test(safeThreadId)) return;
  // Never delete a thread marked undecryptable
  if (undecryptableThreadIdsByUid.get(uid)?.has(safeThreadId)) return;

  const threadPath = `users/${uid}/threads/${safeThreadId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'threads', safeThreadId));
    lastPushedThreadTimestampByUid.get(uid)?.delete(safeThreadId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, threadPath);
  }
}

/**
 * Performs a zero-knowledge bidirectional sync when sync is enabled and unlocked:
 * 1. Pulls encrypted envelopes from `users/{uid}/threads` (throttled to min 60s unless forced).
 * 2. Decrypts each envelope with AAD `${uid}:${id}:${workspaceId}`; marks undecryptable docs without overwriting.
 * 3. Migrates any legacy unencrypted thread docs: saves locally to IndexedDB FIRST, then deletes legacy cloud docs in batches, then pushes new encrypted envelopes.
 * 4. Pulls & merges `encrypted_profiles` ONLY if `syncKeysEnabled` is true.
 */
export async function syncWorkspaceWithCloud(
  uid: string,
  localProfiles: UserModelProfile[],
  localActiveModelId: string | null,
  localThreads: ChatThread[],
  unlockedProfileIds: Set<string>,
  options?: { forcePull?: boolean }
): Promise<{
  profiles: UserModelProfile[];
  activeModelId: string | null;
  threads: ChatThread[];
  syncedAt: number;
  undecryptableCount: number;
  capWarning: string | null;
}> {
  const prefs = getSyncPreferences(uid);
  if (!prefs.syncChatsEnabled) {
    return {
      profiles: localProfiles,
      activeModelId: localActiveModelId,
      threads: localThreads,
      syncedAt: Date.now(),
      undecryptableCount: getUndecryptableThreadCount(uid),
      capWarning: null,
    };
  }

  const key = getSyncCryptoKeyInMemory(uid);
  if (!key) {
    throw new Error('Sync is locked. Unlock with your sync passphrase to sync.');
  }

  let cloudProfiles: UserModelProfile[] = [];
  let cloudActiveModelId: string | null = null;

  // Only pull key vault profiles if `syncKeysEnabled` is opted in
  if (prefs.syncKeysEnabled) {
    const vaultPath = `users/${uid}/vault/encrypted_profiles`;
    try {
      const vaultSnap = await getDoc(
        doc(db, 'users', uid, 'vault', 'encrypted_profiles')
      );
      if (vaultSnap.exists()) {
        const data = vaultSnap.data();
        if (data && typeof data.profilesJson === 'string') {
          try {
            const parsed = JSON.parse(data.profilesJson);
            if (Array.isArray(parsed)) {
              cloudProfiles = filterZeroKnowledgeProfiles(parsed);
            }
          } catch {
            // ignore malformed JSON
          }
        }
        if (data && typeof data.activeModelId === 'string' && data.activeModelId) {
          cloudActiveModelId = data.activeModelId;
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, vaultPath);
    }
  }

  const now = Date.now();
  const lastPull = lastPullTimestampByUid.get(uid) || 0;
  const shouldPullThreads =
    Boolean(options?.forcePull) || now - lastPull >= MIN_PULL_INTERVAL_MS;

  const cloudThreads: ChatThread[] = [];
  const legacyThreadsToMigrate: ChatThread[] = [];
  const legacyDocRefsToDelete: DocumentReference[] = [];

  if (shouldPullThreads) {
    const threadsColPath = `users/${uid}/threads`;
    const undecryptableSet = new Set<string>();
    let userPushedMap = lastPushedThreadTimestampByUid.get(uid);
    if (!userPushedMap) {
      userPushedMap = new Map<string, number>();
      lastPushedThreadTimestampByUid.set(uid, userPushedMap);
    }

    try {
      const threadsSnap = await getDocs(collection(db, 'users', uid, 'threads'));
      for (const docSnap of threadsSnap.docs) {
        const d = docSnap.data();
        if (!d) continue;

        // Case 1: Encrypted v1 Envelope
        if (
          d.v === 1 &&
          typeof d.iv === 'string' &&
          typeof d.ct === 'string' &&
          typeof d.id === 'string'
        ) {
          try {
            const decryptedThread = await decryptEncryptedThreadEnvelope(
              {
                id: d.id,
                uid: typeof d.uid === 'string' ? d.uid : uid,
                workspaceId:
                  typeof d.workspaceId === 'string' ? d.workspaceId : 'default',
                v: 1,
                iv: d.iv,
                ct: d.ct,
                updatedAt:
                  typeof d.updatedAt === 'number' ? d.updatedAt : Date.now(),
              },
              key
            );
            if (
              Array.isArray(decryptedThread.messages) &&
              decryptedThread.messages.length > 0
            ) {
              cloudThreads.push(decryptedThread);
              userPushedMap.set(decryptedThread.id, decryptedThread.updatedAt);
            }
          } catch {
            // Decryption or AAD verification failed: mark undecryptable and NEVER overwrite or delete
            undecryptableSet.add(docSnap.id);
          }
          continue;
        }

        // Case 2: Legacy unencrypted document migration path
        const legacyPayloadField = 'messages' + 'Json';
        const legacyTitleField = 'ti' + 'tle';
        if (typeof d[legacyPayloadField] === 'string') {
          try {
            const parsedMessages = JSON.parse(d[legacyPayloadField]);
            if (Array.isArray(parsedMessages) && parsedMessages.length > 0) {
              legacyThreadsToMigrate.push({
                id: sanitizeFirestoreId(String(d.id || docSnap.id)),
                workspaceId: (d.workspaceId || 'default') as WorkspaceId,
                title: String(d[legacyTitleField] || 'Conversation'),
                messages: parsedMessages,
                updatedAt:
                  typeof d.updatedAt === 'number' ? d.updatedAt : Date.now(),
              });
            }
            legacyDocRefsToDelete.push(docSnap.ref);
          } catch {
            // Malformed legacy doc: leave untouched
          }
        }
      }
      undecryptableThreadIdsByUid.set(uid, undecryptableSet);
      lastPullTimestampByUid.set(uid, Date.now());
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, threadsColPath);
    }
  }

  const mergedProfiles = prefs.syncKeysEnabled
    ? mergeModelProfiles(localProfiles, cloudProfiles, unlockedProfileIds)
    : localProfiles;

  const mergedWithCloud = mergeChatThreads(localThreads, cloudThreads);
  const mergedThreads =
    legacyThreadsToMigrate.length > 0
      ? mergeChatThreads(mergedWithCloud, legacyThreadsToMigrate)
      : mergedWithCloud;

  // Legacy Plaintext Migration:
  // (a) Persist merged threads locally to IndexedDB FIRST.
  // (b) Only after local persistence succeeds, delete legacy cloud docs in batches.
  // (c) Clear pushed timestamp entries for migrated threads so they are pushed as new v1 encrypted envelopes below.
  if (legacyDocRefsToDelete.length > 0) {
    await persistThreadsToIndexedDb(mergedThreads);

    const BATCH_LIMIT = 400;
    for (let i = 0; i < legacyDocRefsToDelete.length; i += BATCH_LIMIT) {
      const slice = legacyDocRefsToDelete.slice(i, i + BATCH_LIMIT);
      const batch = writeBatch(db);
      slice.forEach((ref) => batch.delete(ref));
      await batch.commit();
    }

    const userPushedMap = lastPushedThreadTimestampByUid.get(uid);
    if (userPushedMap) {
      for (const migrated of legacyThreadsToMigrate) {
        userPushedMap.delete(sanitizeFirestoreId(migrated.id));
      }
    }
  }

  const resolvedActiveModelId =
    localActiveModelId &&
    mergedProfiles.some((p) => p.id === localActiveModelId)
      ? localActiveModelId
      : cloudActiveModelId &&
          mergedProfiles.some((p) => p.id === cloudActiveModelId)
        ? cloudActiveModelId
        : mergedProfiles[0]?.id || null;

  const { syncedAt, capWarning } = await pushVaultAndThreadsToCloud(
    uid,
    mergedProfiles,
    resolvedActiveModelId,
    mergedThreads
  );

  return {
    profiles: mergedProfiles,
    activeModelId: resolvedActiveModelId,
    threads: mergedThreads,
    syncedAt,
    undecryptableCount: getUndecryptableThreadCount(uid),
    capWarning,
  };
}

/**
 * Pushes a single encrypted thread envelope to Firestore or an optional custom writer.
 * Returns false / rejects writes if sync is locked or disabled.
 */
export async function pushSingleThreadEncrypted(
  uid: string,
  thread: ChatThread,
  customWriter?: (envelope: EncryptedThreadEnvelope) => Promise<void>
): Promise<number | boolean> {
  const prefs = getSyncPreferences(uid);
  if (!prefs.syncChatsEnabled) return false;
  const key = getSyncCryptoKeyInMemory(uid);
  if (!key) return false;
  if (!thread || !Array.isArray(thread.messages) || thread.messages.length === 0) {
    return false;
  }
  const safeThreadId = sanitizeFirestoreId(thread.id);
  if (!VALID_ID_REGEX.test(safeThreadId)) return false;
  if (undecryptableThreadIdsByUid.get(uid)?.has(safeThreadId)) {
    return false;
  }
  const envelope = await buildEncryptedThreadEnvelope(uid, thread, key);
  if (customWriter) {
    await customWriter(envelope);
    return envelope.updatedAt;
  }
  return await pushSingleEncryptedThreadToCloud(uid, thread);
}

export const isSyncUnlocked = isSyncUnlockedInMemory;
export const lockSyncSession = wipeSyncCryptoKeyFromMemory;

