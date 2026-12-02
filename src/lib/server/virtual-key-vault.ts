import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ApiFormat, ConnectionStatus, ProviderType } from '../types';

/**
 * Topology 3 — Server-Side Vault-Backed Virtual Key Gateway
 *
 * Implements envelope encryption per Section 5.1 & Section 9.4 of the BYOK Gateway Architecture Specification:
 * 1. Per-Record 256-bit Data Encryption Key (DEK): CSPRNG `crypto.randomBytes(32)`.
 * 2. Payload Encryption: Plaintext secret bundle `{ rawApiKey, customHeadersJson }` is encrypted with the DEK
 *    using `aes-256-gcm` with a unique 12-byte IV (`payloadIv`), 16-byte auth tag (`payloadTag`), and
 *    AAD = `${userId}:${provider}:${connectionId}:payload:v1`.
 * 3. Envelope Wrapping: The per-record DEK is wrapped by the 256-bit Server Master KEK using `aes-256-gcm`
 *    with a unique 12-byte IV (`dekWrapIv`), 16-byte auth tag (`dekWrapTag`), and
 *    AAD = `${userId}:${provider}:${connectionId}:dek:v1`.
 * 4. Ephemeral Buffer Zeroing: Both plaintext and raw DEK buffers are explicitly zeroed (`buf.fill(0)`)
 *    inside `finally` blocks immediately after encryption or decryption.
 * 5. Write-Only Contract: Public serialization returns only `VirtualKeyConnectionPublic` metadata
 *    (connectionId, provider, label, defaultModel, endpointUrl, maskedHint, status, createdAt, updatedAt, lastValidatedAt).
 *    Neither raw keys nor ciphertexts are ever returned to the browser.
 */

export interface VirtualKeyConnectionRecord {
  connectionId: string;
  userId: string;
  provider: ProviderType;
  apiFormat?: ApiFormat;
  label: string;
  defaultModel: string;
  endpointUrl: string;
  maskedHint: string;
  status: ConnectionStatus | 'revoked';
  keyVersion: number;
  dekWrappedBase64: string;
  dekWrapIvBase64: string;
  dekWrapTagBase64: string;
  payloadCiphertextBase64: string;
  payloadIvBase64: string;
  payloadTagBase64: string;
  createdAt: number;
  updatedAt: number;
  lastValidatedAt: number | null;
}

export interface VirtualKeyConnectionPublic {
  connectionId: string;
  userId: string;
  provider: ProviderType;
  apiFormat?: ApiFormat;
  label: string;
  defaultModel: string;
  endpointUrl: string;
  maskedHint: string;
  status: ConnectionStatus | 'revoked';
  createdAt: number;
  updatedAt: number;
  lastValidatedAt: number | null;
}

export interface DecryptedVirtualKeyMaterial {
  connectionId: string;
  userId: string;
  provider: ProviderType;
  apiFormat?: ApiFormat;
  defaultModel: string;
  endpointUrl: string;
  rawApiKey: string;
  customHeadersJson?: string;
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

let cachedMasterKek: Buffer | null = null;

function getMasterKekBuffer(): Buffer {
  const envKey = (process.env.BYOK_VAULT_MASTER_KEY || '').trim();
  if (envKey) {
    // Support 64-char hex or base64 or arbitrary passphrase hashed with SHA-256
    if (/^[0-9a-fA-F]{64}$/.test(envKey)) {
      return Buffer.from(envKey, 'hex');
    }
    try {
      const b64 = Buffer.from(envKey, 'base64');
      if (b64.byteLength === 32) {
        return b64;
      }
    } catch {
      // fall through to sha256 derivation
    }
    return crypto.createHash('sha256').update(envKey, 'utf8').digest();
  }
  if (!cachedMasterKek) {
    // Deterministic local container KEK derived from machine/applet identifier or ephemeral CSPRNG
    const fallbackSeed =
      process.env.FIREBASE_PROJECT_ID ||
      process.env.APP_URL ||
      'pebble-topology3-envelope-vault-kek-v1';
    cachedMasterKek = crypto
      .createHmac('sha256', 'pebble-kms-root-domain-separator-v1')
      .update(fallbackSeed, 'utf8')
      .digest();
  }
  return Buffer.from(cachedMasterKek);
}

/**
 * Generates a non-reversible masked key hint (`sk-p...4f9a`) safe for UI display.
 * Never reveals full secrets even for short tokens.
 */
export function buildMaskedKeyHint(rawApiKey: string): string {
  const clean = (rawApiKey || '').trim();
  if (!clean) return 'No key (custom header)';
  if (clean.length <= 8) {
    return `${clean.slice(0, 2)}••••${clean.slice(-1)}`;
  }
  const prefix = clean.slice(0, 4);
  const suffix = clean.slice(-4);
  return `${prefix}••••${suffix}`;
}

export function buildEnvelopeAad(
  userId: string,
  provider: string,
  connectionId: string,
  purpose: 'payload' | 'dek',
  keyVersion = 1
): Buffer {
  return Buffer.from(
    `${userId}:${provider}:${connectionId}:${purpose}:v${keyVersion}`,
    'utf8'
  );
}

/**
 * Encrypts `{ rawApiKey, customHeadersJson }` using a fresh 256-bit DEK and wraps the DEK
 * with the server Master KEK using AES-256-GCM and AAD context binding.
 */
export function encryptVirtualConnectionEnvelope(params: {
  connectionId: string;
  userId: string;
  provider: ProviderType;
  apiFormat?: ApiFormat;
  label: string;
  defaultModel: string;
  endpointUrl: string;
  rawApiKey: string;
  customHeadersJson?: string;
  status?: ConnectionStatus;
}): VirtualKeyConnectionRecord {
  const {
    connectionId,
    userId,
    provider,
    apiFormat,
    label,
    defaultModel,
    endpointUrl,
    rawApiKey,
    customHeadersJson,
    status = 'connected',
  } = params;

  if (!VALID_ID_RE.test(connectionId)) {
    throw new Error('Invalid connectionId format.');
  }
  if (!userId || userId.trim().length === 0) {
    throw new Error('A valid userId is required for envelope encryption.');
  }

  const keyVersion = 1;
  const dek = crypto.randomBytes(32);
  const kek = getMasterKekBuffer();
  const plaintextBuf = Buffer.from(
    JSON.stringify({
      rawApiKey: rawApiKey.trim(),
      ...(customHeadersJson ? { customHeadersJson } : {}),
    }),
    'utf8'
  );

  try {
    // 1. Encrypt secret bundle with per-record DEK
    const payloadIv = crypto.randomBytes(12);
    const payloadAad = buildEnvelopeAad(
      userId,
      provider,
      connectionId,
      'payload',
      keyVersion
    );
    const payloadCipher = crypto.createCipheriv('aes-256-gcm', dek, payloadIv);
    payloadCipher.setAAD(payloadAad);
    const payloadCt = Buffer.concat([
      payloadCipher.update(plaintextBuf),
      payloadCipher.final(),
    ]);
    const payloadTag = payloadCipher.getAuthTag();

    // 2. Wrap DEK with Master KEK
    const dekWrapIv = crypto.randomBytes(12);
    const dekAad = buildEnvelopeAad(
      userId,
      provider,
      connectionId,
      'dek',
      keyVersion
    );
    const wrapCipher = crypto.createCipheriv('aes-256-gcm', kek, dekWrapIv);
    wrapCipher.setAAD(dekAad);
    const dekWrapped = Buffer.concat([wrapCipher.update(dek), wrapCipher.final()]);
    const dekWrapTag = wrapCipher.getAuthTag();

    const now = Date.now();
    return {
      connectionId,
      userId,
      provider,
      apiFormat,
      label: (label || defaultModel || 'Virtual Key Connection').trim().slice(0, 120),
      defaultModel: defaultModel.trim().slice(0, 160),
      endpointUrl: endpointUrl.trim().slice(0, 500),
      maskedHint: buildMaskedKeyHint(rawApiKey),
      status,
      keyVersion,
      dekWrappedBase64: dekWrapped.toString('base64'),
      dekWrapIvBase64: dekWrapIv.toString('base64'),
      dekWrapTagBase64: dekWrapTag.toString('base64'),
      payloadCiphertextBase64: payloadCt.toString('base64'),
      payloadIvBase64: payloadIv.toString('base64'),
      payloadTagBase64: payloadTag.toString('base64'),
      createdAt: now,
      updatedAt: now,
      lastValidatedAt: status === 'connected' ? now : null,
    };
  } finally {
    // Zero sensitive key material immediately
    dek.fill(0);
    kek.fill(0);
    plaintextBuf.fill(0);
  }
}

/**
 * Unwraps the per-record DEK and decrypts the secret bundle strictly for `expectedUserId`.
 * Fails closed if `expectedUserId` does not match, if the record is revoked, or if any
 * AAD / authentication tag check fails.
 */
export function decryptVirtualConnectionEnvelope(
  record: VirtualKeyConnectionRecord,
  expectedUserId: string
): DecryptedVirtualKeyMaterial {
  if (!record || record.status === 'revoked') {
    throw new Error('Virtual key connection has been revoked or does not exist.');
  }
  if (!expectedUserId || record.userId !== expectedUserId) {
    throw new Error(
      'Cross-tenant access denied: connectionId does not belong to the authenticated principal.'
    );
  }

  const kek = getMasterKekBuffer();
  let dek: Buffer | null = null;
  let decryptedBuf: Buffer | null = null;

  try {
    // 1. Unwrap DEK using expectedUserId in AAD (guaranteed to fail if userId was tampered)
    const dekWrapIv = Buffer.from(record.dekWrapIvBase64, 'base64');
    const dekWrapTag = Buffer.from(record.dekWrapTagBase64, 'base64');
    const dekWrapped = Buffer.from(record.dekWrappedBase64, 'base64');
    const dekAad = buildEnvelopeAad(
      expectedUserId,
      record.provider,
      record.connectionId,
      'dek',
      record.keyVersion
    );

    const unwrapDecipher = crypto.createDecipheriv('aes-256-gcm', kek, dekWrapIv);
    unwrapDecipher.setAAD(dekAad);
    unwrapDecipher.setAuthTag(dekWrapTag);
    dek = Buffer.concat([
      unwrapDecipher.update(dekWrapped),
      unwrapDecipher.final(),
    ]);

    // 2. Decrypt secret payload using unwrapped DEK and expectedUserId in AAD
    const payloadIv = Buffer.from(record.payloadIvBase64, 'base64');
    const payloadTag = Buffer.from(record.payloadTagBase64, 'base64');
    const payloadCt = Buffer.from(record.payloadCiphertextBase64, 'base64');
    const payloadAad = buildEnvelopeAad(
      expectedUserId,
      record.provider,
      record.connectionId,
      'payload',
      record.keyVersion
    );

    const payloadDecipher = crypto.createDecipheriv('aes-256-gcm', dek, payloadIv);
    payloadDecipher.setAAD(payloadAad);
    payloadDecipher.setAuthTag(payloadTag);
    decryptedBuf = Buffer.concat([
      payloadDecipher.update(payloadCt),
      payloadDecipher.final(),
    ]);

    const parsed = JSON.parse(decryptedBuf.toString('utf8')) as {
      rawApiKey?: string;
      customHeadersJson?: string;
    };

    return {
      connectionId: record.connectionId,
      userId: record.userId,
      provider: record.provider,
      apiFormat: record.apiFormat,
      defaultModel: record.defaultModel,
      endpointUrl: record.endpointUrl,
      rawApiKey: typeof parsed.rawApiKey === 'string' ? parsed.rawApiKey : '',
      customHeadersJson:
        typeof parsed.customHeadersJson === 'string'
          ? parsed.customHeadersJson
          : undefined,
    };
  } finally {
    kek.fill(0);
    if (dek) dek.fill(0);
    if (decryptedBuf) decryptedBuf.fill(0);
  }
}

export function toPublicVirtualConnection(
  record: VirtualKeyConnectionRecord
): VirtualKeyConnectionPublic {
  return {
    connectionId: record.connectionId,
    userId: record.userId,
    provider: record.provider,
    apiFormat: record.apiFormat,
    label: record.label,
    defaultModel: record.defaultModel,
    endpointUrl: record.endpointUrl,
    maskedHint: record.maskedHint,
    status: record.status,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    lastValidatedAt: record.lastValidatedAt,
  };
}

export class ServerVirtualKeyVaultStore {
  private readonly recordsById = new Map<string, VirtualKeyConnectionRecord>();
  private readonly persistPath: string | null;

  constructor(persistPath?: string | null) {
    this.persistPath =
      persistPath !== undefined
        ? persistPath
        : path.resolve(process.cwd(), '.aistudio', 'server-virtual-key-vault.json');
  }

  async loadFromDiskIfPresent(): Promise<void> {
    if (!this.persistPath) return;
    try {
      const raw = await fs.readFile(this.persistPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item.connectionId === 'string' && item.status !== 'revoked') {
            this.recordsById.set(item.connectionId, item as VirtualKeyConnectionRecord);
          }
        }
      }
    } catch {
      // No persisted vault file yet
    }
  }

  private async persistToDisk(): Promise<void> {
    if (!this.persistPath) return;
    try {
      await fs.mkdir(path.dirname(this.persistPath), { recursive: true });
      const activeRecords = Array.from(this.recordsById.values()).filter(
        (r) => r.status !== 'revoked'
      );
      await fs.writeFile(
        this.persistPath,
        JSON.stringify(activeRecords, null, 2),
        { encoding: 'utf8', mode: 0o600 }
      );
    } catch {
      // Ignore disk write errors in read-only sandboxes; in-memory map remains authoritative
    }
  }

  async createOrReplaceConnection(params: {
    connectionId?: string;
    userId: string;
    provider: ProviderType;
    apiFormat?: ApiFormat;
    label: string;
    defaultModel: string;
    endpointUrl: string;
    rawApiKey: string;
    customHeadersJson?: string;
    status?: ConnectionStatus;
  }): Promise<VirtualKeyConnectionPublic> {
    const connectionId =
      params.connectionId && VALID_ID_RE.test(params.connectionId)
        ? params.connectionId
        : `conn_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;

    const existing = this.recordsById.get(connectionId);
    if (existing && existing.userId !== params.userId) {
      throw new Error(
        'Cross-tenant access denied: cannot overwrite another principal’s connectionId.'
      );
    }

    const record = encryptVirtualConnectionEnvelope({
      ...params,
      connectionId,
    });
    if (existing) {
      record.createdAt = existing.createdAt;
    }

    this.recordsById.set(connectionId, record);
    await this.persistToDisk();
    return toPublicVirtualConnection(record);
  }

  listConnectionsForUser(userId: string): VirtualKeyConnectionPublic[] {
    if (!userId) return [];
    const list: VirtualKeyConnectionPublic[] = [];
    for (const rec of this.recordsById.values()) {
      if (rec.userId === userId && rec.status !== 'revoked') {
        list.push(toPublicVirtualConnection(rec));
      }
    }
    return list.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  getPublicConnectionForUser(
    connectionId: string,
    userId: string
  ): VirtualKeyConnectionPublic | null {
    const rec = this.recordsById.get(connectionId);
    if (!rec || rec.status === 'revoked') return null;
    if (rec.userId !== userId) {
      throw new Error(
        'Cross-tenant access denied: connectionId belongs to a different principal.'
      );
    }
    return toPublicVirtualConnection(rec);
  }

  resolveDecryptedConnection(
    connectionId: string,
    userId: string
  ): DecryptedVirtualKeyMaterial {
    const rec = this.recordsById.get(connectionId);
    if (!rec || rec.status === 'revoked') {
      const err = new Error(
        `Virtual key connection "${connectionId}" was not found or has been revoked.`
      );
      (err as any).statusCode = 404;
      throw err;
    }
    if (rec.userId !== userId) {
      const err = new Error(
        'Cross-tenant access denied: connectionId does not belong to the authenticated user.'
      );
      (err as any).statusCode = 403;
      throw err;
    }
    return decryptVirtualConnectionEnvelope(rec, userId);
  }

  async updateValidationStatus(
    connectionId: string,
    userId: string,
    status: ConnectionStatus
  ): Promise<VirtualKeyConnectionPublic> {
    const rec = this.recordsById.get(connectionId);
    if (!rec || rec.status === 'revoked') {
      const err = new Error(`Virtual key connection "${connectionId}" not found.`);
      (err as any).statusCode = 404;
      throw err;
    }
    if (rec.userId !== userId) {
      const err = new Error(
        'Cross-tenant access denied: connectionId does not belong to the authenticated user.'
      );
      (err as any).statusCode = 403;
      throw err;
    }
    const now = Date.now();
    rec.status = status;
    rec.updatedAt = now;
    if (status === 'connected') {
      rec.lastValidatedAt = now;
    }
    await this.persistToDisk();
    return toPublicVirtualConnection(rec);
  }

  /**
   * Cryptographic erasure: zeroes and overwrites the stored wrapped DEK and payload ciphertext
   * before deleting the record from the active store.
   */
  async revokeAndShredConnection(
    connectionId: string,
    userId: string
  ): Promise<boolean> {
    const rec = this.recordsById.get(connectionId);
    if (!rec) return false;
    if (rec.userId !== userId) {
      const err = new Error(
        'Cross-tenant access denied: cannot delete another principal’s connectionId.'
      );
      (err as any).statusCode = 403;
      throw err;
    }
    rec.status = 'revoked';
    rec.dekWrappedBase64 = '';
    rec.dekWrapIvBase64 = '';
    rec.dekWrapTagBase64 = '';
    rec.payloadCiphertextBase64 = '';
    rec.payloadIvBase64 = '';
    rec.payloadTagBase64 = '';
    this.recordsById.delete(connectionId);
    await this.persistToDisk();
    return true;
  }

  clearAllForTesting(): void {
    this.recordsById.clear();
  }
}

export const serverVirtualKeyVault = new ServerVirtualKeyVaultStore();
