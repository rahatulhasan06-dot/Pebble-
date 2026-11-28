import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProviderRequest,
  executeByokChatCompletion,
} from './api-adapters';
import { registerAiConsentAuditInterceptor } from './ai-consent';

describe('api-adapters server-side Gemini routing and HTML guard', () => {
  it('strips leading models/ prefix when building Gemini request URLs', () => {
    const built = buildProviderRequest({
      provider: 'gemini',
      modelId: 'models/gemini-2.5-flash',
      endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
      rawApiKey: 'AIzaTestKey1234567890',
      messages: [
        {
          id: 'm1',
          role: 'user',
          content: 'Hello',
          timestamp: 1,
          modelCustomName: 'Gemini',
        },
      ],
      creativity: 0.7,
      replyLength: 256,
      stream: true,
    });

    assert.equal(
      built.targetUrl,
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse'
    );
    assert.equal(built.headers['x-goog-api-key'], 'AIzaTestKey1234567890');
  });

  it('routes Gemini completions strictly through server-side /api/workspace-gateway', async () => {
    registerAiConsentAuditInterceptor(async () => true);
    const calledUrls: string[] = [];
    let sentHeaders: Record<string, string> | undefined;
    let sentBody: Record<string, unknown> | undefined;

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calledUrls.push(String(input));
      sentHeaders = (init?.headers || {}) as Record<string, string>;
      sentBody = init?.body ? JSON.parse(String(init.body)) : undefined;
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'OK' }] } }],
          usageMetadata: { totalTokenCount: 5 },
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }) as typeof fetch;

    try {
      const result = await executeByokChatCompletion({
        provider: 'gemini',
        modelId: 'models/gemini-2.5-flash',
        endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
        rawApiKey: 'AIzaTestServerGeminiKey9999',
        messages: [
          {
            id: 'm1',
            role: 'user',
            content: 'Reply with: OK',
            timestamp: 1,
            modelCustomName: 'Gemini',
          },
        ],
        creativity: 0.5,
        replyLength: 32,
        scopeOverride: 'unit-test-server-gemini',
        customFetchImpl: mockFetch,
      });

      assert.equal(calledUrls.length, 1);
      assert.equal(calledUrls[0], '/api/workspace-gateway');
      assert.equal(sentHeaders?.['x-byok-provider'], 'gemini');
      assert.equal(sentHeaders?.['x-byok-api-key'], 'AIzaTestServerGeminiKey9999');
      assert.equal(sentBody?.modelId, 'gemini-2.5-flash');
      assert.equal(result.content, 'OK');
      assert.equal(result.httpStatus, 200);
    } finally {
      registerAiConsentAuditInterceptor(null);
    }
  });

  it('throws a clear error instead of raw Unexpected token when an HTML page is returned', async () => {
    registerAiConsentAuditInterceptor(async () => true);

    const mockFetch = (async () => {
      return new Response('<!doctype html><html><body>SPA</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }) as typeof fetch;

    try {
      await assert.rejects(
        async () => {
          await executeByokChatCompletion({
            provider: 'gemini',
            modelId: 'gemini-2.5-flash',
            endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
            rawApiKey: 'AIzaTestHtmlFallbackKey9999',
            messages: [
              {
                id: 'm1',
                role: 'user',
                content: 'Reply with: OK',
                timestamp: 1,
                modelCustomName: 'Gemini',
              },
            ],
            creativity: 0.5,
            replyLength: 32,
            scopeOverride: 'unit-test-html-fallback',
            customFetchImpl: mockFetch,
          });
        },
        (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.doesNotMatch(err.message, /Unexpected token/i);
          assert.match(err.message, /HTML/i);
          return true;
        }
      );
    } finally {
      registerAiConsentAuditInterceptor(null);
    }
  });
});
