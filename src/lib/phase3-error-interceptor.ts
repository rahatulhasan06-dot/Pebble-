/**
 * Phase 3 Universal Error Interceptor, Key-Safe Redactor & Request Circuit Breaker
 * - Categorizes provider/network errors into clear user-facing diagnostics.
 * - Strictly strips any echoed API keys, Bearer tokens, or header values (`x-api-key`, `x-goog-api-key`, `Authorization`) before rendering to DOM or console.
 * - Enforces a per-scope request circuit breaker (max 8 requests per 10 seconds) via `guardedFetch(scope)`.
 */

export type ErrorCategory =
  | 'local_connection_failed'
  | 'backend_unavailable'
  | 'relay_not_found'
  | 'html_instead_of_api'
  | 'upstream_network'
  | 'auth_invalid_key'
  | 'rate_limit_429'
  | 'quota_billing'
  | 'cors_network'
  | 'dns_failure'
  | 'network_timeout'
  | 'model_not_found'
  | 'unsupported_protocol'
  | 'invalid_payload'
  | 'payload_too_large'
  | 'upstream_5xx'
  | 'malformed_response'
  | 'stream_interrupted'
  | 'aborted'
  | 'unknown_error'
  | 'unauthorized'
  | 'rate_limit'
  | 'model_error'
  | 'generic';

export type ErrorLayer =
  | 'application'
  | 'transport'
  | 'authentication'
  | 'provider'
  | 'model';

export interface SanitizedProviderError {
  category: ErrorCategory;
  layer: ErrorLayer;
  title: string;
  sanitizedMessage: string;
  recoverySuggestion: string;
  httpStatus?: number;
  errorOrigin?: string;
}

export type SanitizedErrorInfo = SanitizedProviderError;

const KEY_REDACTION_PATTERNS: RegExp[] = [
  // Header value redaction (plain header format and JSON key-value format)
  /((?:["']?x-api-key["']?\s*[:=]\s*["']?))([^\s"',;}\r\n]+)/gi,
  /((?:["']?x-goog-api-key["']?\s*[:=]\s*["']?))([^\s"',;}\r\n]+)/gi,
  /((?:["']?authorization["']?\s*[:=]\s*["']?(?:Bearer\s+)?))([^\s"',;}\r\n]+)/gi,
  // Common provider key shapes
  /AIzaSy[A-Za-z0-9_-]{15,}/g,
  /sk-proj-[A-Za-z0-9_-]{12,}/g,
  /sk-ant-[A-Za-z0-9_-]{12,}/g,
  /sk-or-v1-[A-Za-z0-9_-]{12,}/g,
  /sk-[A-Za-z0-9]{16,}/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /key=[A-Za-z0-9._~+/=-]{8,}/gi,
];

/**
 * Scrubs any known API key strings, `x-api-key`, `x-goog-api-key`, and `Authorization` header values,
 * and token patterns from an error message.
 */
export function redactSecretsFromText(
  input: string,
  activeKeysToStrip: string[] = []
): string {
  if (!input) return '';
  let scrubbed = input;

  // 1. Strip exact decrypted key strings from the live vault first
  for (const rawKey of activeKeysToStrip) {
    const trimmed = rawKey?.trim();
    if (trimmed && trimmed.length >= 4) {
      scrubbed = scrubbed.split(trimmed).join('[REDACTED_API_KEY]');
    }
  }

  // 2. Redact explicit header values: x-api-key, x-goog-api-key, Authorization
  scrubbed = scrubbed.replace(
    /((?:["']?x-api-key["']?\s*[:=]\s*["']?))([^\s"',;}\r\n]+)/gi,
    '$1[REDACTED_HEADER_KEY]'
  );
  scrubbed = scrubbed.replace(
    /((?:["']?x-goog-api-key["']?\s*[:=]\s*["']?))([^\s"',;}\r\n]+)/gi,
    '$1[REDACTED_HEADER_KEY]'
  );
  scrubbed = scrubbed.replace(
    /((?:["']?authorization["']?\s*[:=]\s*["']?(?:Bearer\s+)?))([^\s"',;}\r\n]+)/gi,
    '$1[REDACTED_AUTH_TOKEN]'
  );

  // 3. Strip regex key patterns
  for (let i = 3; i < KEY_REDACTION_PATTERNS.length; i++) {
    scrubbed = scrubbed.replace(KEY_REDACTION_PATTERNS[i], '[REDACTED_SECRET]');
  }

  return scrubbed;
}

/**
 * Classifies and sanitizes any error thrown during a model or workspace operation,
 * explicitly distinguishing:
 *  1. Browser-direct local connection failure (`local_connection_failed`)
 *  2. Backend unavailable (`backend_unavailable`)
 *  3. Relay route unavailable (`relay_not_found`)
 *  4. Relay HTML response (`html_instead_of_api`, layer `application`)
 *  5. Upstream network / DNS / timeout failure (`upstream_network`, `dns_failure`, `network_timeout`)
 *  6. Provider authentication rejection (`auth_invalid_key`)
 *  7. Provider HTTP error (`upstream_5xx`, `rate_limit_429`, `model_not_found`, `invalid_payload`)
 *  8. Browser CORS failure (`cors_network`)
 */
export function sanitizeErrorMessage(
  rawError: unknown,
  activeKeysToStrip: string[] = []
): SanitizedProviderError {
  const rawMessage =
    rawError instanceof Error
      ? rawError.message
      : typeof rawError === 'string'
      ? rawError
      : JSON.stringify(rawError || 'Unknown provider error');

  const explicitStatus =
    rawError &&
    typeof rawError === 'object' &&
    typeof (rawError as any).httpStatus === 'number'
      ? ((rawError as any).httpStatus as number)
      : undefined;

  const explicitOrigin =
    rawError &&
    typeof rawError === 'object' &&
    typeof (rawError as any).errorOrigin === 'string'
      ? ((rawError as any).errorOrigin as string)
      : undefined;

  const safeMsg = redactSecretsFromText(rawMessage, activeKeysToStrip);
  const lower = safeMsg.toLowerCase();

  const statusMatch = safeMsg.match(
    /\b(400|401|402|403|404|405|413|422|429|500|502|503|504)\b/
  );
  const httpStatus =
    explicitStatus ?? (statusMatch ? Number(statusMatch[1]) : undefined);

  // 1. Application-side / Relay HTML response (NEVER blame the API key or CORS)
  if (
    explicitOrigin === 'relay_html' ||
    lower.includes('server api relay returned an html') ||
    lower.includes('returned an html warm-up') ||
    lower.includes('backend health check returned html')
  ) {
    return {
      category: 'html_instead_of_api',
      layer: 'application',
      title: 'Application Server Relay Returned HTML',
      sanitizedMessage: safeMsg,
      recoverySuggestion:
        'Reload the app to refresh your session, or verify the Express backend is running (npm run dev / npm start). Do not replace your API key for this error.',
      httpStatus,
      errorOrigin: explicitOrigin || 'relay_html',
    };
  }

  // 2. Relay route unavailable (HTTP 404 on /api/ai-relay)
  if (
    explicitOrigin === 'relay_404' ||
    explicitOrigin === 'relay_not_found' ||
    lower.includes('api route not found') ||
    lower.includes('relay endpoint not found') ||
    lower.includes('api relay route (/api/ai-relay) not found') ||
    (lower.includes('/api/ai-relay') && httpStatus === 404)
  ) {
    return {
      category: 'relay_not_found',
      layer: 'application',
      title: 'API Relay Route Unavailable (HTTP 404)',
      sanitizedMessage: safeMsg,
      recoverySuggestion:
        'Ensure the app is served via the Express server (`server.ts`) rather than a static-only Vite preview.',
      httpStatus: 404,
      errorOrigin: explicitOrigin || 'relay_not_found',
    };
  }

  // 3. Application backend unavailable (including /api/ai-relay network fetch failure)
  if (
    explicitOrigin === 'relay_network' ||
    lower.includes('application backend relay (/api/ai-relay) could not be reached') ||
    lower.includes('could not reach app backend relay (/api/ai-relay)') ||
    lower.includes('app backend relay (/api/ai-relay) is unavailable') ||
    lower.includes('application backend unavailable') ||
    lower.includes('backend health check failed')
  ) {
    return {
      category: 'backend_unavailable',
      layer: 'application',
      title: 'Application Backend Relay Unavailable',
      sanitizedMessage: safeMsg,
      recoverySuggestion:
        'The browser could not reach the Pebble Express relay (/api/ai-relay). Verify the backend server is running and reload the app. This is not a provider CORS or API key error.',
      httpStatus: httpStatus || 503,
      errorOrigin: explicitOrigin || 'relay_network',
    };
  }

  // 4. Upstream HTML returned by a misconfigured provider endpoint URL
  if (
    explicitOrigin === 'upstream_html' ||
    lower.includes('upstream endpoint returned an html page') ||
    lower.includes('received an html webpage instead')
  ) {
    return {
      category: 'html_instead_of_api',
      layer: 'provider',
      title: 'Endpoint Returned a Webpage (HTML) Instead of API JSON',
      sanitizedMessage: safeMsg,
      recoverySuggestion:
        'Check your Endpoint / Base URL in API Keys & Models — it points to an HTML webpage instead of the provider JSON API endpoint.',
      httpStatus,
      errorOrigin: explicitOrigin || 'upstream_html',
    };
  }

  // 5. Browser-direct local / LAN connection failure (ONLY when actually connecting to localhost or LAN)
  if (
    explicitOrigin === 'browser_direct_local_failed' ||
    explicitOrigin === 'browser_direct_lan_failed' ||
    explicitOrigin === 'lan_mixed_content_blocked' ||
    lower.includes('local loopback connection to') ||
    lower.includes('local lan connection to') ||
    lower.includes('private lan endpoint') ||
    lower.includes('could not reach local endpoint')
  ) {
    const isLan =
      explicitOrigin === 'browser_direct_lan_failed' ||
      explicitOrigin === 'lan_mixed_content_blocked' ||
      lower.includes('lan');
    return {
      category: 'local_connection_failed',
      layer: 'transport',
      title: isLan
        ? 'Local LAN Endpoint Connection Failed'
        : 'Localhost Server Connection Failed',
      sanitizedMessage: safeMsg,
      recoverySuggestion: isLan
        ? 'Verify your private LAN inference server is reachable on your local network, enables CORS headers, and is not blocked by browser HTTPS mixed-content rules.'
        : 'Verify your local server (Ollama, LM Studio, or vLLM) is running on this port and allows browser CORS (e.g. OLLAMA_ORIGINS="*").',
      httpStatus,
      errorOrigin: explicitOrigin || 'browser_direct_local_failed',
    };
  }

  // 6. DNS & Network Timeouts & Upstream Relay Network Failure
  if (
    explicitOrigin === 'dns_error' ||
    lower.includes('dns lookup failed') ||
    lower.includes('could not resolve dns') ||
    lower.includes('failed public dns verification') ||
    lower.includes('enotfound') ||
    lower.includes('eai_again')
  ) {
    return {
      category: 'dns_failure',
      layer: 'transport',
      title: 'Endpoint Domain Could Not Be Resolved (DNS Failure)',
      sanitizedMessage: safeMsg,
      recoverySuggestion:
        'Check the hostname spelling in your Endpoint URL and confirm the domain is publicly reachable.',
      httpStatus: httpStatus || 502,
      errorOrigin: explicitOrigin || 'dns_error',
    };
  }

  if (
    explicitOrigin === 'timeout' ||
    httpStatus === 504 ||
    lower.includes('timed out') ||
    lower.includes('timeout')
  ) {
    return {
      category: 'network_timeout',
      layer: 'transport',
      title: 'Upstream Request Timed Out',
      sanitizedMessage: safeMsg,
      recoverySuggestion:
        'The upstream AI provider took too long to respond. Retry the request, reduce output length, or check if the provider is experiencing latency.',
      httpStatus: httpStatus || 504,
      errorOrigin: explicitOrigin || 'timeout',
    };
  }

  if (
    explicitOrigin === 'network_error' ||
    lower.includes('server relay could not reach the upstream api endpoint') ||
    lower.includes('workspace gateway failed to reach upstream provider') ||
    lower.includes('byok proxy failed to reach allowlisted upstream provider')
  ) {
    return {
      category: 'upstream_network',
      layer: 'transport',
      title: 'Upstream Provider Unreachable',
      sanitizedMessage: safeMsg,
      recoverySuggestion:
        'The Pebble server relay is running, but could not establish a connection to the upstream provider URL. Verify the Endpoint URL and upstream service status.',
      httpStatus: httpStatus || 502,
      errorOrigin: explicitOrigin || 'network_error',
    };
  }

  // 7. Invalid endpoint or SSRF / Private-network protection errors (Transport/Config-side, NOT bad API key)
  if (
    explicitOrigin === 'invalid_endpoint' ||
    lower.includes('invalid endpoint configuration')
  ) {
    return {
      category: 'invalid_payload',
      layer: 'application',
      title: 'Invalid Endpoint URL Configuration',
      sanitizedMessage: safeMsg,
      recoverySuggestion:
        'Open API Keys & Models and enter a valid public https:// endpoint URL or http://localhost port.',
      httpStatus: httpStatus || 400,
      errorOrigin: 'invalid_endpoint',
    };
  }

  if (
    explicitOrigin === 'private_network_blocked' ||
    lower.includes('private-network protection') ||
    lower.includes('restricted non-public ip') ||
    lower.includes('ssrf') ||
    lower.includes('protocol "') ||
    lower.includes('not in the strict')
  ) {
    return {
      category: 'unsupported_protocol',
      layer: 'transport',
      title: 'Endpoint Blocked by Transport Policy',
      sanitizedMessage: safeMsg,
      recoverySuggestion:
        'Remote APIs must use a public https:// domain. Local models must use http://localhost:... or http://127.0.0.1:... directly from your browser.',
      httpStatus: httpStatus || 403,
      errorOrigin: explicitOrigin || 'private_network_blocked',
    };
  }

  // 8. Stream interruption & malformed/empty responses
  if (
    lower.includes('stream interrupted') ||
    lower.includes('unexpected stream termination')
  ) {
    return {
      category: 'stream_interrupted',
      layer: 'transport',
      title: 'Streaming Connection Interrupted',
      sanitizedMessage: safeMsg,
      recoverySuggestion:
        'The connection closed before the response finished. Retry the request or check your network stability.',
      httpStatus,
    };
  }

  if (
    explicitOrigin === 'malformed_json' ||
    lower.includes('empty response') ||
    lower.includes('non-json response') ||
    lower.includes('malformed') ||
    lower.includes('invalid json')
  ) {
    return {
      category: 'malformed_response',
      layer: 'provider',
      title: 'Malformed or Empty Provider Response',
      sanitizedMessage: safeMsg,
      recoverySuggestion:
        'Verify the selected API Format (OpenAI, Gemini, or Anthropic) matches this endpoint in Advanced settings.',
      httpStatus,
      errorOrigin: explicitOrigin,
    };
  }

  // 9. Quota / Billing (check before generic 401/403 so 402/billing errors get the right layer)
  if (
    httpStatus === 402 ||
    lower.includes('quota') ||
    lower.includes('billing') ||
    lower.includes('insufficient_quota') ||
    lower.includes('credit balance') ||
    lower.includes('insufficient balance')
  ) {
    return {
      category: 'quota_billing',
      layer: 'authentication',
      title: 'Provider Quota or Billing Limit Reached',
      sanitizedMessage: safeMsg,
      recoverySuggestion:
        'Check your billing balance or spending cap on the provider dashboard, or switch to another saved model.',
      httpStatus: httpStatus || 402,
    };
  }

  // 10. Authentication / API Key errors
  if (
    explicitOrigin === 'upstream_auth' ||
    httpStatus === 401 ||
    httpStatus === 403 ||
    lower.includes('invalid api key') ||
    lower.includes('api key not valid') ||
    lower.includes('incorrect api key') ||
    lower.includes('api_key_invalid') ||
    lower.includes('authentication') ||
    lower.includes('unauthorized') ||
    lower.includes('permission_denied')
  ) {
    return {
      category: 'auth_invalid_key',
      layer: 'authentication',
      title: `Provider Authentication Rejected (HTTP ${httpStatus || 401})`,
      sanitizedMessage: safeMsg,
      recoverySuggestion:
        'Open API Keys & Models to verify your API key or custom authentication headers are valid and have permission for this model.',
      httpStatus: httpStatus || 401,
      errorOrigin: explicitOrigin || 'upstream_auth',
    };
  }

  // 11. Rate limiting
  if (
    explicitOrigin === 'upstream_rate_limit' ||
    httpStatus === 429 ||
    lower.includes('rate limit') ||
    lower.includes('resource_exhausted') ||
    lower.includes('too many requests') ||
    lower.includes('circuit breaker')
  ) {
    return {
      category: 'rate_limit_429',
      layer: 'provider',
      title: 'Rate Limit Reached (HTTP 429)',
      sanitizedMessage: safeMsg,
      recoverySuggestion:
        'Wait 15–30 seconds before retrying, reduce token output length, or switch to another saved model profile.',
      httpStatus: 429,
      errorOrigin: explicitOrigin || 'upstream_rate_limit',
    };
  }

  // 12. Model not found / invalid model
  if (
    explicitOrigin === 'upstream_not_found' ||
    httpStatus === 404 ||
    lower.includes('model_not_found') ||
    lower.includes('model not found') ||
    lower.includes('not found') ||
    lower.includes('does not exist') ||
    lower.includes('is not found for api version')
  ) {
    return {
      category: 'model_not_found',
      layer: 'model',
      title: 'Model Identifier Not Found (HTTP 404)',
      sanitizedMessage: safeMsg,
      recoverySuggestion:
        'The provider rejected this Model ID (404 Not Found). Open API Keys & Models and click "Fetch Models" or enter a valid model slug (e.g. gemini-2.5-flash).',
      httpStatus: 404,
      errorOrigin: explicitOrigin || 'upstream_not_found',
    };
  }

  // 13. Payload too large or invalid request payload
  if (
    explicitOrigin === 'payload_too_large' ||
    httpStatus === 413 ||
    lower.includes('payload too large') ||
    lower.includes('entity too large')
  ) {
    return {
      category: 'payload_too_large',
      layer: 'model',
      title: 'Request Payload Too Large (HTTP 413)',
      sanitizedMessage: safeMsg,
      recoverySuggestion:
        'Reduce attachment size or conversation length and retry.',
      httpStatus: 413,
      errorOrigin: explicitOrigin || 'payload_too_large',
    };
  }

  if (
    explicitOrigin === 'upstream_client_error' ||
    httpStatus === 400 ||
    httpStatus === 422 ||
    lower.includes('unsupported parameter') ||
    lower.includes('invalid_request_error') ||
    lower.includes('invalid argument')
  ) {
    return {
      category: 'invalid_payload',
      layer: 'model',
      title: `Provider Rejected Request Parameters (HTTP ${httpStatus || 400})`,
      sanitizedMessage: safeMsg,
      recoverySuggestion:
        'Check your Model ID, API Format, and any Extra Request Body Parameters in Advanced settings.',
      httpStatus: httpStatus || 400,
      errorOrigin: explicitOrigin || 'upstream_client_error',
    };
  }

  // 14. Upstream 5xx provider errors
  if (
    explicitOrigin === 'upstream_server' ||
    httpStatus === 500 ||
    httpStatus === 502 ||
    httpStatus === 503
  ) {
    return {
      category: 'upstream_5xx',
      layer: 'provider',
      title: `Upstream Provider Server Error (HTTP ${httpStatus})`,
      sanitizedMessage: safeMsg,
      recoverySuggestion:
        'The AI provider experienced a temporary server error. Wait a few seconds and retry.',
      httpStatus,
      errorOrigin: explicitOrigin || 'upstream_server',
    };
  }

  // 15. Explicit Browser CORS failure vs Network Fetch failure
  if (lower.includes('cors') || lower.includes('cross-origin')) {
    return {
      category: 'cors_network',
      layer: 'transport',
      title: 'Browser Cross-Origin (CORS) Policy Blocked Request',
      sanitizedMessage: safeMsg,
      recoverySuggestion:
        'The target endpoint blocked a cross-origin browser request. Public HTTPS endpoints must route through /api/ai-relay; local endpoints must enable CORS headers.',
      httpStatus,
    };
  }

  if (lower.includes('failed to fetch') || lower.includes('networkerror')) {
    return {
      category: 'backend_unavailable',
      layer: 'application',
      title: 'Network Fetch to Application Backend Failed',
      sanitizedMessage: safeMsg,
      recoverySuggestion:
        'The browser could not complete the network request to the application server. Check your connection, verify the Express server is running, and retry.',
      httpStatus: httpStatus || 503,
    };
  }

  return {
    category: 'unknown_error',
    layer: 'provider',
    title: 'Request Execution Error',
    sanitizedMessage: safeMsg,
    recoverySuggestion:
      'Review the error details above or run Test Connection in API Keys & Models.',
    httpStatus,
    errorOrigin: explicitOrigin,
  };
}

/**
 * Client-Side Request Circuit Breaker
 * Prevents runaway loops or accidental rapid-fire paid API calls.
 * Max 8 requests per 10-second sliding window per scope.
 */
const MAX_REQUESTS_PER_WINDOW = 8;
const MAX_AGENT_REQUESTS_PER_WINDOW = 24;
const WINDOW_DURATION_MS = 10_000;
const requestTimestampsByScope: Map<string, number[]> = new Map();

export function checkRequestCircuitBreaker(scope = 'global'): {
  allowed: boolean;
  remainingInWindow: number;
  retryAfterMs: number;
  reason?: string;
} {
  const now = Date.now();
  const limitForScope = scope.startsWith('code-agent')
    ? MAX_AGENT_REQUESTS_PER_WINDOW
    : MAX_REQUESTS_PER_WINDOW;
  const existing = requestTimestampsByScope.get(scope) || [];
  const recent = existing.filter((ts) => now - ts < WINDOW_DURATION_MS);

  if (recent.length >= limitForScope) {
    const oldest = recent[0] || now;
    const retryAfterMs = Math.max(500, WINDOW_DURATION_MS - (now - oldest));
    requestTimestampsByScope.set(scope, recent);
    return {
      allowed: false,
      remainingInWindow: 0,
      retryAfterMs,
      reason: `Circuit breaker triggered: Maximum ${limitForScope} requests per 10 seconds reached for "${scope}". Please wait ${Math.ceil(
        retryAfterMs / 1000
      )}s before sending another request.`,
    };
  }

  recent.push(now);
  requestTimestampsByScope.set(scope, recent);
  return {
    allowed: true,
    remainingInWindow: limitForScope - recent.length,
    retryAfterMs: 0,
  };
}

export function resetCircuitBreakerScope(scope = 'global'): void {
  requestTimestampsByScope.delete(scope);
}

/**
 * Shared circuit-breaker-guarded fetch wrapper.
 * Used for Image, Voice, and Video submit calls and for `/api/byok-proxy` and `/api/byok-media` calls
 * (not for Veo status polling).
 */
export async function guardedFetch(
  scope: string,
  inputOrThunk: RequestInfo | URL | (() => Promise<Response>),
  init?: RequestInit,
  customFetchImpl?: typeof fetch
): Promise<Response> {
  const check = checkRequestCircuitBreaker(scope || 'global');
  if (!check.allowed) {
    const err = new Error(
      check.reason ||
        `Circuit breaker blocked request for scope "${scope}" (rate limit exceeded).`
    );
    (err as any).httpStatus = 429;
    throw err;
  }

  if (typeof inputOrThunk === 'function') {
    return inputOrThunk();
  }

  const fetchFn = customFetchImpl || fetch;
  return fetchFn(inputOrThunk, init);
}

/**
 * Security Audit Check #9: Verifies that `sanitizeErrorMessage` strips echoed API keys,
 * `x-api-key`, `x-goog-api-key`, and `Authorization` header values, and live decrypted vault keys.
 */
export function verifyErrorRedactionAudit(liveDecryptedKeys: string[] = []): {
  passed: boolean;
  details: string;
} {
  const fakeGeminiKey = 'AIzaSyD99FakeSecretKeyForAuditTesting123456';
  const fakeOpenAiKey = 'sk-proj-99FakeOpenAiSecretKeyForAuditTesting123456';
  const fakeAnthropicHeaderVal = 'ant_custom_header_secret_val_998877';
  const fakeGoogHeaderVal = 'goog_custom_header_secret_val_112233';
  const fakeAuthHeaderVal = 'custom_auth_bearer_secret_val_445566';
  const customVaultKey = 'my-custom-local-llm-secret-token-98765';

  const allKeysToStrip = [customVaultKey, ...liveDecryptedKeys.filter(Boolean)];

  const simulatedRawError = new Error(
    `Upstream 401 Unauthorized: Invalid key ${fakeGeminiKey} or Bearer ${fakeOpenAiKey} or token ${customVaultKey}. Headers: x-api-key: ${fakeAnthropicHeaderVal}, "x-goog-api-key": "${fakeGoogHeaderVal}", Authorization: Bearer ${fakeAuthHeaderVal}${
      liveDecryptedKeys[0] ? `, liveVaultKey=${liveDecryptedKeys[0]}` : ''
    }`
  );

  const sanitized = sanitizeErrorMessage(simulatedRawError, allKeysToStrip);
  const text = sanitized.sanitizedMessage;

  const leakedGemini = text.includes(fakeGeminiKey);
  const leakedOpenAi = text.includes(fakeOpenAiKey);
  const leakedCustom = text.includes(customVaultKey);
  const leakedXApiKey = text.includes(fakeAnthropicHeaderVal);
  const leakedXGoogKey = text.includes(fakeGoogHeaderVal);
  const leakedAuthHeader = text.includes(fakeAuthHeaderVal);
  const leakedLiveVault = liveDecryptedKeys.some(
    (k) => k && k.trim().length >= 4 && text.includes(k.trim())
  );

  const passed =
    !leakedGemini &&
    !leakedOpenAi &&
    !leakedCustom &&
    !leakedXApiKey &&
    !leakedXGoogKey &&
    !leakedAuthHeader &&
    !leakedLiveVault;

  return {
    passed,
    details: passed
      ? 'Error Redactor verified: All echoed Gemini/OpenAI keys, x-api-key, x-goog-api-key, Authorization header values, and live decrypted vault secrets were scrubbed.'
      : 'Error Redactor failed to strip one or more secret keys or header values from simulated error output.',
  };
}

/**
 * Security Audit Check #11:
 * 1. Fires 9 rapid calls through `guardedFetch(testScope)` against the real circuit breaker
 *    and asserts the first 8 succeed and the 9th is blocked.
 * 2. Runs a mocked SSE streaming response through the real adapter (`streamAbortVerifyFn`),
 *    aborts it mid-stream, and asserts reading stops immediately and partial text is preserved.
 */
export async function verifyCircuitBreakerAudit(
  streamAbortVerifyFn?: () => Promise<{
    passed: boolean;
    partialText: string;
    chunksReadAfterAbort: number;
  }>
): Promise<{
  passed: boolean;
  details: string;
}> {
  const testScope = `__audit_probe_${Date.now()}`;
  resetCircuitBreakerScope(testScope);

  const mockFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });

  let firstEightAllowed = true;
  for (let i = 0; i < MAX_REQUESTS_PER_WINDOW; i++) {
    try {
      const res = await guardedFetch(
        testScope,
        'https://api.openai.com/v1/models',
        { method: 'GET' },
        mockFetch
      );
      if (!res.ok) firstEightAllowed = false;
    } catch {
      firstEightAllowed = false;
    }
  }

  let ninthBlocked = false;
  try {
    await guardedFetch(
      testScope,
      'https://api.openai.com/v1/models',
      { method: 'GET' },
      mockFetch
    );
  } catch (err) {
    if (
      err instanceof Error &&
      err.message.toLowerCase().includes('circuit breaker')
    ) {
      ninthBlocked = true;
    }
  }

  resetCircuitBreakerScope(testScope);

  if (!firstEightAllowed || !ninthBlocked) {
    return {
      passed: false,
      details: `guardedFetch circuit breaker failed (first 8 allowed: ${firstEightAllowed}, 9th blocked: ${ninthBlocked}).`,
    };
  }

  if (streamAbortVerifyFn) {
    const streamRes = await streamAbortVerifyFn();
    if (!streamRes.passed) {
      return {
        passed: false,
        details: `Stream abort probe failed (partialText="${streamRes.partialText}", chunksReadAfterAbort=${streamRes.chunksReadAfterAbort}).`,
      };
    }
    return {
      passed: true,
      details: `Circuit Breaker & Stream Abort verified: guardedFetch allowed 8 rapid calls and blocked the 9th; real SSE adapter aborted mid-stream with 0 extra chunks read and preserved partial text ("${streamRes.partialText}").`,
    };
  }

  return {
    passed: true,
    details: `Circuit Breaker verified: guardedFetch allowed ${MAX_REQUESTS_PER_WINDOW} rapid calls and blocked the 9th call.`,
  };
}
