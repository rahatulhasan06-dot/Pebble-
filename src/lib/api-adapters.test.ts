import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProviderRequest,
  executeByokChatCompletion,
  fetchProviderModelsList,
  extractModelsListFromPayload,
  testModelConnection,
  getRecentTransportDiagnostics,
} from './api-adapters';
import { sanitizeErrorMessage } from './phase3-error-interceptor';
import { registerAiConsentAuditInterceptor } from './ai-consent';

function makeSseResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
  });
}

describe('api-adapters universal BYOK request building, streaming, discovery, and diagnostics', () => {
  it('builds protocol-correct requests for Gemini, OpenAI, Anthropic, and custom-header auth while protecting reserved fields', () => {
    const geminiBuilt = buildProviderRequest({
      provider: 'gemini',
      modelId: 'models/gemini-2.5-flash',
      endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
      rawApiKey: 'AIzaTestKey1234567890',
      messages: [
        { id: 'm1', role: 'user', content: 'Hello', timestamp: 1, modelCustomName: 'Gemini' },
      ],
      creativity: 0.7,
      replyLength: 256,
      stream: true,
    });
    assert.equal(
      geminiBuilt.targetUrl,
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse'
    );
    assert.equal(geminiBuilt.headers['x-goog-api-key'], 'AIzaTestKey1234567890');

    // Custom-header-only auth (empty rawApiKey) does not emit empty default auth header
    const customAuthBuilt = buildProviderRequest({
      provider: 'custom',
      apiFormat: 'openai',
      modelId: 'my-model',
      endpointUrl: 'https://gateway.example.com/v1',
      rawApiKey: '',
      customHeadersJson: JSON.stringify({ 'api-key': 'azure-custom-secret', 'X-Tenant': 'acme' }),
      optionalParamsJson: JSON.stringify({
        model: 'HIJACKED_MODEL',
        messages: ['HIJACKED'],
        stream: false,
        top_k: 40,
      }),
      messages: [
        { id: 'm1', role: 'user', content: 'Hi', timestamp: 1, modelCustomName: 'Gateway' },
      ],
      creativity: 0.7,
      replyLength: 256,
      stream: true,
    });
    assert.equal('Authorization' in customAuthBuilt.headers, false);
    assert.equal(customAuthBuilt.headers['api-key'], 'azure-custom-secret');
    assert.equal(customAuthBuilt.headers['X-Tenant'], 'acme');
    // Reserved fields protected, safe custom param merged
    assert.equal(customAuthBuilt.payload.model, 'my-model');
    assert.equal(customAuthBuilt.payload.stream, true);
    assert.equal(customAuthBuilt.payload.top_k, 40);
    assert.equal('stream_options' in customAuthBuilt.payload, false);

    // Anthropic manual format uses x-api-key + anthropic-version + max_tokens
    const anthropicBuilt = buildProviderRequest({
      provider: 'anthropic',
      apiFormat: 'anthropic',
      modelId: 'claude-3-7-sonnet-20250219',
      endpointUrl: 'https://api.anthropic.com/v1',
      rawApiKey: 'sk-ant-test-1234',
      messages: [
        { id: 'm1', role: 'user', content: 'Hello Claude', timestamp: 1, modelCustomName: 'Claude' },
      ],
      creativity: 0.5,
      replyLength: 512,
      stream: true,
    });
    assert.equal(anthropicBuilt.targetUrl, 'https://api.anthropic.com/v1/messages');
    assert.equal(anthropicBuilt.headers['x-api-key'], 'sk-ant-test-1234');
    assert.equal(anthropicBuilt.headers['anthropic-version'], '2023-06-01');
    assert.equal(anthropicBuilt.payload.max_tokens, 512);
    assert.equal(anthropicBuilt.payload.stream, true);

    // OpenAI reasoning model omits temperature & uses max_completion_tokens
    const o3Built = buildProviderRequest({
      provider: 'openai',
      apiFormat: 'openai',
      modelId: 'o3-mini',
      endpointUrl: 'https://api.openai.com/v1',
      rawApiKey: 'sk-openai-key',
      messages: [
        { id: 'm1', role: 'user', content: 'Hi', timestamp: 1, modelCustomName: 'o3' },
      ],
      creativity: 0.7,
      replyLength: 256,
      stream: true,
    });
    assert.equal(o3Built.payload.max_completion_tokens, 256);
    assert.equal('temperature' in o3Built.payload, false);
    assert.deepEqual(o3Built.payload.stream_options, { include_usage: true });
  });

  it('routes Gemini and custom HTTPS providers through /api/ai-relay', async () => {
    registerAiConsentAuditInterceptor(async () => true);
    const calledUrls: string[] = [];
    let sentBody: Record<string, any> | undefined;

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calledUrls.push(String(input));
      sentBody = init?.body ? JSON.parse(String(init.body)) : undefined;
      return new Response(
        JSON.stringify({
          ok: true,
          status: 200,
          data: {
            candidates: [{ content: { parts: [{ text: 'OK' }] } }],
            usageMetadata: { totalTokenCount: 5 },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const result = await executeByokChatCompletion({
        provider: 'gemini',
        modelId: 'models/gemini-2.5-flash',
        endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
        rawApiKey: 'AIzaTestServerGeminiKey9999',
        messages: [
          { id: 'm1', role: 'user', content: 'Reply with: OK', timestamp: 1, modelCustomName: 'Gemini' },
        ],
        creativity: 0.5,
        replyLength: 32,
        scopeOverride: 'unit-test-server-gemini',
        customFetchImpl: mockFetch,
      });

      assert.equal(calledUrls[0], '/api/ai-relay');
      assert.equal(
        sentBody?.targetUrl,
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse'
      );
      assert.equal(sentBody?.headers?.['x-goog-api-key'], 'AIzaTestServerGeminiKey9999');
      assert.equal(result.content, 'OK');
    } finally {
      registerAiConsentAuditInterceptor(null);
    }
  });

  it('calls localhost and LAN servers browser-direct without /api/ai-relay or mandatory API key', async () => {
    registerAiConsentAuditInterceptor(async () => true);
    const calledUrls: string[] = [];
    let sentHeaders: Record<string, string> | undefined;

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calledUrls.push(String(input));
      sentHeaders = (init?.headers || {}) as Record<string, string>;
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Local LAN OK' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const result = await executeByokChatCompletion({
        provider: 'custom',
        modelId: 'llama3.2:latest',
        endpointUrl: 'http://192.168.1.50:11434/v1',
        rawApiKey: '',
        messages: [
          { id: 'm1', role: 'user', content: 'Hi LAN', timestamp: 1, modelCustomName: 'Ollama' },
        ],
        creativity: 0.5,
        replyLength: 64,
        scopeOverride: 'unit-test-lan-direct',
        customFetchImpl: mockFetch,
      });

      assert.equal(calledUrls[0], 'http://192.168.1.50:11434/v1/chat/completions');
      assert.equal('Authorization' in (sentHeaders || {}), false);
      assert.equal(result.content, 'Local LAN OK');
    } finally {
      registerAiConsentAuditInterceptor(null);
    }
  });

  it('streams OpenAI, Gemini, and Anthropic SSE with split frames and surfaces inline SSE errors', async () => {
    registerAiConsentAuditInterceptor(async () => true);
    try {
      // 1. OpenAI split across chunk boundary with \r\n
      const openAiRes = await executeByokChatCompletion({
        provider: 'openai',
        apiFormat: 'openai',
        modelId: 'gpt-4o-mini',
        endpointUrl: 'https://api.openai.com/v1',
        rawApiKey: 'sk-test-openai',
        messages: [{ id: '1', role: 'user', content: 'Hi', timestamp: 1, modelCustomName: 'OAI' }],
        creativity: 0.5,
        replyLength: 64,
        scopeOverride: 'unit-sse-openai',
        customFetchImpl: (async () =>
          makeSseResponse([
            'data: {"choices":[{"delta":{"con',
            'tent":"Split "}}]}\r\n\r\n',
            'data: {"choices":[{"delta":{"content":"Stream"}}],"usage":{"total_tokens":7}}\r\n\r\n',
            'data: [DONE]\r\n\r\n',
          ])) as typeof fetch,
      });
      assert.equal(openAiRes.content, 'Split Stream');
      assert.equal(openAiRes.tokenCount, 7);

      // 2. Gemini SSE stream
      const geminiRes = await executeByokChatCompletion({
        provider: 'gemini',
        apiFormat: 'gemini',
        modelId: 'gemini-2.5-flash',
        endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
        rawApiKey: 'AIzaTestStream',
        messages: [{ id: '1', role: 'user', content: 'Hi', timestamp: 1, modelCustomName: 'Gem' }],
        creativity: 0.5,
        replyLength: 64,
        scopeOverride: 'unit-sse-gemini',
        customFetchImpl: (async () =>
          makeSseResponse([
            'data: {"candidates":[{"content":{"parts":[{"text":"Gem "}]}}]}\n\n',
            'data: {"candidates":[{"content":{"parts":[{"text":"Stream"}]}}],"usageMetadata":{"totalTokenCount":11}}\n\n',
          ])) as typeof fetch,
      });
      assert.equal(geminiRes.content, 'Gem Stream');
      assert.equal(geminiRes.tokenCount, 11);

      // 3. Anthropic SSE stream
      const anthropicRes = await executeByokChatCompletion({
        provider: 'anthropic',
        apiFormat: 'anthropic',
        modelId: 'claude-3-7-sonnet-20250219',
        endpointUrl: 'https://api.anthropic.com/v1',
        rawApiKey: 'sk-ant-test',
        messages: [{ id: '1', role: 'user', content: 'Hi', timestamp: 1, modelCustomName: 'Cla' }],
        creativity: 0.5,
        replyLength: 64,
        scopeOverride: 'unit-sse-anthropic',
        customFetchImpl: (async () =>
          makeSseResponse([
            'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":4}}}\n\n',
            'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Claude "}}\n\n',
            'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"OK"}}\n\n',
            'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":3}}\n\n',
          ])) as typeof fetch,
      });
      assert.equal(anthropicRes.content, 'Claude OK');
      assert.equal(anthropicRes.tokenCount, 7);

      // 4. Inline SSE error event fails cleanly instead of pretending success
      await assert.rejects(
        async () => {
          await executeByokChatCompletion({
            provider: 'anthropic',
            apiFormat: 'anthropic',
            modelId: 'claude-3-7-sonnet-20250219',
            endpointUrl: 'https://api.anthropic.com/v1',
            rawApiKey: 'sk-ant-secret-999999',
            messages: [{ id: '1', role: 'user', content: 'Hi', timestamp: 1, modelCustomName: 'Cla' }],
            creativity: 0.5,
            replyLength: 64,
            scopeOverride: 'unit-sse-inline-err',
            customFetchImpl: (async () =>
              makeSseResponse([
                'event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Upstream overloaded sk-ant-secret-999999"}}\n\n',
              ])) as typeof fetch,
          });
        },
        (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.match(err.message, /overloaded/i);
          assert.doesNotMatch(err.message, /sk-ant-secret-999999/);
          return true;
        }
      );

      // 5. Empty response is rejected explicitly instead of returning a fake placeholder
      await assert.rejects(
        async () => {
          await executeByokChatCompletion({
            provider: 'openai',
            apiFormat: 'openai',
            modelId: 'gpt-4o-mini',
            endpointUrl: 'https://api.openai.com/v1',
            rawApiKey: 'sk-empty-test',
            messages: [{ id: '1', role: 'user', content: 'Hi', timestamp: 1, modelCustomName: 'OAI' }],
            creativity: 0.5,
            replyLength: 64,
            scopeOverride: 'unit-empty-sse',
            customFetchImpl: (async () =>
              makeSseResponse(['data: {"choices":[{"delta":{}}]}\n\n', 'data: [DONE]\n\n'])) as typeof fetch,
          });
        },
        /empty/i
      );
    } finally {
      registerAiConsentAuditInterceptor(null);
    }
  });

  it('extracts models across OpenAI, Gemini, Ollama, and custom envelopes and distinguishes 404 unsupported vs 401 auth failure', async () => {
    assert.deepEqual(
      extractModelsListFromPayload('openai', {
        data: [{ id: 'models/custom-v1' }, { id: 'gpt-4o' }, { id: 'gpt-4o' }],
      }),
      ['models/custom-v1', 'gpt-4o']
    );
    assert.deepEqual(
      extractModelsListFromPayload('gemini', {
        models: [
          { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] },
        ],
      }),
      ['gemini-2.5-flash']
    );
    assert.deepEqual(
      extractModelsListFromPayload('openai', {
        models: [{ name: 'llama3.2:latest' }, { model: 'qwen2.5:7b' }],
      }),
      ['llama3.2:latest', 'qwen2.5:7b']
    );

    registerAiConsentAuditInterceptor(async () => true);
    try {
      const notFoundRes = await fetchProviderModelsList({
        provider: 'custom',
        endpointUrl: 'https://api.perplexity.ai',
        rawApiKey: 'pplx-test-1234',
        customFetchImpl: (async () =>
          new Response(
            JSON.stringify({ ok: false, status: 404, error: 'Not Found' }),
            { status: 404, headers: { 'Content-Type': 'application/json' } }
          )) as typeof fetch,
      });
      assert.equal(notFoundRes.ok, false);
      assert.equal(notFoundRes.statusKind, 'unsupported_endpoint');

      const authErrRes = await fetchProviderModelsList({
        provider: 'openai',
        endpointUrl: 'https://api.openai.com/v1',
        rawApiKey: 'sk-invalid-secret-key-xyz',
        customFetchImpl: (async () =>
          new Response(
            JSON.stringify({
              ok: false,
              status: 401,
              data: { error: { message: 'Incorrect API key provided: sk-invalid-secret-key-xyz' } },
            }),
            { status: 401, headers: { 'Content-Type': 'application/json' } }
          )) as typeof fetch,
      });
      assert.equal(authErrRes.ok, false);
      assert.equal(authErrRes.statusKind, 'auth_failed');
      assert.doesNotMatch(authErrRes.message, /sk-invalid-secret-key-xyz/);
    } finally {
      registerAiConsentAuditInterceptor(null);
    }
  });

  it('runs 7-stage testModelConnection and separates backend HTML failures from API key errors', async () => {
    registerAiConsentAuditInterceptor(async () => true);
    try {
      // Scenario 1: /api/health returns HTML (e.g. Vite-only preview without Express)
      const htmlDiag = await testModelConnection({
        provider: 'openai',
        apiFormat: 'openai',
        modelId: 'gpt-4o-mini',
        endpointUrl: 'https://api.openai.com/v1',
        rawApiKey: 'sk-valid-key-1234',
        customFetchImpl: (async () =>
          new Response('<!doctype html><html><body>Vite SPA</body></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          })) as typeof fetch,
      });
      assert.equal(htmlDiag.ok, false);
      assert.equal(htmlDiag.diagnostics.errorLayer, 'application');
      assert.equal(htmlDiag.diagnostics.errorCategory, 'html_instead_of_api');
      assert.equal(
        htmlDiag.diagnostics.stages.find((s) => s.id === 'backend_health')?.status,
        'fail'
      );
      assert.match(htmlDiag.message, /NOT an API key issue/i);

      // Scenario 2: Full success even when /models returns 404 (warn) and chat succeeds
      const fullDiag = await testModelConnection({
        provider: 'custom',
        apiFormat: 'openai',
        modelId: 'sonar',
        endpointUrl: 'https://api.perplexity.ai',
        rawApiKey: 'pplx-good-key-1234',
        customFetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          if (url === '/api/health') {
            return new Response(JSON.stringify({ ok: true, relayReady: true }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          const body = init?.body ? JSON.parse(String(init.body)) : {};
          if (body.method === 'GET') {
            return new Response(
              JSON.stringify({ ok: false, status: 404, error: 'Not Found' }),
              { status: 404, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return makeSseResponse([
            'data: {"choices":[{"delta":{"content":"OK"}}]}\n\n',
            'data: [DONE]\n\n',
          ]);
        }) as typeof fetch,
      });
      assert.equal(fullDiag.ok, true);
      assert.equal(
        fullDiag.diagnostics.stages.find((s) => s.id === 'backend_health')?.status,
        'pass'
      );
      assert.equal(
        fullDiag.diagnostics.stages.find((s) => s.id === 'model_discovery')?.status,
        'warn'
      );
      assert.equal(
        fullDiag.diagnostics.stages.find((s) => s.id === 'generation')?.status,
        'pass'
      );
      assert.equal(
        fullDiag.diagnostics.stages.find((s) => s.id === 'response_validation')?.status,
        'pass'
      );
    } finally {
      registerAiConsentAuditInterceptor(null);
    }
  });

  it('classifies application, transport, authentication, and model errors into distinct layers without blaming keys for HTML/DNS/timeouts', () => {
    const htmlErr = sanitizeErrorMessage(
      'Server API relay returned an HTML warm-up or sign-in page (HTTP 200).'
    );
    assert.equal(htmlErr.layer, 'application');
    assert.equal(htmlErr.category, 'html_instead_of_api');

    const dnsErr = sanitizeErrorMessage('ENOTFOUND api.bad-host.invalid');
    assert.equal(dnsErr.layer, 'transport');
    assert.equal(dnsErr.category, 'dns_failure');

    const authErr = sanitizeErrorMessage('HTTP 401: Unauthorized key sk-secret-123456', [
      'sk-secret-123456',
    ]);
    assert.equal(authErr.layer, 'authentication');
    assert.equal(authErr.category, 'auth_invalid_key');
    assert.doesNotMatch(authErr.sanitizedMessage, /sk-secret-123456/);
  });

  it('automatically retries and recovers when /api/ai-relay temporarily returns an HTML warm-up page', async () => {
    registerAiConsentAuditInterceptor(async () => true);

    let attempts = 0;
    const statuses: string[] = [];
    const mockFetch = (async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response('<!doctype html><html><body>Starting server...</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }
      return new Response(
        JSON.stringify({
          ok: true,
          status: 200,
          data: {
            candidates: [{ content: { parts: [{ text: 'Recovered after warmup' }] } }],
            usageMetadata: { totalTokenCount: 6 },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const result = await executeByokChatCompletion({
        provider: 'gemini',
        modelId: 'gemini-flash-latest',
        endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
        rawApiKey: 'AIzaTestWarmupRecoveryKey123',
        messages: [
          { id: 'm1', role: 'user', content: 'Hello', timestamp: 1, modelCustomName: 'Gemini' },
        ],
        creativity: 0.5,
        replyLength: 32,
        scopeOverride: 'unit-test-warmup-recovery',
        onStatusUpdate: (s) => statuses.push(s),
        customFetchImpl: mockFetch,
      });

      assert.equal(attempts, 2);
      assert.equal(result.content, 'Recovered after warmup');
      assert.ok(statuses.some((s) => /Waking up server relay/i.test(s)));
    } finally {
      registerAiConsentAuditInterceptor(null);
    }
  });

  it('enforces all 10 BYOK transport routing rules, secret-free diagnostic logging, and accurate relay vs CORS error classification', async () => {
    registerAiConsentAuditInterceptor(async () => true);

    try {
      // Regression 1, 2, 3, 4, 8, & 10: Public HTTPS providers (Gemini 4 Carbon / gemini-3.8-flash, OpenAI, Anthropic, OpenRouter)
      // ALWAYS route through POST /api/ai-relay, never call external providers directly from the browser.
      const publicProviders: Array<{
        provider: 'gemini' | 'openai' | 'anthropic' | 'openrouter';
        apiFormat: 'gemini' | 'openai' | 'anthropic';
        modelId: string;
        endpointUrl: string;
        expectedTargetUrl: string;
        sseChunk: string;
        expectedContent: string;
      }> = [
        {
          provider: 'gemini',
          apiFormat: 'gemini',
          modelId: 'gemini-3.8-flash',
          endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
          expectedTargetUrl:
            'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse',
          sseChunk:
            'data: {"candidates":[{"content":{"parts":[{"text":"Gemini 4 Carbon via /api/ai-relay"}]}}]}\n\n',
          expectedContent: 'Gemini 4 Carbon via /api/ai-relay',
        },
        {
          provider: 'openai',
          apiFormat: 'openai',
          modelId: 'gpt-4o-mini',
          endpointUrl: 'https://api.openai.com/v1',
          expectedTargetUrl: 'https://api.openai.com/v1/chat/completions',
          sseChunk:
            'data: {"choices":[{"delta":{"content":"OpenAI via /api/ai-relay"}}]}\n\ndata: [DONE]\n\n',
          expectedContent: 'OpenAI via /api/ai-relay',
        },
        {
          provider: 'anthropic',
          apiFormat: 'anthropic',
          modelId: 'claude-3-7-sonnet-20250219',
          endpointUrl: 'https://api.anthropic.com/v1',
          expectedTargetUrl: 'https://api.anthropic.com/v1/messages',
          sseChunk:
            'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Anthropic via /api/ai-relay"}}\n\n',
          expectedContent: 'Anthropic via /api/ai-relay',
        },
        {
          provider: 'openrouter',
          apiFormat: 'openai',
          modelId: 'anthropic/claude-3.7-sonnet',
          endpointUrl: 'https://openrouter.ai/api/v1',
          expectedTargetUrl: 'https://openrouter.ai/api/v1/chat/completions',
          sseChunk:
            'data: {"choices":[{"delta":{"content":"OpenRouter via /api/ai-relay"}}]}\n\ndata: [DONE]\n\n',
          expectedContent: 'OpenRouter via /api/ai-relay',
        },
      ];

      for (const tc of publicProviders) {
        const fetchedUrls: string[] = [];
        let relayBody: any = null;
        const secretKey = `SECRET_KEY_DO_NOT_LOG_${tc.provider}_99999`;

        const res = await executeByokChatCompletion({
          provider: tc.provider,
          apiFormat: tc.apiFormat,
          modelId: tc.modelId,
          endpointUrl: tc.endpointUrl,
          rawApiKey: secretKey,
          messages: [
            { id: '1', role: 'user', content: 'Ping', timestamp: 1, modelCustomName: 'Model' },
          ],
          creativity: 0.5,
          replyLength: 64,
          scopeOverride: `reg-https-${tc.provider}`,
          customFetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
            fetchedUrls.push(String(input));
            relayBody = init?.body ? JSON.parse(String(init.body)) : null;
            return makeSseResponse([tc.sseChunk]);
          }) as typeof fetch,
        });

        assert.deepEqual(
          fetchedUrls,
          ['/api/ai-relay'],
          `Provider ${tc.provider} must call /api/ai-relay, never ${tc.endpointUrl} directly`
        );
        assert.equal(relayBody?.targetUrl, tc.expectedTargetUrl);
        assert.equal(res.content, tc.expectedContent);

        // Verify safe diagnostic log entry recorded and contains zero secrets
        const diags = getRecentTransportDiagnostics();
        const latestDiag = diags[diags.length - 1];
        assert.ok(latestDiag);
        assert.equal(latestDiag.classifiedTransport, 'remote_https');
        assert.equal(latestDiag.transportMode, 'server_relay');
        assert.equal(latestDiag.requestPath, '/api/ai-relay');
        assert.equal(JSON.stringify(latestDiag).includes(secretKey), false);
      }

      // Regression 5 & 6: http://localhost:11434/... and http://127.0.0.1:1234/... select browser-direct local loopback
      for (const localUrl of [
        'http://localhost:11434/v1',
        'http://127.0.0.1:1234/v1',
      ]) {
        const fetchedUrls: string[] = [];
        const res = await executeByokChatCompletion({
          provider: 'custom',
          apiFormat: 'openai',
          modelId: 'local-model',
          endpointUrl: localUrl,
          rawApiKey: '',
          messages: [
            { id: '1', role: 'user', content: 'Hi local', timestamp: 1, modelCustomName: 'Local' },
          ],
          creativity: 0.5,
          replyLength: 32,
          scopeOverride: `reg-local-${localUrl}`,
          customFetchImpl: (async (input: RequestInfo | URL) => {
            fetchedUrls.push(String(input));
            return makeSseResponse([
              'data: {"choices":[{"delta":{"content":"Local Loopback OK"}}]}\n\ndata: [DONE]\n\n',
            ]);
          }) as typeof fetch,
        });

        assert.equal(fetchedUrls[0], `${localUrl}/chat/completions`);
        assert.notEqual(fetchedUrls[0], '/api/ai-relay');
        assert.equal(res.content, 'Local Loopback OK');

        const diags = getRecentTransportDiagnostics();
        const latestDiag = diags[diags.length - 1];
        assert.equal(latestDiag.classifiedTransport, 'local_loopback');
        assert.equal(latestDiag.transportMode, 'browser_direct_local');
      }

      // Regression 7: Private LAN endpoint uses browser_direct_lan transport (not /api/ai-relay)
      {
        const fetchedUrls: string[] = [];
        await executeByokChatCompletion({
          provider: 'custom',
          apiFormat: 'openai',
          modelId: 'lan-model',
          endpointUrl: 'http://192.168.1.99:11434/v1',
          rawApiKey: '',
          messages: [
            { id: '1', role: 'user', content: 'Hi LAN', timestamp: 1, modelCustomName: 'LAN' },
          ],
          creativity: 0.5,
          replyLength: 32,
          scopeOverride: 'reg-lan-direct',
          customFetchImpl: (async (input: RequestInfo | URL) => {
            fetchedUrls.push(String(input));
            return makeSseResponse([
              'data: {"choices":[{"delta":{"content":"LAN OK"}}]}\n\ndata: [DONE]\n\n',
            ]);
          }) as typeof fetch,
        });
        assert.equal(fetchedUrls[0], 'http://192.168.1.99:11434/v1/chat/completions');
        const diags = getRecentTransportDiagnostics();
        const latestDiag = diags[diags.length - 1];
        assert.equal(latestDiag.classifiedTransport, 'local_lan');
        assert.equal(latestDiag.transportMode, 'browser_direct_lan');
      }

      // Regression 9: Relay network failures ("TypeError: Failed to fetch" on /api/ai-relay for remote Gemini)
      // MUST be classified as backend_unavailable (layer: 'application'), NEVER as cors_network or local Ollama CORS!
      await assert.rejects(
        async () => {
          await executeByokChatCompletion({
            provider: 'gemini',
            apiFormat: 'gemini',
            modelId: 'gemini-3.8-flash',
            endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
            rawApiKey: 'AIzaTestRelayDropKey12345',
            messages: [
              {
                id: '1',
                role: 'user',
                content: 'Hello Gemini 4 Carbon',
                timestamp: 1,
                modelCustomName: 'Gemini 4 Carbon',
              },
            ],
            creativity: 0.5,
            replyLength: 64,
            scopeOverride: 'reg-relay-failed-to-fetch',
            customFetchImpl: (async () => {
              throw new TypeError('Failed to fetch');
            }) as typeof fetch,
          });
        },
        (err: any) => {
          assert.equal(err.category, 'backend_unavailable');
          assert.equal(err.layer, 'application');
          assert.equal(err.errorOrigin, 'relay_network');
          const reSanitized = sanitizeErrorMessage(err.message);
          assert.equal(reSanitized.category, 'backend_unavailable');
          assert.equal(reSanitized.layer, 'application');
          assert.doesNotMatch(reSanitized.title, /CORS/i);
          assert.doesNotMatch(reSanitized.recoverySuggestion, /Ollama/i);
          assert.doesNotMatch(reSanitized.recoverySuggestion, /browser direct fetch failed/i);
          return true;
        }
      );

      // Conversely, a genuine localhost browser-direct connection failure IS classified as local_connection_failed
      await assert.rejects(
        async () => {
          await executeByokChatCompletion({
            provider: 'custom',
            apiFormat: 'openai',
            modelId: 'llama3.2',
            endpointUrl: 'http://localhost:11434/v1',
            rawApiKey: '',
            messages: [
              { id: '1', role: 'user', content: 'Hi Ollama', timestamp: 1, modelCustomName: 'Ollama' },
            ],
            creativity: 0.5,
            replyLength: 64,
            scopeOverride: 'reg-local-failed-to-fetch',
            customFetchImpl: (async () => {
              throw new TypeError('Failed to fetch');
            }) as typeof fetch,
          });
        },
        (err: any) => {
          assert.equal(err.category, 'local_connection_failed');
          assert.equal(err.layer, 'transport');
          const reSanitized = sanitizeErrorMessage(err.message);
          assert.equal(reSanitized.category, 'local_connection_failed');
          assert.match(reSanitized.recoverySuggestion, /Ollama/i);
          return true;
        }
      );
    } finally {
      registerAiConsentAuditInterceptor(null);
    }
  });
});
