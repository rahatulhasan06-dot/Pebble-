import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateByokProxyTarget,
  validateByokProxyMethod,
  sanitizeProxyForwardHeaders,
  validateUniversalHttpsTarget,
  isPrivateOrReservedIp,
  sanitizeUniversalForwardHeaders,
  validateOAuthOrigin,
  OAuthStateStore,
  createPerRequestCsp,
  injectNonceIntoHtml,
  escapeHtml,
} from './byok-proxy-guard';
import { runRateLimiterUnitProbe } from './rate-limiter';

test('validateByokProxyTarget allows exact HTTPS provider hosts without query keys', () => {
  const allowedUrls = [
    'https://api.openai.com/v1/chat/completions',
    'https://api.openai.com/v1/models',
    'https://api.anthropic.com/v1/messages',
    'https://generativelanguage.googleapis.com/v1beta/models',
    'https://openrouter.ai/api/v1/chat/completions',
  ];

  for (const url of allowedUrls) {
    const res = validateByokProxyTarget(url);
    assert.equal(res.allowed, true, `Expected ${url} to be allowed`);
    assert.equal(res.status, 200);
  }
});

test('validateByokProxyTarget blocks SSRF, metadata IPs, non-HTTPS, and spoofed hosts with 403', () => {
  const blockedUrls = [
    'http://169.254.169.254/latest/meta-data/',
    'https://169.254.169.254/latest/meta-data/',
    'http://127.0.0.1:11434/v1/models',
    'https://localhost/v1/models',
    'https://10.0.0.1/internal',
    'https://192.168.1.5/admin',
    'https://[::1]/v1',
    'http://api.openai.com/v1/models',
    'https://evil.openai.com.attacker.com/v1/chat/completions',
    'https://user:pass@api.openai.com/v1/models',
  ];

  for (const url of blockedUrls) {
    const res = validateByokProxyTarget(url);
    assert.equal(res.allowed, false, `Expected ${url} to be blocked`);
    assert.equal(res.status, 403, `Expected 403 for ${url}, got ${res.status}`);
  }
});

test('validateByokProxyTarget rejects query-string API keys with 400', () => {
  const leakyUrls = [
    'https://generativelanguage.googleapis.com/v1beta/models?key=AIzaLEAKED',
    'https://api.openai.com/v1/models?api_key=sk-leaked',
    'https://openrouter.ai/api/v1/models?token=abc',
  ];

  for (const url of leakyUrls) {
    const res = validateByokProxyTarget(url);
    assert.equal(res.allowed, false);
    assert.equal(res.status, 400);
  }
});

test('validateByokProxyMethod enforces allowed methods', () => {
  assert.deepEqual(validateByokProxyMethod(undefined), { valid: true, method: 'POST' });
  assert.deepEqual(validateByokProxyMethod('get'), { valid: true, method: 'GET' });
  assert.equal(validateByokProxyMethod('TRACE').valid, false);
  assert.equal(validateByokProxyMethod('CONNECT').valid, false);
});

test('sanitizeProxyForwardHeaders forwards only allowlisted headers and blocks CRLF injection', () => {
  const { headers, forwardedHeaderKeys } = sanitizeProxyForwardHeaders({
    Authorization: 'Bearer sk-test',
    'x-goog-api-key': 'AIza-test',
    Cookie: 'session=secret',
    Host: 'evil.example',
    'X-Forwarded-For': '1.2.3.4',
    'Content-Type': 'application/json\r\nX-Injected: bad',
  });

  assert.equal(headers.Authorization, 'Bearer sk-test');
  assert.equal(headers['x-goog-api-key'], 'AIza-test');
  assert.equal('Cookie' in headers, false);
  assert.equal('Host' in headers, false);
  assert.equal('X-Forwarded-For' in headers, false);
  assert.equal('Content-Type' in headers, false);
  assert.deepEqual(forwardedHeaderKeys.sort(), ['Authorization', 'x-goog-api-key']);
});

test('OAuthStateStore enforces one-time use and TTL expiry', () => {
  const store = new OAuthStateStore(5_000, 10);
  const state = store.create('http://localhost:3000', 1_000);
  assert.ok(state.length >= 32);

  // Valid first consumption
  assert.deepEqual(store.consume(state, 2_000), { origin: 'http://localhost:3000' });
  // Replay rejected
  assert.equal(store.consume(state, 2_100), null);

  // Expiry rejected
  const expiredState = store.create('http://localhost:3000', 1_000);
  assert.equal(store.consume(expiredState, 10_000), null);
});

test('validateOAuthOrigin allows localhost, run.app, and APP_URL while blocking untrusted origins', () => {
  assert.equal(validateOAuthOrigin('http://localhost:3000'), 'http://localhost:3000');
  assert.equal(
    validateOAuthOrigin('https://my-app-123.asia-east1.run.app/path'),
    'https://my-app-123.asia-east1.run.app'
  );
  assert.equal(
    validateOAuthOrigin('https://custom.pebble.dev', 'https://custom.pebble.dev'),
    'https://custom.pebble.dev'
  );
  assert.equal(validateOAuthOrigin('https://attacker.example'), null);
  assert.equal(validateOAuthOrigin('javascript:alert(1)'), null);
});

test('injectNonceIntoHtml stamps every script tag and createPerRequestCsp includes nonce', () => {
  const nonce = 'testNonce123';
  const html = '<html><head><script type="module" src="/@vite/client"></script></head><body><script src="/src/main.tsx"></script></body></html>';
  const stamped = injectNonceIntoHtml(html, nonce);
  assert.equal((stamped.match(/nonce="testNonce123"/g) || []).length, 2);

  const prodCsp = createPerRequestCsp(nonce, true);
  assert.ok(prodCsp.includes(`'nonce-${nonce}'`));
  assert.ok(!prodCsp.includes("'unsafe-eval'"));
  assert.ok(prodCsp.includes("object-src 'none'"));
});

test('escapeHtml neutralizes HTML injection characters', () => {
  assert.equal(
    escapeHtml('<script>"alert(\'x\')&"</script>'),
    '&lt;script&gt;&quot;alert(&#39;x&#39;)&amp;&quot;&lt;/script&gt;'
  );
});

test('rate limiter unit probe enforces limit=8 and restores slot capacity on release', () => {
  const probe = runRateLimiterUnitProbe();
  assert.equal(probe.passed, true, probe.detail);
  assert.equal(probe.allowedCount, 8);
  assert.equal(probe.ninthBlocked, true);
  assert.equal(probe.restoredAfterRelease, true);
});

test('validateUniversalHttpsTarget allows any public HTTPS AI API while blocking private/non-HTTPS/query-key targets', () => {
  const allowed = [
    'https://api.deepseek.com/v1/chat/completions',
    'https://api.groq.com/openai/v1/models',
    'https://api.mistral.ai/v1/chat/completions',
    'https://generativelanguage.googleapis.com/v1beta/models',
    'https://my-litellm.example.com/v1/chat/completions',
  ];
  for (const url of allowed) {
    const res = validateUniversalHttpsTarget(url);
    assert.equal(res.allowed, true, `Expected ${url} to be allowed`);
    assert.equal(res.status, 200);
  }

  const blocked403 = [
    'http://api.deepseek.com/v1/chat/completions',
    'http://127.0.0.1:11434/v1/models',
    'https://localhost/v1/models',
    'https://169.254.169.254/latest/meta-data/',
    'https://10.0.0.5/v1/chat/completions',
    'https://internal-service/v1',
    'https://user:pass@api.deepseek.com/v1',
  ];
  for (const url of blocked403) {
    const res = validateUniversalHttpsTarget(url);
    assert.equal(res.allowed, false, `Expected ${url} to be blocked`);
    assert.equal(res.status, 403);
  }

  const queryKeyRes = validateUniversalHttpsTarget(
    'https://api.deepseek.com/v1/models?api_key=sk-leak'
  );
  assert.equal(queryKeyRes.allowed, false);
  assert.equal(queryKeyRes.status, 400);
});

test('isPrivateOrReservedIp blocks loopback, RFC1918, metadata, CGNAT, and mapped IPv6 while allowing public IPs', () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('10.1.2.3'), true);
  assert.equal(isPrivateOrReservedIp('172.16.0.1'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.1'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('100.64.0.1'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('fe80::1'), true);
  assert.equal(isPrivateOrReservedIp('fc00::1'), true);

  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);
  assert.equal(isPrivateOrReservedIp('1.1.1.1'), false);
  assert.equal(isPrivateOrReservedIp('2606:4700:4700::1111'), false);
});

test('sanitizeUniversalForwardHeaders allows custom API headers while stripping Cookie, Host, X-Forwarded-*, and CRLF', () => {
  const { headers } = sanitizeUniversalForwardHeaders({
    Authorization: 'Bearer sk-custom',
    'X-Custom-Tenant': 'org-42',
    'HTTP-Referer': 'https://pebble.app',
    Cookie: 'secret=1',
    Host: 'evil.example',
    'X-Forwarded-For': '127.0.0.1',
    'X-Injected': 'good\r\nEvil: bad',
  });

  assert.equal(headers.Authorization, 'Bearer sk-custom');
  assert.equal(headers['X-Custom-Tenant'], 'org-42');
  assert.equal(headers['HTTP-Referer'], 'https://pebble.app');
  assert.equal('Cookie' in headers, false);
  assert.equal('Host' in headers, false);
  assert.equal('X-Forwarded-For' in headers, false);
  assert.equal('X-Injected' in headers, false);
});
