import { EncryptedKeyPayload, DecryptedSecretBundle } from './types';

export const PBKDF2_ITERATIONS = 600000;
export const MIN_PASSPHRASE_LENGTH = 12;
const SALT_BYTE_LENGTH = 16;
const IV_BYTE_LENGTH = 12;

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesGcmKey(
  passphrase: string,
  salt: Uint8Array
): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const keyMaterial = await window.crypto.subtle.importKey(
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
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypts a DecryptedSecretBundle (API key + optional customHeadersJson) using
 * PBKDF2 (SHA-256, 600,000 iterations, 16-byte random salt) and AES-256-GCM (12-byte random IV).
 * Enforces a minimum 12-character passphrase to resist offline brute-force attacks.
 */
export async function encryptSecretBundle(
  bundle: DecryptedSecretBundle,
  passphrase: string
): Promise<EncryptedKeyPayload> {
  if (!passphrase || passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(
      `Vault Passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters long to resist offline brute-force attacks.`
    );
  }

  const salt = window.crypto.getRandomValues(new Uint8Array(SALT_BYTE_LENGTH));
  const iv = window.crypto.getRandomValues(new Uint8Array(IV_BYTE_LENGTH));
  const aesKey = await deriveAesGcmKey(passphrase, salt);

  const encoder = new TextEncoder();
  const serialized = JSON.stringify({
    rawApiKey: bundle.rawApiKey,
    customHeadersJson: bundle.customHeadersJson || undefined,
  });
  const encodedPlaintext = encoder.encode(serialized);

  const ciphertextBuffer = await window.crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv as unknown as BufferSource,
    },
    aesKey,
    encodedPlaintext
  );

  return {
    ciphertextBase64: uint8ArrayToBase64(new Uint8Array(ciphertextBuffer)),
    ivBase64: uint8ArrayToBase64(iv),
    saltBase64: uint8ArrayToBase64(salt),
  };
}

/**
 * Decrypts an EncryptedKeyPayload back into the DecryptedSecretBundle (API key + customHeadersJson).
 * Also handles legacy single-string payloads gracefully.
 */
export async function decryptSecretBundle(
  payload: EncryptedKeyPayload,
  passphrase: string
): Promise<DecryptedSecretBundle> {
  const salt = base64ToUint8Array(payload.saltBase64);
  const iv = base64ToUint8Array(payload.ivBase64);
  const ciphertext = base64ToUint8Array(payload.ciphertextBase64);

  const aesKey = await deriveAesGcmKey(passphrase, salt);

  const decryptedBuffer = await window.crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: iv as unknown as BufferSource,
    },
    aesKey,
    ciphertext as unknown as BufferSource
  );

  const decoder = new TextDecoder();
  const decodedText = decoder.decode(decryptedBuffer);

  try {
    const parsed = JSON.parse(decodedText);
    if (parsed && typeof parsed === 'object' && typeof parsed.rawApiKey === 'string') {
      return {
        rawApiKey: parsed.rawApiKey,
        customHeadersJson:
          typeof parsed.customHeadersJson === 'string'
            ? parsed.customHeadersJson
            : undefined,
      };
    }
  } catch {
    // Fallback if payload was a raw key string
  }

  return { rawApiKey: decodedText };
}

/**
 * Validates that a JSON string is a valid flat JSON object of string key-value pairs (for headers)
 * or valid JSON object (for optional request parameters).
 */
export function validateJsonObjectString(
  jsonText: string,
  fieldLabel: string,
  requireStringValues = false
): { valid: boolean; error?: string; normalized?: string } {
  const trimmed = jsonText.trim();
  if (!trimmed || trimmed === '{}' || trimmed === '{\n  \n}') {
    return { valid: true, normalized: undefined };
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        valid: false,
        error: `${fieldLabel} must be a JSON object (e.g., {"Header-Name": "value"}).`,
      };
    }

    if (requireStringValues) {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v !== 'string') {
          return {
            valid: false,
            error: `${fieldLabel} key "${k}" must have a string value.`,
          };
        }
      }
    }

    return { valid: true, normalized: JSON.stringify(parsed, null, 2) };
  } catch (err) {
    return {
      valid: false,
      error: `Invalid JSON in ${fieldLabel}: ${
        err instanceof Error ? err.message : 'Syntax error'
      }`,
    };
  }
}

/**
 * Generates a safe masked representation of an API key (e.g., "AIz••••••4f9a").
 */
export function maskApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed.length <= 8) {
    return '••••••••';
  }
  const prefix = trimmed.slice(0, 3);
  const suffix = trimmed.slice(-4);
  return `${prefix}••••••${suffix}`;
}

/**
 * Runs a live self-test of the Web Crypto API PBKDF2 (600,000 iterations) + AES-256-GCM
 * implementation including encrypted customHeadersJson round-trip and <12 char passphrase rejection.
 */
export async function verifyWebCryptoSelfTest(): Promise<{
  passed: boolean;
  details: string;
}> {
  try {
    if (
      typeof window === 'undefined' ||
      !window.crypto ||
      !window.crypto.subtle
    ) {
      return {
        passed: false,
        details: 'window.crypto.subtle is unavailable in this browser context.',
      };
    }

    // 1. Verify weak passphrase (< 12 chars) is rejected
    let weakRejected = false;
    try {
      await encryptSecretBundle({ rawApiKey: 'test' }, 'short123');
    } catch {
      weakRejected = true;
    }
    if (!weakRejected) {
      return {
        passed: false,
        details: 'Failed to reject passphrase shorter than 12 characters.',
      };
    }

    // 2. Verify full secret bundle (API key + customHeadersJson) round-trip
    const sampleSecret = `pebble_audit_key_${Date.now()}`;
    const sampleHeaders = '{"X-Custom-Token":"secret_header_token_99"}';
    const strongPassphrase = 'correct-horse-battery-staple-2026';

    const encrypted = await encryptSecretBundle(
      { rawApiKey: sampleSecret, customHeadersJson: sampleHeaders },
      strongPassphrase
    );
    const decrypted = await decryptSecretBundle(encrypted, strongPassphrase);

    const isCiphertextDistinct =
      encrypted.ciphertextBase64.length > 24 &&
      !encrypted.ciphertextBase64.includes(sampleSecret) &&
      !encrypted.ciphertextBase64.includes('secret_header_token_99');

    const roundTripMatch =
      decrypted.rawApiKey === sampleSecret &&
      decrypted.customHeadersJson === sampleHeaders;

    if (isCiphertextDistinct && roundTripMatch) {
      return {
        passed: true,
        details: `PBKDF2 (${PBKDF2_ITERATIONS.toLocaleString()} iter, SHA-256, 12+ char passphrase enforced) + AES-256-GCM encrypted API key & custom headers verified.`,
      };
    }
    return {
      passed: false,
      details: 'Decrypted bundle did not match or ciphertext leaked plaintext.',
    };
  } catch (err) {
    return {
      passed: false,
      details:
        err instanceof Error
          ? err.message
          : 'Web Crypto self-test threw an error.',
    };
  }
}

/**
 * Scans localStorage and sessionStorage to verify that no plaintext API keys
 * or plaintext customHeadersJson exist on disk.
 */
export function scanStorageForPlaintextKeys(): {
  passed: boolean;
  details: string;
} {
  if (typeof window === 'undefined') {
    return { passed: true, details: 'Server environment; no browser storage.' };
  }

  const rawKeyPatterns = [
    /AIzaSy[A-Za-z0-9_-]{30,}/,
    /sk-proj-[A-Za-z0-9_-]{20,}/,
    /sk-ant-api03-[A-Za-z0-9_-]{20,}/,
    /sk-or-v1-[A-Za-z0-9_-]{20,}/,
    /"apiKey"\s*:\s*"[^"]+"/,
    /"rawApiKey"\s*:\s*"[^"]+"/,
    /"customHeadersJson"\s*:\s*"[^"]+"/,
  ];

  const stores: { name: string; storage: Storage }[] = [
    { name: 'localStorage', storage: window.localStorage },
    { name: 'sessionStorage', storage: window.sessionStorage },
  ];

  for (const { name, storage } of stores) {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (!k) continue;
      const val = storage.getItem(k) || '';
      for (const regex of rawKeyPatterns) {
        if (regex.test(val)) {
          return {
            passed: false,
            details: `Detected potential plaintext secret or unencrypted customHeadersJson in ${name} key "${k}".`,
          };
        }
      }
    }
  }

  return {
    passed: true,
    details:
      'Scanned localStorage & sessionStorage: 0 plaintext API keys and 0 plaintext customHeadersJson found.',
  };
}
