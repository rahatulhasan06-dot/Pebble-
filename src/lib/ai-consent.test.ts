import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AiConsentDeclinedError,
  ensureAiConsent,
  isLocalhostEndpoint,
  registerAiConsentAuditInterceptor,
} from './ai-consent';

describe('AI consent gate', () => {
  it('sets AI_CONSENT_DECLINED code on AiConsentDeclinedError', () => {
    const err = new AiConsentDeclinedError('openai');
    assert.equal(err.code, 'AI_CONSENT_DECLINED');
    assert.equal(err.isConsentDeclined, true);
    assert.equal(err.provider, 'openai');
    assert.equal(err.name, 'AiConsentDeclinedError');
  });

  it('blocks external provider calls when consent is declined via interceptor', async () => {
    let requestedFor: string | null = null;
    registerAiConsentAuditInterceptor(async (provider) => {
      requestedFor = provider;
      return false;
    });

    try {
      await assert.rejects(
        () => ensureAiConsent('openai', 'https://api.openai.com/v1/chat/completions'),
        (err: unknown) => {
          assert.ok(err instanceof AiConsentDeclinedError);
          assert.equal(err.code, 'AI_CONSENT_DECLINED');
          return true;
        }
      );
      assert.equal(requestedFor, 'openai');
    } finally {
      registerAiConsentAuditInterceptor(null);
    }
  });

  it('skips external consent prompt for localhost endpoints only', async () => {
    assert.equal(isLocalhostEndpoint('http://localhost:11434/api/chat'), true);
    assert.equal(isLocalhostEndpoint('http://127.0.0.1:1234/v1/chat/completions'), true);
    assert.equal(isLocalhostEndpoint('https://api.openai.com/v1/chat/completions'), false);

    let interceptorCalled = false;
    registerAiConsentAuditInterceptor(async () => {
      interceptorCalled = true;
      return false;
    });

    try {
      const allowed = await ensureAiConsent('custom', 'http://localhost:11434/v1/chat/completions');
      assert.equal(allowed, true);
      assert.equal(interceptorCalled, false);
    } finally {
      registerAiConsentAuditInterceptor(null);
    }
  });
});
