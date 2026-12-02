import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ServerVirtualKeyVaultStore,
  buildMaskedKeyHint,
} from './virtual-key-vault';
import { executeByokChatCompletion } from '../api-adapters';
import { registerAiConsentAuditInterceptor } from '../ai-consent';

function createTempVaultStore(): {
  vault: ServerVirtualKeyVaultStore;
  cleanup: () => void;
  filePath: string;
} {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pebble-vault-test-'));
  const filePath = path.join(tmpDir, 'vault.json');
  const vault = new ServerVirtualKeyVaultStore(filePath);
  return {
    vault,
    filePath,
    cleanup: () => {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup errors
      }
    },
  };
}

describe('Topology 3 — Server-Side Envelope-Encrypted Virtual Key Vault', () => {
  it('SEC-01: Write-only contract — createOrReplaceConnection and listConnectionsForUser never expose rawApiKey or ciphertexts', async () => {
    const { vault, cleanup } = createTempVaultStore();
    try {
      const rawSecret = 'AIzaSyTestSecretKeyForTopology3Vault987654';
      const pub = await vault.createOrReplaceConnection({
        userId: 'user_alice_01',
        provider: 'gemini',
        label: 'Alice Gemini 2.5 Flash',
        rawApiKey: rawSecret,
        defaultModel: 'gemini-2.5-flash',
        endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
      });

      assert.ok(pub.connectionId.startsWith('conn_'));
      assert.equal(pub.userId, 'user_alice_01');
      assert.equal(pub.provider, 'gemini');
      assert.equal(pub.maskedHint, buildMaskedKeyHint(rawSecret));

      const serializedPub = JSON.stringify(pub);
      assert.equal(
        serializedPub.includes(rawSecret),
        false,
        'Public connection record must never contain raw API key'
      );
      assert.equal(
        serializedPub.includes('payloadCiphertextBase64'),
        false,
        'Public connection record must never contain payloadCiphertextBase64'
      );
      assert.equal(
        serializedPub.includes('dekWrappedBase64'),
        false,
        'Public connection record must never contain dekWrappedBase64'
      );

      const listed = vault.listConnectionsForUser('user_alice_01');
      assert.equal(listed.length, 1);
      assert.equal(JSON.stringify(listed).includes(rawSecret), false);
    } finally {
      cleanup();
    }
  });

  it('SEC-03: Envelope encryption unwraps DEK with Master KEK and decrypts secret payload only for owner', async () => {
    const { vault, filePath, cleanup } = createTempVaultStore();
    try {
      const rawSecret = 'sk-proj-envelope-encryption-test-key-1234567890';
      const pub = await vault.createOrReplaceConnection({
        userId: 'user_alice_01',
        provider: 'openai',
        label: 'Alice OpenAI',
        rawApiKey: rawSecret,
        defaultModel: 'gpt-4o',
        endpointUrl: 'https://api.openai.com/v1/chat/completions',
        customHeadersJson: '{"OpenAI-Organization":"org-test"}',
      });

      // Verify on-disk file contains only envelope ciphertext and never plaintext secret
      const diskRaw = fs.readFileSync(filePath, 'utf8');
      assert.equal(
        diskRaw.includes(rawSecret),
        false,
        'On-disk vault store must never contain plaintext API key'
      );
      assert.equal(
        diskRaw.includes('org-test'),
        false,
        'On-disk vault store must never contain plaintext customHeadersJson'
      );

      // Resolve and verify decrypted material
      const resolved = vault.resolveDecryptedConnection(
        pub.connectionId,
        'user_alice_01'
      );

      assert.equal(resolved.rawApiKey, rawSecret);
      assert.equal(
        resolved.customHeadersJson,
        '{"OpenAI-Organization":"org-test"}'
      );
      assert.equal(resolved.connectionId, pub.connectionId);
    } finally {
      cleanup();
    }
  });

  it('SEC-02: Strict tenant isolation — User B cannot unwrap or delete User A connectionId', async () => {
    const { vault, cleanup } = createTempVaultStore();
    try {
      const pub = await vault.createOrReplaceConnection({
        userId: 'user_alice_01',
        provider: 'anthropic',
        label: 'Alice Claude',
        rawApiKey: 'sk-ant-api03-secret-alice-key-999999',
        defaultModel: 'claude-3-7-sonnet-20250219',
        endpointUrl: 'https://api.anthropic.com/v1/messages',
      });

      // User B listing connections sees 0 records
      assert.equal(vault.listConnectionsForUser('user_bob_02').length, 0);

      // User B attempting to unwrap User A's connectionId must fail with 403
      assert.throws(
        () => {
          vault.resolveDecryptedConnection(pub.connectionId, 'user_bob_02');
        },
        (err: any) => {
          assert.equal(err.statusCode, 403);
          assert.match(err.message, /Cross-tenant access denied/i);
          return true;
        }
      );

      // User B attempting to delete User A's connectionId must fail with 403
      await assert.rejects(
        async () => {
          await vault.revokeAndShredConnection(pub.connectionId, 'user_bob_02');
        },
        (err: any) => {
          assert.equal(err.statusCode, 403);
          assert.match(err.message, /Cross-tenant access denied/i);
          return true;
        }
      );

      // User A can still unwrap their connection
      const aliceCheck = vault.resolveDecryptedConnection(
        pub.connectionId,
        'user_alice_01'
      );
      assert.equal(aliceCheck.rawApiKey.startsWith('sk-ant-'), true);
    } finally {
      cleanup();
    }
  });

  it('AAD Tamper Detection: modifying record metadata on disk invalidates AES-256-GCM authentication tag', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pebble-aad-test-'));
    const filePath = path.join(tmpDir, 'vault.json');

    try {
      const vault1 = new ServerVirtualKeyVaultStore(filePath);

      const pub = await vault1.createOrReplaceConnection({
        userId: 'user_alice_01',
        provider: 'gemini',
        label: 'Alice Gemini',
        rawApiKey: 'AIzaSyOriginalUntamperedKey000111222',
        defaultModel: 'gemini-2.5-flash',
        endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
      });

      // Tamper with the stored userId in the JSON file to simulate a DB record swap attack
      const rawJson = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      rawJson[0].userId = 'user_mallory_attacker';
      fs.writeFileSync(filePath, JSON.stringify(rawJson, null, 2), 'utf8');

      // Reload store from tampered disk file and attempt to unwrap as user_mallory_attacker
      const vault2 = new ServerVirtualKeyVaultStore(filePath);
      await vault2.loadFromDiskIfPresent();

      assert.throws(
        () => {
          vault2.resolveDecryptedConnection(
            pub.connectionId,
            'user_mallory_attacker'
          );
        },
        /Unsupported state or unable to authenticate data/i
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Cryptographic Erasure: revokeAndShredConnection shreds ciphertexts and removes record permanently', async () => {
    const { vault, cleanup } = createTempVaultStore();
    try {
      const pub = await vault.createOrReplaceConnection({
        userId: 'user_alice_01',
        provider: 'openrouter',
        label: 'Alice OpenRouter',
        rawApiKey: 'sk-or-v1-shred-test-key-123456789',
        defaultModel: 'openai/gpt-4o',
        endpointUrl: 'https://openrouter.ai/api/v1/chat/completions',
      });

      const deleted = await vault.revokeAndShredConnection(
        pub.connectionId,
        'user_alice_01'
      );
      assert.equal(deleted, true);

      assert.equal(vault.listConnectionsForUser('user_alice_01').length, 0);

      assert.throws(
        () => {
          vault.resolveDecryptedConnection(pub.connectionId, 'user_alice_01');
        },
        (err: any) => {
          assert.equal(err.statusCode, 404);
          return true;
        }
      );
    } finally {
      cleanup();
    }
  });

  it('End-to-End Topology 3 Transport: executeByokChatCompletion forwards connectionId + userId to /api/ai-relay with zero rawApiKey in browser payload', async () => {
    registerAiConsentAuditInterceptor(async () => true);
    const capturedCalls: Array<{
      url: string;
      headers: Record<string, string>;
      body: any;
    }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const bodyObj = init?.body ? JSON.parse(String(init.body)) : null;
      const hdrs = (init?.headers || {}) as Record<string, string>;
      capturedCalls.push({ url, headers: hdrs, body: bodyObj });

      return new Response(
        JSON.stringify({
          ok: true,
          status: 200,
          data: {
            candidates: [
              {
                content: {
                  parts: [{ text: 'Topology 3 Virtual Key reply from Gemini!' }],
                },
              },
            ],
            usageMetadata: { totalTokenCount: 19 },
          },
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    };

    const result = await executeByokChatCompletion({
      provider: 'gemini',
      modelId: 'gemini-2.5-flash',
      endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
      rawApiKey: '', // Browser holds ZERO raw API key in Topology 3!
      connectionId: 'conn_virtual_test_999',
      userId: 'user_alice_01',
      messages: [
        {
          id: 'm1',
          role: 'user',
          content: 'Hello via Virtual Key',
          timestamp: Date.now(),
          modelCustomName: 'Gemini Virtual Key',
        },
      ],
      creativity: 0.2,
      replyLength: 128,
      customFetchImpl: mockFetch,
    });

    assert.equal(result.content, 'Topology 3 Virtual Key reply from Gemini!');
    assert.equal(capturedCalls.length, 1);
    assert.equal(capturedCalls[0].url, '/api/ai-relay');
    assert.equal(capturedCalls[0].body.connectionId, 'conn_virtual_test_999');
    assert.equal(capturedCalls[0].body.userId, 'user_alice_01');
    assert.equal(
      capturedCalls[0].headers['x-pebble-user-id'],
      'user_alice_01'
    );
    // Verify browser did NOT send any x-goog-api-key or Authorization header in the relay payload
    assert.equal(
      capturedCalls[0].body.headers['x-goog-api-key'],
      undefined,
      'Browser must not send x-goog-api-key when using Topology 3 connectionId'
    );
  });
});
