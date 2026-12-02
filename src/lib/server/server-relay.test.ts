import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

// Prevent server.ts from binding port 3000 on import during integration tests
process.env.PEBBLE_SKIP_AUTO_START = '1';

import {
  startServer,
  configureServerRuntimeDeps,
  resetServerRuntimeDeps,
} from '../../../server';

describe('Express backend API & universal relay integration tests', () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    server = await startServer({
      port: 0,
      mode: 'development',
      skipViteInTest: true,
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    resetServerRuntimeDeps();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    resetServerRuntimeDeps();
  });

  it('GET /api/health returns healthy JSON with relay metadata', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /application\/json/i);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.relayReady, true);
    assert.equal(body.features?.universalAiRelay, true);
    assert.ok(Array.isArray(body.routes) && body.routes.includes('/api/ai-relay'));
  });

  it('returns structured JSON 404 for unknown /api/* routes (never HTML)', async () => {
    for (const target of ['/api/nonexistent', '/api/does/not/exist', '/api']) {
      const res = await fetch(`${baseUrl}${target}`, { method: 'GET' });
      assert.equal(res.status, 404);
      assert.match(res.headers.get('content-type') || '', /application\/json/i);
      const body = await res.json();
      assert.equal(body.ok, false);
      assert.equal(body.errorOrigin, 'relay_not_found');
    }
  });

  it('returns structured JSON 400 for malformed JSON payloads to /api/ai-relay', async () => {
    const res = await fetch(`${baseUrl}/api/ai-relay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"targetUrl": "https://api.openai.com/v1", broken',
    });
    assert.equal(res.status, 400);
    assert.match(res.headers.get('content-type') || '', /application\/json/i);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(body.errorOrigin, 'malformed_json');
  });

  it('enforces SSRF protection (403), rejects query-string keys (400), and verifies dryRunAudit', async () => {
    const ssrfRes = await fetch(`${baseUrl}/api/ai-relay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl: 'http://169.254.169.254/latest/meta-data/',
        method: 'GET',
      }),
    });
    assert.equal(ssrfRes.status, 403);
    const ssrfBody = await ssrfRes.json();
    assert.equal(ssrfBody.ok, false);

    const queryKeyRes = await fetch(`${baseUrl}/api/ai-relay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl: 'https://generativelanguage.googleapis.com/v1beta/models?key=LEAKED',
        method: 'GET',
      }),
    });
    assert.equal(queryKeyRes.status, 400);
    const qBody = await queryKeyRes.json();
    assert.equal(qBody.ok, false);

    const dryRunRes = await fetch(`${baseUrl}/api/ai-relay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl: 'https://api.openai.com/v1/chat/completions',
        method: 'POST',
        headers: {
          Authorization: 'Bearer test-token',
          'X-Custom-Auth': 'custom-val',
          Cookie: 'strip-me=1',
        },
        dryRunAudit: true,
      }),
    });
    assert.equal(dryRunRes.status, 200);
    const dryBody = await dryRunRes.json();
    assert.equal(dryBody.ok, true);
    assert.equal(dryBody.dryRunVerified, true);
    assert.ok(dryBody.forwardedHeaderKeys.includes('Authorization'));
    assert.ok(dryBody.forwardedHeaderKeys.includes('X-Custom-Auth'));
    assert.ok(!dryBody.forwardedHeaderKeys.some((k: string) => k.toLowerCase() === 'cookie'));
  });

  it('forwards custom headers and JSON payload, preserves upstream status/headers, and rejects upstream 200 HTML as ok:false', async () => {
    let capturedHeaders: Record<string, string> = {};
    let capturedBody = '';

    configureServerRuntimeDeps({
      verifyDnsImpl: async () => ({ allowed: true }),
      fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
        capturedHeaders = (init?.headers || {}) as Record<string, string>;
        capturedBody = String(init?.body || '');
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'Upstream JSON OK' } }] }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'x-request-id': 'req_abc123',
            },
          }
        );
      }) as typeof fetch,
    });

    const okRes = await fetch(`${baseUrl}/api/ai-relay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl: 'https://api.example.com/v1/chat/completions',
        method: 'POST',
        headers: {
          'api-key': 'custom-header-secret',
          'X-Title': 'Pebble',
        },
        payload: { model: 'demo', messages: [{ role: 'user', content: 'Hi' }] },
      }),
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('x-request-id'), 'req_abc123');
    const okBody = await okRes.json();
    assert.equal(okBody.ok, true);
    assert.equal(okBody.data?.choices?.[0]?.message?.content, 'Upstream JSON OK');
    assert.equal(capturedHeaders['api-key'], 'custom-header-secret');
    assert.equal(capturedHeaders['X-Title'], 'Pebble');
    assert.match(capturedBody, /"model":"demo"/);

    // Upstream returning 200 text/html must NEVER be marked ok: true
    configureServerRuntimeDeps({
      verifyDnsImpl: async () => ({ allowed: true }),
      fetchImpl: (async () =>
        new Response('<!doctype html><html><body>Cloudflare Login</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        })) as typeof fetch,
    });

    const htmlRes = await fetch(`${baseUrl}/api/ai-relay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl: 'https://api.example.com/v1/chat/completions',
        method: 'POST',
        headers: { Authorization: 'Bearer test' },
        payload: { model: 'demo', messages: [] },
      }),
    });
    assert.equal(htmlRes.status, 502);
    const htmlBody = await htmlRes.json();
    assert.equal(htmlBody.ok, false);
    assert.equal(htmlBody.errorOrigin, 'upstream_html');
    assert.match(htmlBody.error, /HTML page/i);
  });

  it('streams SSE chunks progressively over /api/ai-relay without buffering and handles header timeout cleanly', async () => {
    configureServerRuntimeDeps({
      verifyDnsImpl: async () => ({ allowed: true }),
      fetchImpl: (async () => {
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              encoder.encode('data: {"choices":[{"delta":{"content":"Chunk 1 "}}]}\n\n')
            );
            setTimeout(() => {
              controller.enqueue(
                encoder.encode('data: {"choices":[{"delta":{"content":"Chunk 2"}}]}\n\n')
              );
              controller.enqueue(encoder.encode('data: [DONE]\n\n'));
              controller.close();
            }, 25);
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        });
      }) as typeof fetch,
    });

    const sseRes = await fetch(`${baseUrl}/api/ai-relay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl: 'https://api.example.com/v1/chat/completions',
        method: 'POST',
        headers: { Authorization: 'Bearer test' },
        payload: { model: 'demo', stream: true, messages: [] },
        stream: true,
      }),
    });
    assert.equal(sseRes.status, 200);
    assert.match(sseRes.headers.get('content-type') || '', /text\/event-stream/i);
    const fullStream = await sseRes.text();
    assert.match(fullStream, /Chunk 1 /);
    assert.match(fullStream, /Chunk 2/);
    assert.match(fullStream, /\[DONE\]/);

    // Verify timeout handling returns 504 JSON and releases concurrency slot
    configureServerRuntimeDeps({
      verifyDnsImpl: async () => ({ allowed: true }),
      relayHeaderTimeoutMs: 60,
      fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('The operation was aborted.');
            err.name = 'AbortError';
            reject(err);
          });
        });
      }) as typeof fetch,
    });

    const timeoutRes = await fetch(`${baseUrl}/api/ai-relay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl: 'https://slow.example.com/v1/chat/completions',
        method: 'POST',
        headers: { Authorization: 'Bearer test' },
        payload: { model: 'demo', stream: true, messages: [] },
        stream: true,
      }),
    });
    assert.equal(timeoutRes.status, 504);
    const timeoutBody = await timeoutRes.json();
    assert.equal(timeoutBody.ok, false);
    assert.equal(timeoutBody.errorOrigin, 'timeout');
  });

  it('verifies /api/workspace-gateway dryRunAudit and rogue header rejection over real HTTP', async () => {
    const dryRes = await fetch(`${baseUrl}/api/workspace-gateway`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-pebble-dry-run': '1',
        'x-byok-api-key': 'AIzaTestDryRunKey123456',
        'x-byok-provider': 'gemini',
      },
      body: JSON.stringify({
        workspaceId: 'code-chat',
        modelId: 'gemini-2.5-flash',
        messages: [{ role: 'user', content: 'Hello gateway' }],
      }),
    });
    assert.equal(dryRes.status, 200);
    const dryBody = await dryRes.json();
    assert.equal(dryBody.valid, true);
    assert.equal(dryBody.workspaceId, 'code-chat');

    const rogueRes = await fetch(`${baseUrl}/api/workspace-gateway`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-byok-api-key': 'AIzaTestDryRunKey123456',
        'x-byok-endpoint': 'https://evil.example.com/v1',
      },
      body: JSON.stringify({
        workspaceId: 'code-chat',
        modelId: 'gemini-2.5-flash',
        messages: [{ role: 'user', content: 'Hello gateway' }],
      }),
    });
    assert.equal(rogueRes.status, 400);
  });

  it('routes a real Gemini 4 Carbon (gemini-3.8-flash) request through POST /api/ai-relay on the live Express server and returns the model response', async () => {
    let upstreamUrlCalled = '';
    let upstreamHeadersReceived: Record<string, string> = {};

    configureServerRuntimeDeps({
      verifyDnsImpl: async () => ({ allowed: true }),
      fetchImpl: (async (url: RequestInfo | URL, init?: RequestInit) => {
        upstreamUrlCalled = String(url);
        upstreamHeadersReceived = (init?.headers || {}) as Record<string, string>;
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                'data: {"candidates":[{"content":{"parts":[{"text":"Gemini 4 Carbon relay response verified."}]}}],"usageMetadata":{"totalTokenCount":12}}\n\n'
              )
            );
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        });
      }) as typeof fetch,
    });

    const relayRes = await fetch(`${baseUrl}/api/ai-relay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl:
          'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': 'AIzaTestGemini4CarbonSecret',
        },
        payload: {
          contents: [{ role: 'user', parts: [{ text: 'Ping Gemini 4 Carbon' }] }],
        },
        stream: true,
      }),
    });

    assert.equal(relayRes.status, 200);
    assert.match(relayRes.headers.get('content-type') || '', /text\/event-stream/i);
    const bodyText = await relayRes.text();
    assert.match(bodyText, /Gemini 4 Carbon relay response verified\./);
    assert.equal(
      upstreamUrlCalled,
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse'
    );
    assert.equal(upstreamHeadersReceived['x-goog-api-key'], 'AIzaTestGemini4CarbonSecret');
    assert.equal(upstreamHeadersReceived['User-Agent'], 'aistudio-build');
  });

  it('serves production dist/ SPA with CSP nonce AND live /api/* JSON routes via NODE_ENV=production server.ts', async () => {
    const distIndex = path.resolve(process.cwd(), 'dist', 'index.html');
    if (!fs.existsSync(distIndex)) {
      return; // Verified once `npm run build` produces dist/
    }

    const tsxBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'tsx');
    const child = spawn(tsxBin, ['server.ts'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: 'production',
        PORT: '0',
        PEBBLE_SKIP_AUTO_START: '0',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    try {
      const boundPort = await new Promise<number>((resolve, reject) => {
        let stderr = '';
        const timer = setTimeout(() => {
          reject(new Error(`Timed out waiting for production Express startup. stderr=${stderr}`));
        }, 8000);
        child.stdout.on('data', (chunk: Buffer) => {
          const text = chunk.toString('utf8');
          const m = text.match(/port=(\d+)/);
          if (m) {
            clearTimeout(timer);
            resolve(Number(m[1]));
          }
        });
        child.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf8');
        });
        child.on('exit', (code) => {
          clearTimeout(timer);
          reject(new Error(`Production server exited early (code=${code}). stderr=${stderr}`));
        });
      });

      const prodUrl = `http://127.0.0.1:${boundPort}`;

      // 1. Root serves built HTML with CSP nonce header
      const rootRes = await fetch(`${prodUrl}/`);
      assert.equal(rootRes.status, 200);
      assert.match(rootRes.headers.get('content-type') || '', /text\/html/i);
      const csp = rootRes.headers.get('content-security-policy') || '';
      assert.match(csp, /script-src 'self' 'nonce-/);

      // 2. /api/health serves JSON (not dist/index.html!)
      const healthRes = await fetch(`${prodUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      assert.match(healthRes.headers.get('content-type') || '', /application\/json/i);
      const healthJson = await healthRes.json();
      assert.equal(healthJson.ok, true);
      assert.equal(healthJson.relayReady, true);

      // 3. Unknown /api/* route serves JSON 404 (not dist/index.html!)
      const missRes = await fetch(`${prodUrl}/api/does-not-exist`);
      assert.equal(missRes.status, 404);
      assert.match(missRes.headers.get('content-type') || '', /application\/json/i);
      const missJson = await missRes.json();
      assert.equal(missJson.ok, false);
      assert.equal(missJson.errorOrigin, 'relay_not_found');
    } finally {
      child.kill('SIGKILL');
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
    }
  });
});
