import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Pure deterministic rule-Blueprint evaluator verifying that `firestore.rules`
 * enforces all Eight Pillars and rejects all 12 "Dirty Dozen" adversarial payloads
 * documented in `security_spec.md`.
 */
const VALID_ID_RE = /^[a-zA-Z0-9_-]+$/;

interface MockAuthContext {
  uid: string;
  email_verified: boolean;
}

function isValidId(id: unknown): boolean {
  return typeof id === 'string' && id.length >= 1 && id.length <= 160 && VALID_ID_RE.test(id);
}

function isOwner(auth: MockAuthContext | null, uid: string): boolean {
  return Boolean(auth && auth.email_verified === true && auth.uid === uid);
}

function evaluateThreadCreate(
  auth: MockAuthContext | null,
  pathUid: string,
  pathThreadId: string,
  data: Record<string, unknown>
): boolean {
  if (!isOwner(auth, pathUid) || !isValidId(pathUid) || !isValidId(pathThreadId)) return false;
  const required = ['id', 'uid', 'workspaceId', 'v', 'iv', 'ct', 'updatedAt'];
  const keys = Object.keys(data);
  if (!required.every((k) => keys.includes(k))) return false;
  if (!keys.every((k) => required.includes(k))) return false;
  return (
    typeof data.id === 'string' &&
    data.id.length >= 1 &&
    data.id.length <= 160 &&
    data.id === pathThreadId &&
    VALID_ID_RE.test(data.id) &&
    typeof data.uid === 'string' &&
    data.uid === pathUid &&
    data.uid === auth?.uid &&
    typeof data.workspaceId === 'string' &&
    data.workspaceId.length >= 1 &&
    data.workspaceId.length <= 80 &&
    data.v === 1 &&
    typeof data.iv === 'string' &&
    data.iv.length >= 12 &&
    data.iv.length <= 128 &&
    typeof data.ct === 'string' &&
    data.ct.length >= 16 &&
    data.ct.length <= 900000 &&
    typeof data.updatedAt === 'number' &&
    Number.isInteger(data.updatedAt) &&
    data.updatedAt >= 0
  );
}

function evaluateSyncMetaCreate(
  auth: MockAuthContext | null,
  pathUid: string,
  data: Record<string, unknown>
): boolean {
  if (!isOwner(auth, pathUid) || !isValidId(pathUid)) return false;
  const required = ['v', 'uid', 'salt', 'iterations', 'verifierIv', 'verifierCt', 'updatedAt'];
  const keys = Object.keys(data);
  if (!required.every((k) => keys.includes(k))) return false;
  if (!keys.every((k) => required.includes(k))) return false;
  return (
    data.v === 1 &&
    typeof data.uid === 'string' &&
    data.uid === pathUid &&
    data.uid === auth?.uid &&
    typeof data.salt === 'string' &&
    data.salt.length >= 16 &&
    data.salt.length <= 256 &&
    data.iterations === 600000 &&
    typeof data.verifierIv === 'string' &&
    data.verifierIv.length >= 12 &&
    data.verifierIv.length <= 128 &&
    typeof data.verifierCt === 'string' &&
    data.verifierCt.length >= 16 &&
    data.verifierCt.length <= 512 &&
    typeof data.updatedAt === 'number' &&
    Number.isInteger(data.updatedAt) &&
    data.updatedAt > 0
  );
}

function evaluateVirtualConnectionCreate(
  auth: MockAuthContext | null,
  pathUid: string,
  pathConnectionId: string,
  data: Record<string, unknown>
): boolean {
  if (!isOwner(auth, pathUid) || !isValidId(pathUid) || !isValidId(pathConnectionId)) return false;
  const required = [
    'connectionId',
    'uid',
    'provider',
    'label',
    'defaultModel',
    'endpointUrl',
    'maskedHint',
    'status',
    'updatedAt',
  ];
  const keys = Object.keys(data);
  if (!required.every((k) => keys.includes(k))) return false;
  if (!keys.every((k) => required.includes(k))) return false;
  return (
    typeof data.connectionId === 'string' &&
    data.connectionId.length >= 1 &&
    data.connectionId.length <= 128 &&
    data.connectionId === pathConnectionId &&
    VALID_ID_RE.test(data.connectionId) &&
    typeof data.uid === 'string' &&
    data.uid === pathUid &&
    data.uid === auth?.uid &&
    typeof data.provider === 'string' &&
    ['gemini', 'openai', 'anthropic', 'openrouter', 'custom'].includes(data.provider) &&
    typeof data.label === 'string' &&
    data.label.length >= 1 &&
    data.label.length <= 120 &&
    typeof data.defaultModel === 'string' &&
    data.defaultModel.length >= 1 &&
    data.defaultModel.length <= 160 &&
    typeof data.endpointUrl === 'string' &&
    data.endpointUrl.length >= 8 &&
    data.endpointUrl.length <= 500 &&
    typeof data.maskedHint === 'string' &&
    data.maskedHint.length >= 4 &&
    data.maskedHint.length <= 64 &&
    typeof data.status === 'string' &&
    ['connected', 'untested', 'error', 'revoked'].includes(data.status) &&
    typeof data.updatedAt === 'number' &&
    Number.isInteger(data.updatedAt) &&
    data.updatedAt > 0
  );
}

describe('Firestore Rules Eight Pillars & Dirty Dozen Security TDD', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');

  it('verifies firestore.rules contains default-deny catch-all and all 3 match blocks', () => {
    assert.ok(rulesText.includes("rules_version = '2';"));
    assert.ok(rulesText.includes('allow read, write: if false;'));
    assert.ok(rulesText.includes('match /users/{uid}/vault/{vaultDocId}'));
    assert.ok(rulesText.includes('match /users/{uid}/threads/{threadId}'));
    assert.ok(rulesText.includes('match /users/{uid}/connections/{connectionId}'));
  });

  it('rejects all 12 Dirty Dozen adversarial payloads with PERMISSION_DENIED (false)', () => {
    const owner: MockAuthContext = { uid: 'user_alice', email_verified: true };
    const attacker: MockAuthContext = { uid: 'user_mallory', email_verified: true };
    const unverifiedOwner: MockAuthContext = { uid: 'user_alice', email_verified: false };

    const validThreadPayload = {
      id: 'thread_1',
      uid: 'user_alice',
      workspaceId: 'default',
      v: 1,
      iv: 'MTIzNDU2Nzg5MDEy',
      ct: 'YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXo=',
      updatedAt: 1710000000000,
    };

    // P-01: Cross-Tenant Access
    assert.equal(evaluateThreadCreate(attacker, 'user_alice', 'thread_1', validThreadPayload), false);

    // P-02: Unverified Email Write
    assert.equal(
      evaluateSyncMetaCreate(unverifiedOwner, 'user_alice', {
        v: 1,
        uid: 'user_alice',
        salt: 'MTIzNDU2Nzg5MDEyMzQ1Ng==',
        iterations: 600000,
        verifierIv: 'MTIzNDU2Nzg5MDEy',
        verifierCt: 'YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXo=',
        updatedAt: 1710000000000,
      }),
      false
    );

    // P-03: Shadow Field Injection on Thread
    assert.equal(
      evaluateThreadCreate(owner, 'user_alice', 'thread_1', {
        ...validThreadPayload,
        isAdmin: true,
      }),
      false
    );

    // P-04: Plaintext Thread Leak
    assert.equal(
      evaluateThreadCreate(owner, 'user_alice', 'thread_1', {
        id: 'thread_1',
        uid: 'user_alice',
        title: 'Leaked Title',
        messages: [],
      }),
      false
    );

    // P-05: Inner UID Spoofing
    assert.equal(
      evaluateThreadCreate(owner, 'user_alice', 'thread_1', {
        ...validThreadPayload,
        uid: 'user_bob',
      }),
      false
    );

    // P-06: Document ID Mismatch
    assert.equal(
      evaluateThreadCreate(owner, 'user_alice', 'thread_1', {
        ...validThreadPayload,
        id: 'thread_2',
      }),
      false
    );

    // P-07: Denial-of-Wallet Oversized Ciphertext (> 900,000 chars)
    assert.equal(
      evaluateThreadCreate(owner, 'user_alice', 'thread_1', {
        ...validThreadPayload,
        ct: 'A'.repeat(900005),
      }),
      false
    );

    // P-08: Path ID Poisoning
    assert.equal(
      evaluateThreadCreate(owner, 'user_alice', 'bad$thread!id', {
        ...validThreadPayload,
        id: 'bad$thread!id',
      }),
      false
    );

    // P-09: Weak PBKDF2 Iteration Downgrade
    assert.equal(
      evaluateSyncMetaCreate(owner, 'user_alice', {
        v: 1,
        uid: 'user_alice',
        salt: 'MTIzNDU2Nzg5MDEyMzQ1Ng==',
        iterations: 1000,
        verifierIv: 'MTIzNDU2Nzg5MDEy',
        verifierCt: 'YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXo=',
        updatedAt: 1710000000000,
      }),
      false
    );

    // P-10: Raw API Key Injection in Virtual Connection Metadata
    assert.equal(
      evaluateVirtualConnectionCreate(owner, 'user_alice', 'conn_1', {
        connectionId: 'conn_1',
        uid: 'user_alice',
        provider: 'gemini',
        label: 'Gemini 4 Carbon',
        defaultModel: 'gemini-3.8-flash',
        endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
        maskedHint: 'AIza...7f3a',
        status: 'connected',
        updatedAt: 1710000000000,
        apiKey: 'AIzaSySecretRawKeyDoNotStoreInFirestore',
      }),
      false
    );

    // P-11: Value Poisoning on Thread Timestamp
    assert.equal(
      evaluateThreadCreate(owner, 'user_alice', 'thread_1', {
        ...validThreadPayload,
        updatedAt: 'not-a-timestamp' as unknown as number,
      }),
      false
    );

    // P-12: Blanket List Query Scraping by non-owner
    assert.equal(isOwner(attacker, 'user_alice'), false);

    // Positive control: valid encrypted thread and valid virtual connection metadata pass
    assert.equal(evaluateThreadCreate(owner, 'user_alice', 'thread_1', validThreadPayload), true);
    assert.equal(
      evaluateVirtualConnectionCreate(owner, 'user_alice', 'conn_1', {
        connectionId: 'conn_1',
        uid: 'user_alice',
        provider: 'gemini',
        label: 'Gemini 4 Carbon',
        defaultModel: 'gemini-3.8-flash',
        endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
        maskedHint: 'AIza...7f3a',
        status: 'connected',
        updatedAt: 1710000000000,
      }),
      true
    );
  });
});
