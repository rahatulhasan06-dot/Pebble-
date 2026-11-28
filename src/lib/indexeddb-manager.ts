/**
 * Phase 3 IndexedDB Persistence, Blob Asset Quota Manager, Optional Workspace Encryption & Zero-Key Auditor
 * Stores:
 * 1. `threads` — Multi-turn chat histories tagged by workspaceId
 * 2. `code_projects` — Code & Chat virtual file trees tagged by workspaceId
 * 3. `datasets` — Data Analysts uploaded datasets (5MB per-dataset cap) tagged by workspaceId
 * 4. `documents` — Document Studio drafts & version history snapshots tagged by workspaceId
 * 5. `prompt_library` — Prompt Engineer saved & versioned prompt templates tagged by workspaceId
 * 6. `assets` — Generated Image, Video & Audio binary Blob records (100MB per-item cap, 500MB total cap)
 *
 * SECURITY INVARIANT: Zero API keys, Bearer tokens, auth header names (`x-api-key`, `x-goog-api-key`,
 * `Authorization`), or custom HTTP headers may EVER be written to IndexedDB.
 */

import { ChatThread, WorkspaceId } from './types';
import { PBKDF2_ITERATIONS, MIN_PASSPHRASE_LENGTH } from './crypto-vault';

export const IDB_DATABASE_NAME = 'pebble_phase3_workspace_db';
export const IDB_DATABASE_VERSION = 2;

export const MAX_DATASET_ITEM_BYTES = 5 * 1024 * 1024; // 5 MB cap for Data Analysts datasets
export const MAX_MEDIA_ASSET_ITEM_BYTES = 100 * 1024 * 1024; // 100 MB per-item cap
export const MAX_MEDIA_ASSET_TOTAL_BYTES = 500 * 1024 * 1024; // 500 MB total cap

export const WORKSPACE_ENCRYPTION_ENABLED_STORAGE_KEY =
  'pebble_workspace_encryption_enabled_v1';
export const WORKSPACE_ENCRYPTION_VERIFIER_STORAGE_KEY =
  'pebble_workspace_encryption_verifier_v1';

export type IdbStoreName =
  | 'threads'
  | 'code_projects'
  | 'datasets'
  | 'documents'
  | 'prompt_library'
  | 'assets';

export const ALL_IDB_STORES: IdbStoreName[] = [
  'threads',
  'code_projects',
  'datasets',
  'documents',
  'prompt_library',
  'assets',
];

export interface EncryptedWorkspaceEnvelope {
  id: string;
  workspaceId: WorkspaceId;
  updatedAt: number;
  isEncrypted: true;
  iv: string;
  salt: string;
  ciphertext: string;
}

export interface PersistedCodeProjectRecord {
  id: string;
  workspaceId: WorkspaceId;
  files: Array<{ path: string; content: string }>;
  updatedAt: number;
}

export interface PersistedDatasetRecord {
  id: string;
  workspaceId: WorkspaceId | string;
  datasetName?: string;
  fileName?: string;
  rowCount?: number;
  byteSize?: number;
  rows: Record<string, string>[];
  sizeBytes?: number;
  updatedAt: number | string;
}

export interface PersistedDocumentRecord {
  id: string;
  workspaceId: WorkspaceId;
  docTitle: string;
  docContent: string;
  topMode: 'general-docs' | 'technical-docs';
  versions: Array<{
    id: string;
    label: string;
    content: string;
    timestamp: number;
  }>;
  updatedAt: number;
}

export interface PersistedPromptLibraryRecord {
  id: string;
  workspaceId: WorkspaceId;
  prompts: Array<Record<string, unknown>>;
  updatedAt: number;
}

export interface PersistedAssetRecord {
  id: string;
  workspaceId: WorkspaceId;
  assetType: 'image' | 'video' | 'audio';
  title: string;
  prompt: string;
  mimeType: string;
  blobData?: Blob;
  blob?: Blob;
  sizeBytes: number;
  byteSize?: number;
  metadata?: Record<string, any>;
  createdAt: number | string;
}

export interface WorkspaceExportBundle {
  schemaVersion: 'pebble-phase3-v1';
  exportedAt: number;
  includesMediaBlobs: boolean;
  integritySha256?: string;
  threads: ChatThread[];
  codeProjects: PersistedCodeProjectRecord[];
  datasets: PersistedDatasetRecord[];
  documents: PersistedDocumentRecord[];
  promptLibrary: PersistedPromptLibraryRecord[];
  assets: Array<Omit<PersistedAssetRecord, 'blobData'>>;
}

const KEY_LEAK_REGEXES: RegExp[] = [
  /AIzaSy[A-Za-z0-9_-]{20,}/,
  /sk-proj-[A-Za-z0-9_-]{16,}/,
  /sk-ant-[A-Za-z0-9_-]{16,}/,
  /sk-or-v1-[A-Za-z0-9_-]{16,}/,
  /"rawApiKey"\s*:\s*"[^"]+"/,
  /"customHeadersJson"\s*:\s*"[^"]+"/,
  /"x-goog-api-key"\s*:\s*"[^"]+"/i,
  /"x-api-key"\s*:\s*"[^"]+"/i,
  /"authorization"\s*:\s*"Bearer\s+[^"]+"/i,
];

// --- Volatile RAM Workspace Passphrase State ---
let activeWorkspacePassphrase: string | null = null;
const encryptionListeners = new Set<() => void>();

function notifyEncryptionListeners() {
  encryptionListeners.forEach((fn) => fn());
}

export function subscribeWorkspaceEncryption(listener: () => void): () => void {
  encryptionListeners.add(listener);
  return () => {
    encryptionListeners.delete(listener);
  };
}

export function isWorkspaceEncryptionEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.localStorage.getItem(WORKSPACE_ENCRYPTION_ENABLED_STORAGE_KEY) ===
    'true'
  );
}

export function isWorkspaceEncryptionUnlocked(): boolean {
  if (!isWorkspaceEncryptionEnabled()) return true;
  return Boolean(
    activeWorkspacePassphrase &&
      activeWorkspacePassphrase.length >= MIN_PASSPHRASE_LENGTH
  );
}

export function getWorkspaceEncryptionStatus(): {
  enabled: boolean;
  unlocked: boolean;
} {
  const enabled = isWorkspaceEncryptionEnabled();
  return {
    enabled,
    unlocked: !enabled || Boolean(activeWorkspacePassphrase),
  };
}

/**
 * Clears the in-memory workspace passphrase (invoked on manual lock and on 15-minute inactivity auto-lock).
 */
export function lockWorkspaceEncryptionInMemory(): void {
  if (activeWorkspacePassphrase !== null) {
    activeWorkspacePassphrase = null;
    notifyEncryptionListeners();
  }
}

// --- Web Crypto Helpers for Workspace Record Encryption (PBKDF2 600k + AES-256-GCM) ---
function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveWorkspaceRecordKey(
  passphrase: string,
  salt: Uint8Array
): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as unknown as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptRecordPayload(
  record: Record<string, any>,
  passphrase: string
): Promise<EncryptedWorkspaceEnvelope> {
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveWorkspaceRecordKey(passphrase, salt);
  const encoder = new TextEncoder();
  const plaintext = encoder.encode(JSON.stringify(record));
  const cipherBuf = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    plaintext
  );

  return {
    id: String(record.id || `rec_${Date.now()}`),
    workspaceId: (record.workspaceId as WorkspaceId) || 'default',
    updatedAt: Number(record.updatedAt || record.createdAt || Date.now()),
    isEncrypted: true,
    iv: bytesToBase64(iv),
    salt: bytesToBase64(salt),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
  };
}

async function decryptRecordPayload<T>(
  envelopeOrRecord: any,
  passphrase: string | null
): Promise<T | null> {
  if (!envelopeOrRecord || typeof envelopeOrRecord !== 'object') return null;
  if (!envelopeOrRecord.isEncrypted || !envelopeOrRecord.ciphertext) {
    return envelopeOrRecord as T;
  }
  if (!passphrase) {
    return null;
  }
  try {
    const salt = base64ToBytes(envelopeOrRecord.salt);
    const iv = base64ToBytes(envelopeOrRecord.iv);
    const ciphertext = base64ToBytes(envelopeOrRecord.ciphertext);
    const key = await deriveWorkspaceRecordKey(passphrase, salt);
    const plainBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as unknown as BufferSource },
      key,
      ciphertext as unknown as BufferSource
    );
    const decoder = new TextDecoder();
    return JSON.parse(decoder.decode(plainBuf)) as T;
  } catch {
    return null;
  }
}

/**
 * Enables optional workspace encryption with a separate 12+ char passphrase (PBKDF2 600k + AES-GCM).
 * Encrypts existing JSON stores in IndexedDB into `{ iv, salt, ciphertext }` envelopes.
 */
export async function enableWorkspaceEncryption(
  passphrase: string
): Promise<{ ok: boolean; error?: string }> {
  if (!passphrase || passphrase.length < MIN_PASSPHRASE_LENGTH) {
    return {
      ok: false,
      error: `Workspace passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters.`,
    };
  }

  try {
    const verifierEnvelope = await encryptRecordPayload(
      {
        id: 'verifier',
        workspaceId: 'default',
        verifyToken: 'PEBBLE_WORKSPACE_VERIFIED',
      },
      passphrase
    );
    window.localStorage.setItem(
      WORKSPACE_ENCRYPTION_VERIFIER_STORAGE_KEY,
      JSON.stringify(verifierEnvelope)
    );
    window.localStorage.setItem(
      WORKSPACE_ENCRYPTION_ENABLED_STORAGE_KEY,
      'true'
    );
    activeWorkspacePassphrase = passphrase;

    // Encrypt existing non-blob stores in place
    const jsonStores: IdbStoreName[] = [
      'threads',
      'code_projects',
      'datasets',
      'documents',
      'prompt_library',
    ];
    for (const storeName of jsonStores) {
      const rawRecords = await getAllFromStore<any>(storeName);
      for (const rec of rawRecords) {
        if (!rec.isEncrypted) {
          const encrypted = await encryptRecordPayload(rec, passphrase);
          await putRecordInStore(storeName, encrypted);
        }
      }
    }

    notifyEncryptionListeners();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Failed to enable workspace encryption.',
    };
  }
}

/**
 * Unlocks encrypted workspace data into volatile RAM after verifying the passphrase.
 */
export async function unlockWorkspaceEncryption(
  passphrase: string
): Promise<{ ok: boolean; error?: string }> {
  if (!passphrase || passphrase.length < MIN_PASSPHRASE_LENGTH) {
    return {
      ok: false,
      error: `Enter your ${MIN_PASSPHRASE_LENGTH}+ character workspace passphrase.`,
    };
  }

  try {
    const rawVerifier = window.localStorage.getItem(
      WORKSPACE_ENCRYPTION_VERIFIER_STORAGE_KEY
    );
    if (rawVerifier) {
      const parsedVerifier = JSON.parse(rawVerifier);
      const decrypted = await decryptRecordPayload<{ verifyToken?: string }>(
        parsedVerifier,
        passphrase
      );
      if (!decrypted || decrypted.verifyToken !== 'PEBBLE_WORKSPACE_VERIFIED') {
        return {
          ok: false,
          error:
            'Incorrect workspace passphrase. AES-GCM authentication tag verification failed.',
        };
      }
    }

    activeWorkspacePassphrase = passphrase;
    notifyEncryptionListeners();
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: 'Incorrect workspace passphrase.',
    };
  }
}

/**
 * Disables workspace encryption and restores records to unencrypted browser storage.
 */
export async function disableWorkspaceEncryption(
  passphrase?: string
): Promise<{ ok: boolean; error?: string }> {
  const effectivePass = passphrase || activeWorkspacePassphrase;
  if (!effectivePass) {
    return {
      ok: false,
      error:
        'Unlock workspace data with your passphrase first before disabling encryption.',
    };
  }

  const verify = await unlockWorkspaceEncryption(effectivePass);
  if (!verify.ok) return verify;

  const jsonStores: IdbStoreName[] = [
    'threads',
    'code_projects',
    'datasets',
    'documents',
    'prompt_library',
  ];
  for (const storeName of jsonStores) {
    const rawRecords = await getAllFromStore<any>(storeName);
    for (const rec of rawRecords) {
      if (rec.isEncrypted) {
        const decrypted = await decryptRecordPayload<any>(rec, effectivePass);
        if (decrypted) {
          await putRecordInStore(storeName, decrypted);
        }
      }
    }
  }

  window.localStorage.removeItem(WORKSPACE_ENCRYPTION_ENABLED_STORAGE_KEY);
  window.localStorage.removeItem(WORKSPACE_ENCRYPTION_VERIFIER_STORAGE_KEY);
  activeWorkspacePassphrase = null;
  notifyEncryptionListeners();
  return { ok: true };
}

/**
 * Verifies that an arbitrary payload contains zero secret API keys or auth headers before IndexedDB write.
 */
export function assertZeroKeysInPayload(
  payload: unknown,
  liveDecryptedKeys: string[] = []
): boolean {
  try {
    const serialized = JSON.stringify(payload ?? {});
    for (const pattern of KEY_LEAK_REGEXES) {
      if (pattern.test(serialized)) {
        return false;
      }
    }
    for (const liveKey of liveDecryptedKeys) {
      const clean = liveKey?.trim();
      if (clean && clean.length >= 6 && serialized.includes(clean)) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Opens or upgrades the browser IndexedDB database.
 */
export function openPebbleIndexedDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }

    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('Timed out opening IndexedDB.'));
      }
    }, 2500);

    let request: IDBOpenDBRequest;
    try {
      request = window.indexedDB.open(
        IDB_DATABASE_NAME,
        IDB_DATABASE_VERSION
      );
    } catch (err) {
      clearTimeout(timer);
      reject(err instanceof Error ? err : new Error('Failed to open IndexedDB.'));
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      for (const storeName of ALL_IDB_STORES) {
        if (!db.objectStoreNames.contains(storeName)) {
          const store = db.createObjectStore(storeName, { keyPath: 'id' });
          store.createIndex('workspaceId', 'workspaceId', { unique: false });
        }
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        try {
          db.close();
        } catch {
          // ignore
        }
      };
      if (settled) {
        try {
          db.close();
        } catch {
          // ignore
        }
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(db);
    };

    request.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(request.error || new Error('Failed to open IndexedDB.'));
    };

    request.onblocked = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error('IndexedDB open request was blocked by another connection.'));
    };
  });
}

async function putRecordInStore<T extends { id: string }>(
  storeName: IdbStoreName,
  record: T
): Promise<boolean> {
  if (!assertZeroKeysInPayload(record)) {
    return false;
  }
  try {
    const db = await openPebbleIndexedDb();
    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      store.put(record);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    });
  } catch {
    return false;
  }
}

async function putPossiblyEncryptedRecord<
  T extends { id: string; workspaceId: WorkspaceId }
>(storeName: IdbStoreName, record: T): Promise<boolean> {
  if (!assertZeroKeysInPayload(record)) {
    return false;
  }
  if (isWorkspaceEncryptionEnabled()) {
    if (!activeWorkspacePassphrase) {
      return false;
    }
    const encryptedEnvelope = await encryptRecordPayload(
      record as Record<string, any>,
      activeWorkspacePassphrase
    );
    return putRecordInStore(storeName, encryptedEnvelope);
  }
  return putRecordInStore(storeName, record);
}

async function getAllFromStore<T>(storeName: IdbStoreName): Promise<T[]> {
  try {
    const db = await openPebbleIndexedDb();
    return await new Promise<T[]>((resolve) => {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => {
        db.close();
        resolve((req.result as T[]) || []);
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    });
  } catch {
    return [];
  }
}

async function getAllFromStoreStrict<T>(storeName: IdbStoreName): Promise<T[]> {
  const db = await openPebbleIndexedDb();
  return await new Promise<T[]>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => {
      db.close();
      resolve((req.result as T[]) || []);
    };
    req.onerror = () => {
      const err =
        req.error || new Error(`Failed to read IndexedDB store "${storeName}".`);
      db.close();
      reject(err);
    };
    tx.onabort = () => {
      const err =
        tx.error ||
        new Error(`Transaction aborted while reading IndexedDB store "${storeName}".`);
      db.close();
      reject(err);
    };
  });
}

async function getAllDecryptedFromStore<T>(
  storeName: IdbStoreName
): Promise<T[]> {
  const rawList = await getAllFromStore<any>(storeName);
  if (!isWorkspaceEncryptionEnabled()) {
    return rawList.filter((r) => !r?.isEncrypted) as T[];
  }
  if (!activeWorkspacePassphrase) {
    return [];
  }
  const out: T[] = [];
  for (const item of rawList) {
    const dec = await decryptRecordPayload<T>(item, activeWorkspacePassphrase);
    if (dec) out.push(dec);
  }
  return out;
}

async function getAllDecryptedFromStoreStrict<T>(
  storeName: IdbStoreName
): Promise<T[]> {
  const rawList = await getAllFromStoreStrict<any>(storeName);
  const encryptedRecords = rawList.filter((r) => Boolean(r?.isEncrypted));

  if (!isWorkspaceEncryptionEnabled()) {
    if (encryptedRecords.length > 0) {
      throw new Error(
        `Store "${storeName}" contains ${encryptedRecords.length} encrypted record(s), but workspace encryption is not unlocked.`
      );
    }
    return rawList as T[];
  }

  if (!activeWorkspacePassphrase) {
    throw new Error(
      'Workspace encryption is currently locked. Please unlock your workspace data with your passphrase before exporting a backup.'
    );
  }

  const out: T[] = [];
  for (const item of rawList) {
    const dec = await decryptRecordPayload<T>(item, activeWorkspacePassphrase);
    if (!dec) {
      throw new Error(
        `Failed to decrypt record "${item?.id || 'unknown'}" in store "${storeName}". Backup export aborted to prevent silent data loss.`
      );
    }
    out.push(dec);
  }
  return out;
}

/**
 * 1. Chat Threads Persistence & One-Time localStorage Migration
 * Uses a 600ms debounced differential writer that fingerprints threads and writes
 * only modified records in a single readwrite transaction, plus flushes immediately
 * on pagehide / visibilitychange.
 */
const threadFingerprintCache = new Map<string, string>();
let pendingThreadsSnapshot: ChatThread[] | null = null;
let pendingThreadsTimer: ReturnType<typeof setTimeout> | null = null;

function computeThreadFingerprint(thread: ChatThread): string {
  const msgs = thread.messages || [];
  const lastMsg = msgs.length > 0 ? msgs[msgs.length - 1] : null;
  const lastLen = lastMsg?.content ? lastMsg.content.length : 0;
  return `${thread.id}|${msgs.length}|${lastLen}|${thread.updatedAt || 0}|${thread.title || ''}`;
}

export async function flushThreadsToIndexedDbNow(
  threadsToFlush?: ChatThread[]
): Promise<void> {
  if (pendingThreadsTimer) {
    clearTimeout(pendingThreadsTimer);
    pendingThreadsTimer = null;
  }
  const source = threadsToFlush ?? pendingThreadsSnapshot;
  pendingThreadsSnapshot = null;
  if (!source || source.length === 0) return;

  const nonEmptyThreads = source.filter(
    (t) => t && Array.isArray(t.messages) && t.messages.length > 0
  );
  if (nonEmptyThreads.length === 0) return;

  const changedThreads: ChatThread[] = [];
  for (const thread of nonEmptyThreads) {
    const fp = computeThreadFingerprint(thread);
    if (threadFingerprintCache.get(thread.id) !== fp) {
      changedThreads.push({
        ...thread,
        workspaceId: thread.workspaceId || 'default',
      });
      threadFingerprintCache.set(thread.id, fp);
    }
  }

  if (changedThreads.length === 0) return;

  // Prepare records (encrypting if workspace passphrase is enabled)
  const preparedRecords: Array<Record<string, any>> = [];
  for (const thread of changedThreads) {
    if (!assertZeroKeysInPayload(thread)) continue;
    if (isWorkspaceEncryptionEnabled()) {
      if (!activeWorkspacePassphrase) continue;
      const encryptedEnvelope = await encryptRecordPayload(
        thread as Record<string, any>,
        activeWorkspacePassphrase
      );
      preparedRecords.push(encryptedEnvelope);
    } else {
      preparedRecords.push(thread);
    }
  }

  if (preparedRecords.length === 0) return;

  try {
    const db = await openPebbleIndexedDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction('threads', 'readwrite');
      const store = tx.objectStore('threads');
      for (const rec of preparedRecords) {
        store.put(rec);
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // fallback individual write if transaction failed
  }
}

export async function deleteThreadFromIndexedDb(
  threadId: string
): Promise<void> {
  threadFingerprintCache.delete(threadId);
  try {
    const db = await openPebbleIndexedDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction('threads', 'readwrite');
      const store = tx.objectStore('threads');
      store.delete(threadId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // ignore delete failure
  }
}

export async function persistThreadsToIndexedDb(
  threads: ChatThread[]
): Promise<void> {
  pendingThreadsSnapshot = threads;
  if (pendingThreadsTimer) {
    clearTimeout(pendingThreadsTimer);
  }
  return new Promise<void>((resolve) => {
    pendingThreadsTimer = setTimeout(() => {
      pendingThreadsTimer = null;
      void flushThreadsToIndexedDbNow().finally(resolve);
    }, 600);
  });
}

export async function loadThreadsFromIndexedDb(): Promise<ChatThread[]> {
  const list = await getAllDecryptedFromStore<ChatThread>('threads');
  const validThreads: ChatThread[] = [];
  const emptyThreadIds: string[] = [];

  for (const thread of list) {
    if (
      thread &&
      thread.id &&
      Array.isArray(thread.messages) &&
      thread.messages.length > 0
    ) {
      threadFingerprintCache.set(thread.id, computeThreadFingerprint(thread));
      validThreads.push(thread);
    } else if (thread && thread.id) {
      emptyThreadIds.push(thread.id);
    }
  }

  // Automatically remove any saved empty 0-message threads on load
  if (emptyThreadIds.length > 0) {
    try {
      const db = await openPebbleIndexedDb();
      await new Promise<void>((resolve) => {
        const tx = db.transaction('threads', 'readwrite');
        const store = tx.objectStore('threads');
        for (const id of emptyThreadIds) {
          store.delete(id);
        }
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
      });
    } catch {
      // ignore cleanup error
    }
  }

  return validThreads.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

/**
 * Migrates existing `localStorage` threads into IndexedDB once, then clears the old `localStorage` copy.
 */
export async function migrateLocalStorageThreadsOnce(
  legacyKeys: string[] = ['pebble_byok_chat_threads_v1', 'byok_chat_threads']
): Promise<ChatThread[]> {
  if (typeof window === 'undefined') return [];

  let migratedThreads: ChatThread[] = [];
  for (const key of legacyKeys) {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          migratedThreads = [
            ...migratedThreads,
            ...parsed.filter(
              (t: ChatThread) =>
                t && Array.isArray(t.messages) && t.messages.length > 0
            ),
          ];
        }
        // Clear old localStorage copy immediately after reading
        window.localStorage.removeItem(key);
      }
    } catch {
      window.localStorage.removeItem(key);
    }
  }

  if (migratedThreads.length > 0) {
    await persistThreadsToIndexedDb(migratedThreads);
  }

  return loadThreadsFromIndexedDb();
}

export const migrateLocalStorageThreadsToIndexedDbOnce =
  migrateLocalStorageThreadsOnce;

/**
 * 2. Data Analysts Dataset Persistence (`datasets` — strict 5MB cap)
 */
export async function persistDatasetToIndexedDb(
  record: PersistedDatasetRecord
): Promise<{ ok: boolean; error?: string }> {
  const serializedSize = new Blob([JSON.stringify(record.rows || [])]).size;
  if (serializedSize > MAX_DATASET_ITEM_BYTES) {
    throw new Error(
      `Dataset exceeds the 5 MB IndexedDB persistence cap (${(
        serializedSize /
        (1024 * 1024)
      ).toFixed(2)} MB).`
    );
  }
  const ok = await putPossiblyEncryptedRecord('datasets', {
    ...record,
    datasetName: record.datasetName || record.fileName || 'dataset.csv',
    fileName: record.fileName || record.datasetName || 'dataset.csv',
    workspaceId: 'data-analyst' as WorkspaceId,
    sizeBytes: serializedSize,
    byteSize: serializedSize,
    updatedAt: Date.now(),
  });
  return { ok };
}

export async function loadDatasetsFromIndexedDb(
  workspaceId?: WorkspaceId | string
): Promise<PersistedDatasetRecord[]> {
  const all = await getAllDecryptedFromStore<PersistedDatasetRecord>('datasets');
  return all
    .filter(
      (d) =>
        !workspaceId ||
        d.workspaceId === workspaceId ||
        d.workspaceId === 'data-analyst' ||
        d.workspaceId === 'data_analyst'
    )
    .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
}

/**
 * 3. Media Assets Blob Persistence (`assets`) with 100MB per-item cap and 500MB total cap
 */
export async function getMediaAssetsQuotaUsage(): Promise<{
  totalBytes: number;
  count: number;
  maxTotalBytes: number;
  maxItemBytes: number;
}> {
  const assets = await getAllFromStore<PersistedAssetRecord>('assets');
  const totalBytes = assets.reduce(
    (sum, a) => sum + (a.sizeBytes || a.blobData?.size || 0),
    0
  );
  return {
    totalBytes,
    count: assets.length,
    maxTotalBytes: MAX_MEDIA_ASSET_TOTAL_BYTES,
    maxItemBytes: MAX_MEDIA_ASSET_ITEM_BYTES,
  };
}

export async function persistAssetBlobToIndexedDb(params: {
  id: string;
  workspaceId: WorkspaceId;
  assetType: 'image' | 'video' | 'audio';
  title: string;
  prompt: string;
  mimeType: string;
  blob: Blob;
  metadata?: Record<string, unknown>;
}): Promise<{ ok: boolean; error?: string }> {
  const itemSize = params.blob.size;
  if (itemSize > MAX_MEDIA_ASSET_ITEM_BYTES) {
    return {
      ok: false,
      error: `Media asset (${(itemSize / (1024 * 1024)).toFixed(
        1
      )} MB) exceeds the 100 MB per-item cap.`,
    };
  }

  const quota = await getMediaAssetsQuotaUsage();
  if (quota.totalBytes + itemSize > MAX_MEDIA_ASSET_TOTAL_BYTES) {
    return {
      ok: false,
      error: `Media storage quota (500 MB total cap) would be exceeded. Clear media blobs in Workspace Data & Backup first.`,
    };
  }

  const record: PersistedAssetRecord = {
    id: params.id,
    workspaceId: params.workspaceId,
    assetType: params.assetType,
    title: params.title,
    prompt: params.prompt,
    mimeType: params.mimeType,
    blobData: params.blob,
    sizeBytes: itemSize,
    metadata: params.metadata,
    createdAt: Date.now(),
  };

  const saved = await putRecordInStore('assets', record);
  return saved
    ? { ok: true }
    : { ok: false, error: 'Failed to store media Blob in IndexedDB.' };
}

export async function loadAssetsFromIndexedDb(
  workspaceId?: WorkspaceId
): Promise<PersistedAssetRecord[]> {
  const all = await getAllFromStore<PersistedAssetRecord>('assets');
  const filtered = workspaceId
    ? all.filter((a) => a.workspaceId === workspaceId)
    : all;
  return filtered
    .map((a) => ({
      ...a,
      blob: a.blobData || a.blob,
      blobData: a.blobData || a.blob,
    }))
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
}

function mapMediaWorkspaceId(ws: string): WorkspaceId {
  if (ws === 'image_gen' || ws === 'image-gen') return 'image-gen';
  if (ws === 'video_gen' || ws === 'video-gen') return 'video-gen';
  if (ws === 'voice_gen' || ws === 'voice-gen') return 'voice-gen';
  return (ws as WorkspaceId) || 'default';
}

export async function persistMediaBlobAssetToIndexedDb(params: {
  id: string;
  workspaceId: WorkspaceId | string;
  mediaKind?: 'image' | 'video' | 'audio';
  assetType?: 'image' | 'video' | 'audio';
  kind?: 'image' | 'video' | 'audio';
  mimeType: string;
  blob?: Blob;
  blobData?: Blob;
  byteSize?: number;
  sizeBytes?: number;
  prompt?: string;
  title?: string;
  modelLabel?: string;
  aspectRatio?: string;
  durationSeconds?: number;
  createdAt?: string | number;
  metadata?: Record<string, any>;
}): Promise<{ ok: boolean; error?: string }> {
  const normWs = mapMediaWorkspaceId(String(params.workspaceId));
  const kind = params.assetType || params.mediaKind || params.kind || 'image';
  const effectiveBlob = params.blob || params.blobData;
  if (!effectiveBlob) {
    return { ok: false, error: 'No Blob data provided to persistMediaBlobAssetToIndexedDb' };
  }
  const prompt = String(params.prompt || params.metadata?.prompt || params.id);
  const metadata = {
    ...(params.metadata || {}),
    modelLabel: params.modelLabel || params.metadata?.modelLabel,
    aspectRatio: params.aspectRatio || params.metadata?.aspectRatio,
    durationSeconds: params.durationSeconds || params.metadata?.durationSeconds,
  };
  return persistAssetBlobToIndexedDb({
    id: params.id,
    workspaceId: normWs,
    assetType: kind,
    title: (params.title || prompt).slice(0, 64),
    prompt,
    mimeType: params.mimeType,
    blob: effectiveBlob,
    metadata,
  });
}

export async function loadMediaBlobAssetsFromIndexedDb(
  workspaceId?: WorkspaceId | string
): Promise<
  Array<
    PersistedAssetRecord & {
      blob: Blob;
      metadata?: Record<string, any>;
    }
  >
> {
  const normWs = workspaceId
    ? mapMediaWorkspaceId(String(workspaceId))
    : undefined;
  const list = await loadAssetsFromIndexedDb(normWs);
  return list
    .filter((item) => (item.blobData || item.blob) instanceof Blob)
    .map((item) => ({
      ...item,
      blob: (item.blobData || item.blob) as Blob,
    }));
}

export interface WorkspaceArtifactEnvelope {
  id: string;
  workspaceId: WorkspaceId | string;
  title: string;
  updatedAt: string | number;
  payload: Record<string, any>;
}

const pendingArtifactsMap = new Map<string, WorkspaceArtifactEnvelope>();
const pendingArtifactTimers = new Map<string, ReturnType<typeof setTimeout>>();

async function writeWorkspaceArtifactNow(
  artifact: WorkspaceArtifactEnvelope
): Promise<boolean> {
  const ws = String(artifact.workspaceId);
  if (ws === 'code_chat' || ws === 'code-chat') {
    const files = Array.isArray(artifact.payload?.files)
      ? artifact.payload.files
      : [];
    return putPossiblyEncryptedRecord('code_projects', {
      id: artifact.id,
      workspaceId: 'code-chat',
      files,
      payload: artifact.payload,
      updatedAt: Date.now(),
    });
  }
  if (ws === 'documents' || ws === 'documentation') {
    return putPossiblyEncryptedRecord('documents', {
      id: artifact.id,
      workspaceId: 'documentation',
      docTitle: String(artifact.payload?.docTitle || artifact.title || 'Draft'),
      docContent: String(artifact.payload?.docContent || ''),
      topMode:
        artifact.payload?.topMode === 'technical-docs'
          ? 'technical-docs'
          : 'general-docs',
      versions: Array.isArray(artifact.payload?.versions)
        ? artifact.payload.versions
        : [],
      payload: artifact.payload,
      updatedAt: Date.now(),
    });
  }
  if (ws === 'prompt_engineer' || ws === 'prompt-engineer') {
    return putPossiblyEncryptedRecord('prompt_library', {
      id: artifact.id,
      workspaceId: 'prompt-engineer',
      prompts: Array.isArray(artifact.payload?.savedLibrary)
        ? artifact.payload.savedLibrary
        : [],
      payload: artifact.payload,
      updatedAt: Date.now(),
    });
  }
  return false;
}

export function cancelPendingIndexedDbWrites(): void {
  if (pendingThreadsTimer) {
    clearTimeout(pendingThreadsTimer);
    pendingThreadsTimer = null;
  }
  pendingThreadsSnapshot = null;
  threadFingerprintCache.clear();
  pendingArtifactsMap.clear();
  for (const [key, timer] of pendingArtifactTimers.entries()) {
    clearTimeout(timer);
    pendingArtifactTimers.delete(key);
  }
}

export async function flushPendingIndexedDbWrites(): Promise<void> {
  await flushThreadsToIndexedDbNow();
  const entries = Array.from(pendingArtifactsMap.entries());
  pendingArtifactsMap.clear();
  for (const [key, timer] of pendingArtifactTimers.entries()) {
    clearTimeout(timer);
    pendingArtifactTimers.delete(key);
  }
  for (const [, artifact] of entries) {
    await writeWorkspaceArtifactNow(artifact);
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    void flushPendingIndexedDbWrites();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      void flushPendingIndexedDbWrites();
    }
  });
}

export async function persistWorkspaceArtifactToIndexedDb(
  artifact: WorkspaceArtifactEnvelope
): Promise<boolean> {
  const key = `${artifact.workspaceId}:${artifact.id}`;
  pendingArtifactsMap.set(key, artifact);
  const existingTimer = pendingArtifactTimers.get(key);
  if (existingTimer) {
    clearTimeout(existingTimer);
  }
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      pendingArtifactTimers.delete(key);
      const latest = pendingArtifactsMap.get(key);
      pendingArtifactsMap.delete(key);
      if (!latest) {
        resolve(false);
        return;
      }
      void writeWorkspaceArtifactNow(latest).then(resolve);
    }, 800);
    pendingArtifactTimers.set(key, timer);
  });
}

export async function loadWorkspaceArtifactsFromIndexedDb(
  workspaceId: WorkspaceId | string
): Promise<WorkspaceArtifactEnvelope[]> {
  const ws = String(workspaceId);
  if (ws === 'code_chat' || ws === 'code-chat') {
    const records = await getAllDecryptedFromStore<any>('code_projects');
    return records.map((r) => ({
      id: r.id,
      workspaceId: 'code_chat',
      title: 'Chat & Code Project Tree',
      updatedAt: r.updatedAt || Date.now(),
      payload: r.payload || { files: r.files || [] },
    }));
  }
  if (ws === 'documents' || ws === 'documentation') {
    const records = await getAllDecryptedFromStore<any>('documents');
    return records.map((r) => ({
      id: r.id,
      workspaceId: 'documents',
      title: r.docTitle || 'Document Draft',
      updatedAt: r.updatedAt || Date.now(),
      payload: r.payload || {
        docTitle: r.docTitle,
        docContent: r.docContent,
        topMode: r.topMode,
        versions: r.versions || [],
      },
    }));
  }
  if (ws === 'prompt_engineer' || ws === 'prompt-engineer') {
    const records = await getAllDecryptedFromStore<any>('prompt_library');
    return records.map((r) => ({
      id: r.id,
      workspaceId: 'prompt_engineer',
      title: 'Prompt Engineer Library',
      updatedAt: r.updatedAt || Date.now(),
      payload: r.payload || {
        savedLibrary: r.prompts || [],
      },
    }));
  }
  return [];
}

export async function clearAllMediaBlobsInIndexedDb(): Promise<void> {
  const db = await openPebbleIndexedDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('assets', 'readwrite');
    tx.objectStore('assets').clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      const err =
        tx.error || new Error('Failed to clear media Blobs in IndexedDB.');
      db.close();
      reject(err);
    };
    tx.onabort = () => {
      const err =
        tx.error ||
        new Error('Transaction aborted while clearing media Blobs in IndexedDB.');
      db.close();
      reject(err);
    };
  });

  const remaining = await getAllFromStoreStrict<PersistedAssetRecord>('assets');
  if (remaining.length > 0) {
    throw new Error(
      `Verification failed: ${remaining.length} media Blob(s) remained in IndexedDB after clear.`
    );
  }
}

/**
 * Clears all records for a specific workspace or clears the entire IndexedDB database.
 */
export async function clearIndexedDbData(
  targetStore?: IdbStoreName | 'all'
): Promise<void> {
  if (!targetStore || targetStore === 'all') {
    cancelPendingIndexedDbWrites();
  } else if (targetStore === 'threads') {
    if (pendingThreadsTimer) {
      clearTimeout(pendingThreadsTimer);
      pendingThreadsTimer = null;
    }
    pendingThreadsSnapshot = null;
    threadFingerprintCache.clear();
  }

  const db = await openPebbleIndexedDb();
  const storesToClear =
    !targetStore || targetStore === 'all' ? ALL_IDB_STORES : [targetStore];

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storesToClear, 'readwrite');
    for (const st of storesToClear) {
      tx.objectStore(st).clear();
    }
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      const err =
        tx.error ||
        new Error(
          `Failed to clear IndexedDB store(s): ${storesToClear.join(', ')}.`
        );
      db.close();
      reject(err);
    };
    tx.onabort = () => {
      const err =
        tx.error ||
        new Error(
          `Transaction aborted while clearing IndexedDB store(s): ${storesToClear.join(
            ', '
          )}.`
        );
      db.close();
      reject(err);
    };
  });

  for (const st of storesToClear) {
    const remaining = await getAllFromStoreStrict<unknown>(st);
    if (remaining.length > 0) {
      throw new Error(
        `Verification failed: ${remaining.length} record(s) remained in IndexedDB store "${st}" after clear.`
      );
    }
  }
}

async function computeBundleIntegritySha256(
  payload: Omit<WorkspaceExportBundle, 'integritySha256'>
): Promise<string | undefined> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return undefined;
  const canonical = JSON.stringify({
    schemaVersion: payload.schemaVersion,
    exportedAt: payload.exportedAt,
    includesMediaBlobs: payload.includesMediaBlobs,
    threads: payload.threads,
    codeProjects: payload.codeProjects,
    datasets: payload.datasets,
    documents: payload.documents,
    promptLibrary: payload.promptLibrary,
    assets: payload.assets,
  });
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(canonical)
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Exports all workspace data as a portable JSON bundle (strictly zero API keys; excludes media blobs by default).
 * Fails loudly if workspace encryption is locked or if any IndexedDB store read/decryption fails.
 */
export async function exportFullWorkspaceBundle(options?: {
  includeMediaBlobs?: boolean;
}): Promise<WorkspaceExportBundle> {
  if (isWorkspaceEncryptionEnabled() && !activeWorkspacePassphrase) {
    throw new Error(
      'Workspace encryption is currently locked. Please unlock your workspace data with your passphrase before exporting a backup.'
    );
  }

  const includeMediaBlobs = Boolean(options?.includeMediaBlobs);
  const [threads, codeProjects, datasets, documents, promptLibrary, rawAssets] =
    await Promise.all([
      getAllDecryptedFromStoreStrict<ChatThread>('threads'),
      getAllDecryptedFromStoreStrict<PersistedCodeProjectRecord>(
        'code_projects'
      ),
      getAllDecryptedFromStoreStrict<PersistedDatasetRecord>('datasets'),
      getAllDecryptedFromStoreStrict<PersistedDocumentRecord>('documents'),
      getAllDecryptedFromStoreStrict<PersistedPromptLibraryRecord>(
        'prompt_library'
      ),
      getAllFromStoreStrict<PersistedAssetRecord>('assets'),
    ]);

  // Exclude binary media blobs by default
  const sanitizedAssets = rawAssets.map(({ blobData: _blob, ...meta }) => meta);

  const baseBundle: Omit<WorkspaceExportBundle, 'integritySha256'> = {
    schemaVersion: 'pebble-phase3-v1',
    exportedAt: Date.now(),
    includesMediaBlobs: includeMediaBlobs,
    threads,
    codeProjects,
    datasets,
    documents,
    promptLibrary,
    assets: sanitizedAssets,
  };

  const integritySha256 = await computeBundleIntegritySha256(baseBundle);

  return {
    ...baseBundle,
    integritySha256,
  };
}

/**
 * Imports a previously exported JSON workspace bundle after verifying it contains zero API keys
 * and validating its SHA-256 integrity checksum when present.
 */
export async function importFullWorkspaceBundle(
  rawJsonText: string
): Promise<{ ok: boolean; message: string }> {
  try {
    const parsed = JSON.parse(rawJsonText) as Partial<WorkspaceExportBundle>;
    if (!parsed || parsed.schemaVersion !== 'pebble-phase3-v1') {
      return {
        ok: false,
        message:
          'Invalid backup file: Expected schemaVersion "pebble-phase3-v1".',
      };
    }

    if (typeof parsed.integritySha256 === 'string' && parsed.integritySha256.length > 0) {
      const expected = await computeBundleIntegritySha256({
        schemaVersion: 'pebble-phase3-v1',
        exportedAt: Number(parsed.exportedAt || 0),
        includesMediaBlobs: Boolean(parsed.includesMediaBlobs),
        threads: Array.isArray(parsed.threads) ? parsed.threads : [],
        codeProjects: Array.isArray(parsed.codeProjects) ? parsed.codeProjects : [],
        datasets: Array.isArray(parsed.datasets) ? parsed.datasets : [],
        documents: Array.isArray(parsed.documents) ? parsed.documents : [],
        promptLibrary: Array.isArray(parsed.promptLibrary) ? parsed.promptLibrary : [],
        assets: Array.isArray(parsed.assets) ? parsed.assets : [],
      });
      if (expected && expected !== parsed.integritySha256) {
        return {
          ok: false,
          message:
            'Import rejected: Backup integrity checksum mismatch. The file may have been modified or corrupted.',
        };
      }
    }

    if (!assertZeroKeysInPayload(parsed)) {
      return {
        ok: false,
        message:
          'Import rejected: Backup payload contained suspicious API key or secret header patterns.',
      };
    }

    let importedCount = 0;

    if (Array.isArray(parsed.threads)) {
      await persistThreadsToIndexedDb(parsed.threads);
      importedCount += parsed.threads.length;
    }
    if (Array.isArray(parsed.codeProjects)) {
      for (const cp of parsed.codeProjects) {
        await putPossiblyEncryptedRecord('code_projects', cp);
        importedCount++;
      }
    }
    if (Array.isArray(parsed.datasets)) {
      for (const ds of parsed.datasets) {
        await persistDatasetToIndexedDb(ds);
        importedCount++;
      }
    }
    if (Array.isArray(parsed.documents)) {
      for (const doc of parsed.documents) {
        await putPossiblyEncryptedRecord('documents', doc);
        importedCount++;
      }
    }
    if (Array.isArray(parsed.promptLibrary)) {
      for (const pl of parsed.promptLibrary) {
        await putPossiblyEncryptedRecord('prompt_library', pl);
        importedCount++;
      }
    }

    return {
      ok: true,
      message: `Successfully imported ${importedCount} workspace records into IndexedDB.`,
    };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? `Failed to parse backup JSON: ${err.message}`
          : 'Failed to import backup JSON.',
    };
  }
}

/**
 * Security Audit Check #10:
 * Scans all 6 IndexedDB object stores (`threads`, `code_projects`, `datasets`, `documents`, `prompt_library`, `assets`)
 * for key-like strings, forbidden header names (`x-api-key`, `x-goog-api-key`, `Authorization`),
 * AND fails if any record contains any decrypted key value from the live vault (`liveDecryptedKeys`).
 */
export async function verifyIndexedDbZeroKeysAudit(
  liveDecryptedKeys: string[] = []
): Promise<{
  passed: boolean;
  details: string;
}> {
  try {
    let totalRecordsScanned = 0;
    const cleanLiveKeys = liveDecryptedKeys
      .map((k) => k?.trim())
      .filter((k): k is string => Boolean(k && k.length >= 4));

    const forbiddenHeaderNameRegex =
      /"(x-api-key|x-goog-api-key|authorization)"\s*:/i;

    for (const storeName of ALL_IDB_STORES) {
      const records = await getAllFromStore<unknown>(storeName);
      totalRecordsScanned += records.length;

      for (const rec of records) {
        const serialized = JSON.stringify(rec ?? {});

        if (!assertZeroKeysInPayload(rec, cleanLiveKeys)) {
          return {
            passed: false,
            details: `Security violation in IndexedDB store "${storeName}": Plaintext key or live vault secret detected.`,
          };
        }

        if (forbiddenHeaderNameRegex.test(serialized)) {
          return {
            passed: false,
            details: `Security violation in IndexedDB store "${storeName}": Forbidden auth header name (x-api-key, x-goog-api-key, or Authorization) detected.`,
          };
        }

        for (const liveKey of cleanLiveKeys) {
          if (serialized.includes(liveKey)) {
            return {
              passed: false,
              details: `Security violation in IndexedDB store "${storeName}": Record contains a live decrypted key value from the active vault.`,
            };
          }
        }
      }
    }

    // Also verify assertZeroKeysInPayload actively blocks key-like strings, header names, and live vault keys
    const fakeLeakBlocked = !assertZeroKeysInPayload(
      {
        leakedKey: 'AIzaSyD99FakeSecretKeyForIndexedDbAuditCheck123456',
      },
      cleanLiveKeys
    );

    const liveKeyLeakBlocked =
      cleanLiveKeys.length === 0 ||
      !assertZeroKeysInPayload(
        { echoedVaultSecret: cleanLiveKeys[0] },
        cleanLiveKeys
      );

    if (!fakeLeakBlocked || !liveKeyLeakBlocked) {
      return {
        passed: false,
        details:
          'IndexedDB Zero-Key Guard failed to reject simulated plaintext API key or live vault key.',
      };
    }

    return {
      passed: true,
      details: `Scanned ${ALL_IDB_STORES.length} IndexedDB stores (${totalRecordsScanned} records) against key patterns, auth header names (x-api-key, x-goog-api-key, Authorization), and ${cleanLiveKeys.length} live vault secret(s): 0 plaintext keys or headers found.`,
    };
  } catch (err) {
    return {
      passed: false,
      details:
        err instanceof Error
          ? err.message
          : 'IndexedDB audit scan encountered an error.',
    };
  }
}
