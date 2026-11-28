/**
 * Zero-Knowledge Cloud Sync Cryptographic Module
 *
 * Implements client-side AES-256-GCM encryption with PBKDF2-SHA256 (600,000 iterations).
 * The derived CryptoKey is non-extractable and kept in memory only.
 * AAD binding (uid:threadId:workspaceId) guarantees ciphertexts cannot be swapped between threads.
 */

export const SYNC_VERIFIER_CONSTANT = 'pebble-sync-v1';
export const SYNC_PBKDF2_ITERATIONS = 600_000;
export const SYNC_SALT_LENGTH = 16; // 16 bytes = 24 chars in Base64
export const SYNC_IV_LENGTH = 12; // 12 bytes = 16 chars in Base64
export const SYNC_VERIFIER_AAD = 'pebble-verifier-aad';

/**
 * Encodes Uint8Array to standard Base64 string
 */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Decodes standard Base64 string to Uint8Array
 */
export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Generates cryptographically secure random bytes
 */
export function generateRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

/**
 * Derives a non-extractable AES-GCM 256-bit CryptoKey from a user passphrase using PBKDF2-SHA256
 */
export async function deriveSyncCryptoKey(
  passphrase: string,
  saltBytes: Uint8Array,
  iterations: number = SYNC_PBKDF2_ITERATIONS
): Promise<CryptoKey> {
  if (!passphrase || passphrase.length < 12) {
    throw new Error('Sync passphrase must be at least 12 characters.');
  }

  const encoder = new TextEncoder();
  const passphraseBytes = encoder.encode(passphrase);

  const baseKey = await crypto.subtle.importKey(
    'raw',
    passphraseBytes,
    'PBKDF2',
    false,
    ['deriveKey']
  );

  const derivedKey = await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes as unknown as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false, // non-extractable: cannot be exported from memory
    ['encrypt', 'decrypt']
  );

  return derivedKey;
}

/**
 * Creates a verifier token by encrypting the constant "pebble-sync-v1"
 */
export async function createSyncVerifier(
  key: CryptoKey
): Promise<{ verifierIv: string; verifierCt: string }> {
  const encoder = new TextEncoder();
  const iv = generateRandomBytes(SYNC_IV_LENGTH);
  const plaintextBytes = encoder.encode(SYNC_VERIFIER_CONSTANT);
  const aadBytes = encoder.encode(SYNC_VERIFIER_AAD);

  const ciphertextBuffer = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv as unknown as BufferSource,
      additionalData: aadBytes as unknown as BufferSource,
    },
    key,
    plaintextBytes as unknown as BufferSource
  );

  return {
    verifierIv: bytesToBase64(iv),
    verifierCt: bytesToBase64(new Uint8Array(ciphertextBuffer)),
  };
}

/**
 * Validates that a candidate CryptoKey can decrypt the sync verifier
 */
export async function verifySyncCryptoKey(
  key: CryptoKey,
  verifierIvBase64: string,
  verifierCtBase64: string
): Promise<boolean> {
  try {
    const iv = base64ToBytes(verifierIvBase64);
    const ct = base64ToBytes(verifierCtBase64);
    const aadBytes = new TextEncoder().encode(SYNC_VERIFIER_AAD);

    const decryptedBuffer = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: iv as unknown as BufferSource,
        additionalData: aadBytes as unknown as BufferSource,
      },
      key,
      ct as unknown as BufferSource
    );

    const decryptedText = new TextDecoder().decode(decryptedBuffer);
    return decryptedText === SYNC_VERIFIER_CONSTANT;
  } catch {
    return false;
  }
}

/**
 * Encrypts a chat thread payload (title and messages) using AES-256-GCM
 * with Authenticated Additional Data (AAD) = `${uid}:${threadId}:${workspaceId}`
 */
export async function encryptThreadPayload(
  payload: { title: string; messages: unknown[] },
  key: CryptoKey,
  aad: string
): Promise<{ iv: string; ct: string }> {
  const encoder = new TextEncoder();
  const iv = generateRandomBytes(SYNC_IV_LENGTH);
  const jsonString = JSON.stringify(payload);
  const plaintextBytes = encoder.encode(jsonString);
  const aadBytes = encoder.encode(aad);

  const ciphertextBuffer = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv as unknown as BufferSource,
      additionalData: aadBytes as unknown as BufferSource,
    },
    key,
    plaintextBytes as unknown as BufferSource
  );

  return {
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ciphertextBuffer)),
  };
}

/**
 * Decrypts a chat thread payload using AES-256-GCM and verifies AAD
 */
export async function decryptThreadPayload(
  ivBase64: string,
  ctBase64: string,
  key: CryptoKey,
  aad: string
): Promise<{ title: string; messages: unknown[] }> {
  const iv = base64ToBytes(ivBase64);
  const ct = base64ToBytes(ctBase64);
  const aadBytes = new TextEncoder().encode(aad);

  const decryptedBuffer = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: iv as unknown as BufferSource,
      additionalData: aadBytes as unknown as BufferSource,
    },
    key,
    ct as unknown as BufferSource
  );

  const jsonString = new TextDecoder().decode(decryptedBuffer);
  const parsed = JSON.parse(jsonString);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Malformed thread decrypted payload.');
  }

  return {
    title: typeof parsed.title === 'string' ? parsed.title : 'Conversation',
    messages: Array.isArray(parsed.messages) ? parsed.messages : [],
  };
}

/**
 * Assesses the strength of a candidate sync passphrase
 */
export function evaluatePassphraseStrength(passphrase: string): {
  isValid: boolean;
  score: number; // 0 to 4
  feedback: string;
} {
  if (!passphrase) {
    return { isValid: false, score: 0, feedback: 'Enter at least 12 characters.' };
  }
  if (passphrase.length < 12) {
    return {
      isValid: false,
      score: 1,
      feedback: `Too short (${passphrase.length}/12 chars minimum).`,
    };
  }

  let score = 1;
  const hasLower = /[a-z]/.test(passphrase);
  const hasUpper = /[A-Z]/.test(passphrase);
  const hasDigit = /[0-9]/.test(passphrase);
  const hasSymbol = /[^a-zA-Z0-9]/.test(passphrase);

  const varietyCount = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length;
  if (varietyCount >= 2 && passphrase.length >= 14) score = 2;
  if (varietyCount >= 3 && passphrase.length >= 16) score = 3;
  if (varietyCount >= 4 && passphrase.length >= 20) score = 4;

  let feedback = 'Acceptable (12+ characters)';
  if (score >= 4) feedback = 'Very Strong passphrase';
  else if (score >= 3) feedback = 'Strong passphrase';
  else if (score >= 2) feedback = 'Good passphrase';

  return { isValid: true, score, feedback };
}
