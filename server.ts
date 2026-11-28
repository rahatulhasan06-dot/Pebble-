import express, { Request, Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import {
  getServerWorkspaceSystemPrompt,
  computeWorkspacePromptHash,
  isValidWorkspaceId,
} from './src/lib/server/workspace-prompts';
import {
  getClientIp,
  checkRate,
  acquireSlot,
  runRateLimiterUnitProbe,
} from './src/lib/server/rate-limiter';
import {
  validateByokProxyTarget,
  validateByokProxyMethod,
  sanitizeProxyForwardHeaders,
  validateOAuthOrigin,
  OAuthStateStore,
  escapeHtml,
  createPerRequestCsp,
  injectNonceIntoHtml,
} from './src/lib/server/byok-proxy-guard';
import { compileVirtualWorkspaceFiles } from './src/lib/server/code-sandbox-compiler';
import { buildProviderRequest } from './src/lib/api-adapters';
import { ProviderType, ChatMessage } from './src/lib/types';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const githubOAuthStates = new OAuthStateStore();

const app = express();
const PORT = Number(process.env.PORT || 3000);

// Parse JSON bodies with up to 8MB limit
app.use(express.json({ limit: '8mb' }));

// Helper to convert Express req to a Web Headers compatible object for getClientIp
function getReqHeaders(req: Request): { get: (name: string) => string | null } {
  return {
    get: (name: string) => {
      const val = req.headers[name.toLowerCase()];
      if (Array.isArray(val)) return val[0] || null;
      return typeof val === 'string' ? val : null;
    },
  };
}

function verifySameOrigin(req: Request): boolean {
  const origin = req.headers['origin'] as string | undefined;
  const host = req.headers['host'] as string | undefined;
  const forwardedHostRaw = req.headers['x-forwarded-host'] as string | undefined;
  const forwardedHost = forwardedHostRaw
    ? forwardedHostRaw.split(',')[0].trim()
    : undefined;

  if (!origin) return true;
  if (!host && !forwardedHost) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    if (host && originHost === host.toLowerCase()) return true;
    if (forwardedHost && originHost === forwardedHost.toLowerCase()) return true;
    const candidateAppUrls = [process.env.APP_URL, process.env.SHARED_APP_URL].filter(
      (u): u is string => Boolean(u && u.trim())
    );
    for (const candidateUrl of candidateAppUrls) {
      try {
        const appHost = new URL(candidateUrl).host.toLowerCase();
        if (appHost === originHost) return true;
        // Allow paired AI Studio dev/shared preview hosts for the same applet
        if (appHost.startsWith('ais-dev-') && originHost === `ais-pre-${appHost.slice('ais-dev-'.length)}`) {
          return true;
        }
        if (appHost.startsWith('ais-pre-') && originHost === `ais-dev-${appHost.slice('ais-pre-'.length)}`) {
          return true;
        }
      } catch {
        // ignore invalid APP_URL
      }
    }
    return false;
  } catch {
    return false;
  }
}

// 1. GET /api/health
app.get('/api/health', (req: Request, res: Response) => {
  const headerObj = getReqHeaders(req);
  const ip = getClientIp({ headers: headerObj } as any);
  const includeLimiterProbe =
    req.query.limiterProbe === '1' ||
    req.headers['x-pebble-limiter-probe'] === '1';

  if (includeLimiterProbe) {
    const rate = checkRate('health-probe', ip, { forceEnforce: true });
    res.set({
      'Cache-Control': 'no-store',
      ...rate.headers,
    });

    if (!rate.allowed) {
      return res.status(429).json({
        ok: false,
        error: 'Too many limiter probe requests, please retry later.',
        retryAfterSec: rate.retryAfterSec,
        limiter: {
          scope: rate.scope,
          limit: rate.limit,
          remaining: rate.remaining,
        },
      });
    }

    const probe = runRateLimiterUnitProbe();
    return res.status(200).json({
      ok: true,
      time: new Date().toISOString(),
      limiterProbe: probe,
      limiter: {
        scope: rate.scope,
        limit: rate.limit,
        remaining: rate.remaining,
      },
    });
  }

  const rate = checkRate('health', ip);
  res.set({
    'Cache-Control': 'no-store',
    ...rate.headers,
  });

  if (!rate.allowed) {
    return res.status(429).json({
      ok: false,
      error: 'Too many health requests, please retry later.',
      retryAfterSec: rate.retryAfterSec,
    });
  }

  const githubOAuthConfigured = Boolean(
    (process.env.GITHUB_CLIENT_ID || process.env.CLIENT_ID || '').trim() &&
      (process.env.GITHUB_CLIENT_SECRET || process.env.CLIENT_SECRET || '').trim()
  );

  return res.status(200).json({
    ok: true,
    time: new Date().toISOString(),
    uptimeSec: Math.round(process.uptime()),
    environment: process.env.NODE_ENV === 'production' ? 'production' : 'development',
    features: {
      byokProxy: true,
      workspaceGateway: true,
      codeSandboxCompiler: true,
      isolatedPreviewRoute: true,
      githubOAuthConfigured,
    },
  });
});

// 2. POST /api/workspace-gateway
const MAX_PAYLOAD_BYTES = 8 * 1024 * 1024;
const MAX_MESSAGES_COUNT = 100;
const MAX_SINGLE_MESSAGE_CHARS = 120_000;
const ALLOWED_PROVIDERS = new Set<ProviderType>([
  'gemini',
  'openai',
  'anthropic',
  'openrouter',
  'custom',
]);

const SERVER_PROVIDER_ENDPOINTS: Record<ProviderType, string> = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta/models',
  openai: 'https://api.openai.com/v1/chat/completions',
  anthropic: 'https://api.anthropic.com/v1/messages',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  custom: 'https://api.openai.com/v1/chat/completions',
};

app.post('/api/workspace-gateway', async (req: Request, res: Response) => {
  if (!verifySameOrigin(req)) {
    return res.status(403).set('Cache-Control', 'no-store').json({
      error: 'Cross-origin requests to /api/workspace-gateway are forbidden.',
    });
  }

  const isDryRun = req.headers['x-pebble-dry-run'] === '1';
  const headerObj = getReqHeaders(req);
  const clientIp = getClientIp({ headers: headerObj } as any);

  const rateCheck = checkRate('gateway', clientIp);
  const limiterMeta = {
    scope: 'gateway',
    limit: rateCheck.limit,
    remaining: rateCheck.remaining,
  };

  res.set({
    'Cache-Control': 'no-store',
    ...rateCheck.headers,
  });

  if (!rateCheck.allowed) {
    return res.status(429).json({
      error: `Gateway rate limit exceeded. Try again in ${rateCheck.retryAfterSec}s.`,
      retryAfterSec: rateCheck.retryAfterSec,
      limiter: limiterMeta,
    });
  }

  const slot = isDryRun ? null : acquireSlot('gateway', clientIp);
  if (slot && !slot.acquired) {
    res.set(slot.headers);
    return res.status(slot.status).json({
      error:
        slot.status === 503
          ? 'Server busy, please retry'
          : 'Too many concurrent streams from this IP.',
      retryAfterSec: slot.retryAfterSec,
      limiter: limiterMeta,
    });
  }

  try {
    // Reject rogue endpoint override headers
    if (
      req.headers['x-byok-endpoint'] ||
      req.headers['x-target-url'] ||
      req.headers['x-upstream-url']
    ) {
      if (slot) slot.release();
      return res.status(400).json({
        error:
          'Client-supplied endpoint overrides (x-byok-endpoint) are forbidden on /api/workspace-gateway.',
        limiter: limiterMeta,
      });
    }

    const rawBody = req.body || {};
    if ('endpointUrl' in rawBody || 'xByokEndpoint' in rawBody) {
      if (slot) slot.release();
      return res.status(400).json({
        error: 'Client-supplied endpoint overrides are forbidden.',
        limiter: limiterMeta,
      });
    }

    const headerApiKey = ((req.headers['x-byok-api-key'] as string) || '').trim();
    const rawHeaderProvider = (
      (req.headers['x-byok-provider'] as string) ||
      (typeof rawBody.provider === 'string' ? rawBody.provider : 'gemini')
    ).trim().toLowerCase() as ProviderType;

    if (!headerApiKey) {
      if (slot) slot.release();
      return res.status(401).json({
        error: 'Missing required x-byok-api-key header.',
        limiter: limiterMeta,
      });
    }

    const {
      workspaceId,
      modelId,
      messages,
      userSystemSuffix,
      creativity = 0.7,
      replyLength = 2048,
      tools,
      thinkingLevel,
      topP,
      frequencyPenalty,
      presencePenalty,
      seed,
      optionalParamsJson,
      responseModalities,
    } = rawBody;

    if (!isValidWorkspaceId(workspaceId)) {
      if (slot) slot.release();
      return res.status(400).json({
        error: 'Invalid or unsupported workspaceId.',
        field: 'workspaceId',
        limiter: limiterMeta,
      });
    }

    if (!ALLOWED_PROVIDERS.has(rawHeaderProvider)) {
      if (slot) slot.release();
      return res.status(400).json({
        error: 'Invalid provider type.',
        field: 'provider',
        limiter: limiterMeta,
      });
    }

    if (!Array.isArray(messages) || messages.length === 0) {
      if (slot) slot.release();
      return res.status(400).json({
        error: 'Messages array must be non-empty.',
        field: 'messages',
        limiter: limiterMeta,
      });
    }

    if (messages.length > MAX_MESSAGES_COUNT) {
      if (slot) slot.release();
      return res.status(400).json({
        error: `Messages array exceeds maximum count of ${MAX_MESSAGES_COUNT}.`,
        field: 'messages',
        limiter: limiterMeta,
      });
    }

    for (const msg of messages) {
      if (!msg || typeof msg !== 'object') {
        if (slot) slot.release();
        return res.status(400).json({
          error: 'Invalid message item in array.',
          limiter: limiterMeta,
        });
      }
      const m = msg as { role?: unknown; content?: unknown };
      if (m.role !== 'user' && m.role !== 'assistant' && m.role !== 'system') {
        if (slot) slot.release();
        return res.status(400).json({
          error: 'Invalid message role.',
          limiter: limiterMeta,
        });
      }
      if (typeof m.content === 'string' && m.content.length > MAX_SINGLE_MESSAGE_CHARS) {
        if (slot) slot.release();
        return res.status(400).json({
          error: `Single message exceeds ${MAX_SINGLE_MESSAGE_CHARS} character limit.`,
          limiter: limiterMeta,
        });
      }
    }

    // Dry-run mode for Security Audit
    if (isDryRun) {
      if (slot) slot.release();
      const serverPrompt = getServerWorkspaceSystemPrompt(
        workspaceId,
        typeof userSystemSuffix === 'string' ? userSystemSuffix : undefined
      );
      return res.status(200).json({
        valid: true,
        workspaceId,
        provider: rawHeaderProvider,
        workspaceCount: 11,
        promptHash: computeWorkspacePromptHash(serverPrompt),
        limiter: limiterMeta,
      });
    }

    const composedSystemPrompt = getServerWorkspaceSystemPrompt(
      workspaceId,
      typeof userSystemSuffix === 'string' ? userSystemSuffix : undefined
    );

    const serverEndpoint =
      SERVER_PROVIDER_ENDPOINTS[rawHeaderProvider] ||
      SERVER_PROVIDER_ENDPOINTS.gemini;

    const built = buildProviderRequest({
      provider: rawHeaderProvider,
      modelId: typeof modelId === 'string' && modelId ? modelId : 'gemini-2.5-flash',
      endpointUrl: serverEndpoint,
      rawApiKey: headerApiKey,
      messages: messages as ChatMessage[],
      systemInstruction: composedSystemPrompt,
      creativity: typeof creativity === 'number' ? creativity : 0.7,
      replyLength: typeof replyLength === 'number' ? replyLength : 2048,
      thinkingLevel,
      topP: typeof topP === 'number' ? topP : undefined,
      frequencyPenalty:
        typeof frequencyPenalty === 'number' ? frequencyPenalty : undefined,
      presencePenalty:
        typeof presencePenalty === 'number' ? presencePenalty : undefined,
      seed: typeof seed === 'number' ? seed : undefined,
      optionalParamsJson:
        typeof optionalParamsJson === 'string' ? optionalParamsJson : undefined,
      responseModalities: Array.isArray(responseModalities)
        ? responseModalities.filter((m): m is string => typeof m === 'string')
        : undefined,
      tools: Array.isArray(tools) ? tools : undefined,
      stream: true,
    });

    const abortController = new AbortController();
    const timeoutId = setTimeout(() => abortController.abort(), 90_000);
    const onClientClose = () => {
      abortController.abort();
      if (slot) slot.release();
    };
    req.on('close', onClientClose);

    const upstreamHeaders: Record<string, string> = {
      ...built.headers,
      ...(rawHeaderProvider === 'gemini' ? { 'User-Agent': 'aistudio-build' } : {}),
    };

    let upstreamRes: globalThis.Response;
    try {
      upstreamRes = await fetch(built.targetUrl, {
        method: 'POST',
        headers: upstreamHeaders,
        body: JSON.stringify(built.payload),
        signal: abortController.signal,
      });
    } finally {
      clearTimeout(timeoutId);
    }

    const contentType = upstreamRes.headers.get('content-type') || '';

    if (contentType.includes('text/event-stream') && upstreamRes.body) {
      res.writeHead(upstreamRes.status, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        ...rateCheck.headers,
      });

      const reader = upstreamRes.body.getReader();

      req.on('close', () => {
        reader.cancel().catch(() => {});
        if (slot) slot.release();
      });

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          if (slot) slot.release();
          res.end();
          break;
        }
        if (value) {
          res.write(value);
        }
      }
      return;
    }

    const text = await upstreamRes.text();
    req.off('close', onClientClose);
    if (slot) slot.release();
    try {
      const parsed = text.trim() ? JSON.parse(text) : {};
      return res.status(upstreamRes.status).json(parsed);
    } catch {
      const trimmed = text.trim();
      const isHtml =
        /^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed);
      return res.status(upstreamRes.status).json({
        error: isHtml
          ? `Upstream provider returned an HTML page (HTTP ${upstreamRes.status}). Verify your model ID and API key.`
          : trimmed.slice(0, 300) || `HTTP ${upstreamRes.status} error from upstream provider.`,
      });
    }
  } catch (err: unknown) {
    if (slot) slot.release();
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return res.status(isAbort ? 504 : 502).json({
      error: isAbort
        ? 'Upstream provider request timed out or was cancelled.'
        : 'Workspace gateway failed to reach upstream provider.',
      limiter: limiterMeta,
    });
  }
});

// 2b. POST /api/byok-proxy (Strict Allowlisted HTTPS Fallback & Streaming Proxy)
app.post('/api/byok-proxy', async (req: Request, res: Response) => {
  if (!verifySameOrigin(req)) {
    return res.status(403).set('Cache-Control', 'no-store').json({
      ok: false,
      error: 'Cross-origin requests to /api/byok-proxy are forbidden.',
    });
  }

  const body = req.body || {};
  const isDryRun =
    req.headers['x-pebble-dry-run'] === '1' ||
    body.dryRunAudit === true ||
    body.dryRun === true;

  const headerObj = getReqHeaders(req);
  const clientIp = getClientIp({ headers: headerObj } as any);
  const rateCheck = checkRate('proxy', clientIp);
  const limiterMeta = {
    scope: 'proxy',
    limit: rateCheck.limit,
    remaining: rateCheck.remaining,
  };

  res.set({
    'Cache-Control': 'no-store',
    ...rateCheck.headers,
  });

  if (!rateCheck.allowed) {
    return res.status(429).json({
      ok: false,
      error: `Proxy rate limit exceeded. Try again in ${rateCheck.retryAfterSec}s.`,
      retryAfterSec: rateCheck.retryAfterSec,
      limiter: limiterMeta,
    });
  }

  const slot = isDryRun ? null : acquireSlot('proxy', clientIp);
  if (slot && !slot.acquired) {
    res.set(slot.headers);
    return res.status(slot.status).json({
      ok: false,
      error:
        slot.status === 503
          ? 'Server busy, please retry'
          : 'Too many concurrent proxy requests from this IP.',
      retryAfterSec: slot.retryAfterSec,
      limiter: limiterMeta,
    });
  }

  try {
    const targetCheck = validateByokProxyTarget(body.targetUrl);
    if (!targetCheck.allowed) {
      if (slot) slot.release();
      return res.status(targetCheck.status).json({
        ok: false,
        error: targetCheck.reason || 'Target URL rejected by allowlist.',
        limiter: limiterMeta,
      });
    }

    const methodCheck = validateByokProxyMethod(body.method);
    if (!methodCheck.valid) {
      if (slot) slot.release();
      return res.status(400).json({
        ok: false,
        error: methodCheck.reason || 'Invalid HTTP method.',
        limiter: limiterMeta,
      });
    }

    const { headers: sanitizedHeaders, forwardedHeaderKeys } =
      sanitizeProxyForwardHeaders(body.headers);

    if (isDryRun) {
      if (slot) slot.release();
      return res.status(200).json({
        ok: true,
        valid: true,
        dryRunVerified: true,
        allowedHost: targetCheck.hostname,
        method: methodCheck.method,
        forwardedHeaderKeys,
        limiter: limiterMeta,
      });
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 120_000);
    req.on('close', () => {
      controller.abort();
      if (slot) slot.release();
    });

    if (targetCheck.hostname === 'generativelanguage.googleapis.com') {
      sanitizedHeaders['User-Agent'] = 'aistudio-build';
    }

    const fetchInit: RequestInit = {
      method: methodCheck.method,
      headers: sanitizedHeaders,
      redirect: 'error',
      signal: controller.signal,
    };

    if (
      methodCheck.method !== 'GET' &&
      methodCheck.method !== 'HEAD' &&
      body.payload !== undefined
    ) {
      fetchInit.body =
        typeof body.payload === 'string'
          ? body.payload
          : JSON.stringify(body.payload);
      if (
        !Object.keys(sanitizedHeaders).some(
          (k) => k.toLowerCase() === 'content-type'
        )
      ) {
        (fetchInit.headers as Record<string, string>)['Content-Type'] =
          'application/json';
      }
    }

    let upstreamRes: globalThis.Response;
    try {
      upstreamRes = await fetch(String(body.targetUrl).trim(), fetchInit);
    } finally {
      clearTimeout(timeoutId);
    }

    const upstreamContentType = upstreamRes.headers.get('content-type') || '';

    if (
      (body.stream === true || upstreamContentType.includes('text/event-stream')) &&
      upstreamContentType.includes('text/event-stream') &&
      upstreamRes.body
    ) {
      res.writeHead(upstreamRes.status, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        ...rateCheck.headers,
      });

      const reader = upstreamRes.body.getReader();
      req.on('close', () => {
        reader.cancel().catch(() => {});
        if (slot) slot.release();
      });

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          if (slot) slot.release();
          res.end();
          break;
        }
        if (value) {
          res.write(value);
        }
      }
      return;
    }

    const rawText = await upstreamRes.text();
    let parsedData: unknown = rawText;
    try {
      parsedData = rawText ? JSON.parse(rawText) : {};
    } catch {
      parsedData = { raw: rawText };
    }

    if (slot) slot.release();
    return res.status(upstreamRes.ok ? 200 : upstreamRes.status).json({
      ok: upstreamRes.ok,
      status: upstreamRes.status,
      data: parsedData,
      limiter: limiterMeta,
    });
  } catch (err: unknown) {
    if (slot) slot.release();
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return res.status(isAbort ? 504 : 502).json({
      ok: false,
      error: isAbort
        ? 'Upstream provider request timed out or was cancelled.'
        : 'BYOK proxy failed to reach allowlisted upstream provider.',
      limiter: limiterMeta,
    });
  }
});

// 2c. POST /api/code-sandbox/compile (In-memory TypeScript/JSX/JS/JSON syntax & transpile verifier)
app.post('/api/code-sandbox/compile', async (req: Request, res: Response) => {
  if (!verifySameOrigin(req)) {
    return res.status(403).set('Cache-Control', 'no-store').json({
      ok: false,
      error: 'Cross-origin requests to /api/code-sandbox/compile are forbidden.',
    });
  }

  const headerObj = getReqHeaders(req);
  const clientIp = getClientIp({ headers: headerObj } as any);
  const rateCheck = checkRate('sandbox', clientIp);
  const limiterMeta = {
    scope: 'sandbox',
    limit: rateCheck.limit,
    remaining: rateCheck.remaining,
  };

  res.set({
    'Cache-Control': 'no-store',
    ...rateCheck.headers,
  });

  if (!rateCheck.allowed) {
    return res.status(429).json({
      ok: false,
      error: `Sandbox compile rate limit exceeded. Try again in ${rateCheck.retryAfterSec}s.`,
      retryAfterSec: rateCheck.retryAfterSec,
      limiter: limiterMeta,
    });
  }

  const result = await compileVirtualWorkspaceFiles(req.body?.files);
  if (result.error) {
    return res.status(400).json({
      ...result,
      limiter: limiterMeta,
    });
  }

  return res.status(200).json({
    ...result,
    limiter: limiterMeta,
  });
});

// 3. POST /api/byok-media
const MAX_MEDIA_PROXY_BYTES = 100 * 1024 * 1024; // 100MB

function validateMediaProxyTarget(rawUrl: string): {
  allowed: boolean;
  status: number;
  reason?: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { allowed: false, status: 400, reason: 'Malformed media targetUrl.' };
  }
  if (parsed.protocol !== 'https:') {
    return { allowed: false, status: 403, reason: 'Media proxy strictly requires HTTPS.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== 'generativelanguage.googleapis.com') {
    return {
      allowed: false,
      status: 403,
      reason: `Host "${host}" is not allowed on /api/byok-media. Only generativelanguage.googleapis.com is permitted.`,
    };
  }
  if (
    parsed.searchParams.has('key') ||
    parsed.searchParams.has('api_key') ||
    parsed.searchParams.has('apikey')
  ) {
    return {
      allowed: false,
      status: 400,
      reason: 'Query-string API keys (?key=...) are forbidden on /api/byok-media.',
    };
  }
  return { allowed: true, status: 200 };
}

app.post('/api/byok-media', async (req: Request, res: Response) => {
  if (!verifySameOrigin(req)) {
    return res.status(403).set('Cache-Control', 'no-store').json({
      error: 'Cross-origin requests to /api/byok-media are forbidden.',
    });
  }

  const isHeaderDryRun = req.headers['x-pebble-dry-run'] === '1';
  const headerObj = getReqHeaders(req);
  const clientIp = getClientIp({ headers: headerObj } as any);
  const rateCheck = checkRate('media', clientIp);
  const limiterMeta = {
    scope: 'media',
    limit: rateCheck.limit,
    remaining: rateCheck.remaining,
  };

  res.set({
    'Cache-Control': 'no-store',
    ...rateCheck.headers,
  });

  if (!rateCheck.allowed) {
    return res.status(429).json({
      error: `Media download rate limit exceeded. Try again in ${rateCheck.retryAfterSec}s.`,
      retryAfterSec: rateCheck.retryAfterSec,
      limiter: limiterMeta,
    });
  }

  const slot = isHeaderDryRun ? null : acquireSlot('media', clientIp);
  if (slot && !slot.acquired) {
    res.set(slot.headers);
    return res.status(slot.status).json({
      error:
        slot.status === 503
          ? 'Server busy, please retry'
          : 'Too many concurrent media downloads from this IP (max 2).',
      retryAfterSec: slot.retryAfterSec,
      limiter: limiterMeta,
    });
  }

  try {
    const payload = req.body || {};
    if (payload.dryRunAudit === true && slot) {
      slot.release();
    }

    if (isHeaderDryRun && !payload.targetUrl) {
      if (slot) slot.release();
      return res.status(200).json({
        ok: true,
        valid: true,
        limiter: limiterMeta,
      });
    }

    const { targetUrl, headers = {}, dryRunAudit, simulatedContentLength } = payload;
    if (!targetUrl || typeof targetUrl !== 'string') {
      if (slot) slot.release();
      return res.status(400).json({
        error: 'Missing or invalid targetUrl for media download.',
        limiter: limiterMeta,
      });
    }

    const targetCheck = validateMediaProxyTarget(targetUrl);
    if (!targetCheck.allowed) {
      if (slot) slot.release();
      return res.status(targetCheck.status).json({
        error: targetCheck.reason || 'Media target rejected.',
        limiter: limiterMeta,
      });
    }

    const apiKeyHeader =
      headers['x-goog-api-key'] ||
      headers['X-Goog-Api-Key'] ||
      headers['authorization']?.replace(/^Bearer\s+/i, '');

    if (!apiKeyHeader || typeof apiKeyHeader !== 'string') {
      if (slot) slot.release();
      return res.status(400).json({
        error: 'Missing x-goog-api-key header for media download.',
        limiter: limiterMeta,
      });
    }

    if (dryRunAudit === true || isHeaderDryRun) {
      if (slot) slot.release();
      if (
        typeof simulatedContentLength === 'number' &&
        simulatedContentLength > MAX_MEDIA_PROXY_BYTES
      ) {
        return res.status(413).json({
          error: `Media payload exceeds 100 MB cap (${simulatedContentLength} bytes > ${MAX_MEDIA_PROXY_BYTES} bytes).`,
          limiter: limiterMeta,
        });
      }

      res.set({
        'Content-Type': 'video/mp4',
        'X-Media-Proxy-Verified': 'true',
        'X-Forwarded-Header-Keys': 'x-goog-api-key',
      });
      return res.status(200).json({
        ok: true,
        valid: true,
        allowedHost: 'generativelanguage.googleapis.com',
        maxBytes: MAX_MEDIA_PROXY_BYTES,
        limiter: limiterMeta,
      });
    }

    const upstreamRes = await fetch(targetUrl, {
      method: 'GET',
      headers: {
        'x-goog-api-key': apiKeyHeader,
        Accept: 'video/mp4,video/*,audio/*,application/octet-stream,*/*',
      },
      signal: AbortSignal.timeout(5 * 60 * 1000),
    });

    if (!upstreamRes.ok) {
      if (slot) slot.release();
      const errText = await upstreamRes.text().catch(() => '');
      return res.status(upstreamRes.status).json({
        error: `Upstream media download failed with HTTP ${upstreamRes.status}.`,
        detail: errText.slice(0, 300),
        limiter: limiterMeta,
      });
    }

    const declaredLength = Number(upstreamRes.headers.get('content-length') || '0');
    if (declaredLength > MAX_MEDIA_PROXY_BYTES) {
      if (slot) slot.release();
      return res.status(413).json({
        error: 'Upstream media exceeds the 100 MB safety cap.',
        limiter: limiterMeta,
      });
    }

    const contentType = upstreamRes.headers.get('content-type') || 'video/mp4';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...rateCheck.headers,
    });

    if (upstreamRes.body) {
      const reader = upstreamRes.body.getReader();
      let bytesRead = 0;

      req.on('close', () => {
        if (slot) slot.release();
        reader.cancel().catch(() => {});
      });

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          if (slot) slot.release();
          res.end();
          break;
        }
        if (value) {
          bytesRead += value.byteLength;
          if (bytesRead > MAX_MEDIA_PROXY_BYTES) {
            if (slot) slot.release();
            reader.cancel().catch(() => {});
            res.destroy();
            break;
          }
          res.write(value);
        }
      }
    } else {
      if (slot) slot.release();
      res.end();
    }
  } catch (err: unknown) {
    if (slot) slot.release();
    return res.status(502).json({
      error: 'Failed to stream media from allowlisted provider.',
      limiter: limiterMeta,
    });
  }
});

// 4. POST /api/report-content
const ALLOWED_REPORT_CATEGORIES = [
  'Harmful or dangerous',
  'Sexual content',
  'Hateful or harassing',
  'Misleading or false',
  'Other',
  'harmful_unsafe',
  'sexual_content',
  'hate_harassment',
  'inaccurate',
  'other',
];

app.post('/api/report-content', (req: Request, res: Response) => {
  if (!verifySameOrigin(req)) {
    return res.status(403).set('Cache-Control', 'no-store').json({
      valid: false,
      error: 'Cross-origin requests are not permitted.',
    });
  }

  const isDryRun = req.headers['x-pebble-dry-run'] === '1';
  const headerObj = getReqHeaders(req);
  const clientIp = getClientIp({ headers: headerObj } as any);
  const rateResult = checkRate('report', clientIp);
  const limiterMeta = {
    scope: 'report',
    limit: rateResult.limit,
    remaining: rateResult.remaining,
  };

  res.set({
    'Cache-Control': 'no-store',
    ...rateResult.headers,
  });

  if (!rateResult.allowed) {
    return res.status(429).json({
      valid: false,
      error: `Rate limit exceeded. Try again in ${rateResult.retryAfterSec}s.`,
      retryAfterSec: rateResult.retryAfterSec,
      limiter: limiterMeta,
    });
  }

  const slot = isDryRun ? null : acquireSlot('report', clientIp);
  if (slot && !slot.acquired) {
    res.set(slot.headers);
    return res.status(slot.status).json({
      valid: false,
      error:
        slot.status === 503
          ? 'Server busy, please retry'
          : 'Too many concurrent report submissions.',
      retryAfterSec: slot.retryAfterSec,
      limiter: limiterMeta,
    });
  }

  try {
    const rawBody = req.body || {};
    const bodySizeBytes = Buffer.byteLength(JSON.stringify(rawBody), 'utf8');
    if (bodySizeBytes > 4096) {
      if (slot) slot.release();
      return res.status(413).json({
        valid: false,
        error: 'Report payload exceeds the 4KB limit.',
        limiter: limiterMeta,
      });
    }

    const rawCategory = typeof rawBody.category === 'string' ? rawBody.category : '';
    if (!ALLOWED_REPORT_CATEGORIES.includes(rawCategory)) {
      if (slot) slot.release();
      return res.status(400).json({
        valid: false,
        reason: 'Invalid report category.',
        error: 'Invalid report category.',
        limiter: limiterMeta,
      });
    }

    if (slot) slot.release();
    return res.status(200).json({
      ok: true,
      valid: true,
      reason: isDryRun ? 'Report payload passed all validation gates.' : undefined,
      limiter: limiterMeta,
    });
  } catch {
    if (slot) slot.release();
    return res.status(400).json({
      valid: false,
      error: 'Invalid request body.',
      limiter: limiterMeta,
    });
  }
});

// 5. GitHub OAuth Popup Endpoints (/api/github/auth/url & /auth/github/callback)
function getGitHubRedirectUri(req: Request): { redirectUri: string; callerOrigin: string } {
  const validatedClientOrigin = validateOAuthOrigin(
    typeof req.query.origin === 'string' ? req.query.origin : undefined,
    process.env.APP_URL
  );
  const fallbackOrigin = (process.env.APP_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
  const callerOrigin = validatedClientOrigin || fallbackOrigin;
  const base = (process.env.APP_URL || callerOrigin).replace(/\/+$/, '');
  return {
    redirectUri: `${base}/auth/github/callback`,
    callerOrigin,
  };
}

function renderOAuthPopupHtml(params: {
  title: string;
  message: string;
  postMessagePayload: Record<string, unknown>;
  targetOrigin: string;
  fallbackRedirectHome?: boolean;
}): string {
  const safeTitle = escapeHtml(params.title);
  const safeMessage = escapeHtml(params.message);
  const payloadJson = JSON.stringify(params.postMessagePayload).replace(/</g, '\\u003c');
  const originJson = JSON.stringify(params.targetOrigin).replace(/</g, '\\u003c');
  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>${safeTitle}</title></head>
  <body style="font-family: system-ui, sans-serif; background: #241B17; color: #FFF4EC; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0;">
    <script>
      if (window.opener) {
        window.opener.postMessage(${payloadJson}, ${originJson});
        window.close();
      }${params.fallbackRedirectHome ? " else { window.location.href = '/'; }" : ''}
    </script>
    <p>${safeMessage}</p>
  </body>
</html>`;
}

app.get('/api/github/auth/url', (req: Request, res: Response) => {
  const clientId = (process.env.GITHUB_CLIENT_ID || process.env.CLIENT_ID || '').trim();
  const { redirectUri, callerOrigin } = getGitHubRedirectUri(req);

  res.set('Cache-Control', 'no-store');

  if (!clientId) {
    return res.status(200).json({
      configured: false,
      redirectUri,
      message:
        'GITHUB_CLIENT_ID is not set in environment variables. Configure your GitHub OAuth App or sign in directly with a GitHub Personal Access Token.',
    });
  }

  const state = githubOAuthStates.create(callerOrigin);
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: 'repo read:user',
    state,
  });

  const authUrl = `https://github.com/login/oauth/authorize?${params.toString()}`;
  return res.status(200).json({
    configured: true,
    url: authUrl,
    redirectUri,
  });
});

const handleGitHubOAuthCallback = async (req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const stateParam = typeof req.query.state === 'string' ? req.query.state : '';
  const errorParam = typeof req.query.error === 'string' ? req.query.error : '';

  const consumedState = githubOAuthStates.consume(stateParam);
  const targetOrigin =
    consumedState?.origin ||
    (process.env.APP_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');

  if (!consumedState) {
    return res.status(400).send(
      renderOAuthPopupHtml({
        title: 'GitHub Auth Rejected',
        message: 'Invalid or expired OAuth state parameter. Please restart sign-in.',
        postMessagePayload: {
          type: 'OAUTH_AUTH_ERROR',
          error: 'Invalid or expired OAuth state parameter.',
        },
        targetOrigin,
      })
    );
  }

  if (errorParam || !code) {
    const errMsg = errorParam || 'Missing authorization code';
    return res.status(200).send(
      renderOAuthPopupHtml({
        title: 'GitHub Auth Cancelled',
        message: 'GitHub authorization was cancelled. You may close this window.',
        postMessagePayload: { type: 'OAUTH_AUTH_ERROR', error: errMsg },
        targetOrigin,
      })
    );
  }

  const clientId = (process.env.GITHUB_CLIENT_ID || process.env.CLIENT_ID || '').trim();
  const clientSecret = (
    process.env.GITHUB_CLIENT_SECRET ||
    process.env.CLIENT_SECRET ||
    ''
  ).trim();

  if (!clientId || !clientSecret) {
    return res.status(200).send(
      renderOAuthPopupHtml({
        title: 'GitHub OAuth Not Configured',
        message: 'Missing GITHUB_CLIENT_ID or GITHUB_CLIENT_SECRET on server.',
        postMessagePayload: {
          type: 'OAUTH_AUTH_ERROR',
          error: 'Missing GITHUB_CLIENT_ID or GITHUB_CLIENT_SECRET on server.',
        },
        targetOrigin,
      })
    );
  }

  try {
    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
      }),
    });

    const tokenData = (await tokenRes.json()) as {
      access_token?: string;
      error?: string;
      error_description?: string;
    };

    if (!tokenData.access_token) {
      const msg =
        tokenData.error_description ||
        tokenData.error ||
        'Failed to exchange GitHub OAuth code for token.';
      return res.status(200).send(
        renderOAuthPopupHtml({
          title: 'GitHub Auth Error',
          message: msg,
          postMessagePayload: { type: 'OAUTH_AUTH_ERROR', error: msg },
          targetOrigin,
        })
      );
    }

    return res.status(200).send(
      renderOAuthPopupHtml({
        title: 'GitHub Connected',
        message: 'GitHub authentication successful. This window will close automatically.',
        postMessagePayload: {
          type: 'OAUTH_AUTH_SUCCESS',
          provider: 'github',
          accessToken: tokenData.access_token,
        },
        targetOrigin,
        fallbackRedirectHome: true,
      })
    );
  } catch {
    return res.status(200).send(
      renderOAuthPopupHtml({
        title: 'GitHub Auth Error',
        message: 'Network error while exchanging GitHub OAuth code.',
        postMessagePayload: {
          type: 'OAUTH_AUTH_ERROR',
          error: 'Network error while exchanging GitHub OAuth code.',
        },
        targetOrigin,
      })
    );
  }
};

app.get(['/auth/github/callback', '/auth/github/callback/'], handleGitHubOAuthCallback);

const ISOLATED_PREVIEW_CSP = [
  "default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'",
  "connect-src 'none'",
  "img-src data: blob:",
  "font-src https://fonts.gstatic.com data:",
  "object-src 'none'",
  "form-action 'none'",
].join('; ');

const ISOLATED_PREVIEW_HOST_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="${ISOLATED_PREVIEW_CSP}" />
  <title>Pebble Isolated Sandbox</title>
</head>
<body>
  <script>
    (function () {
      var params = new URLSearchParams(window.location.search);
      var channel = params.get('channel') || '';
      var rendered = false;
      window.addEventListener('message', function (ev) {
        var data = ev && ev.data;
        if (!data || data.type !== 'PEBBLE_PREVIEW_RENDER') return;
        if (channel && data.channel !== channel) return;
        if (typeof data.html !== 'string' || rendered) return;
        rendered = true;
        document.open();
        document.write(data.html);
        document.close();
      });
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'PEBBLE_PREVIEW_READY', channel: channel }, '*');
      }
    })();
  </script>
</body>
</html>`;

app.get(['/preview', '/preview/'], (_req: Request, res: Response) => {
  res
    .status(200)
    .set({
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': ISOLATED_PREVIEW_CSP,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    })
    .send(ISOLATED_PREVIEW_HOST_HTML);
});

function buildPublicRouteNoscriptMarkup(pathname: string): string {
  const appName = escapeHtml(
    process.env.VITE_APP_NAME || 'Pebble: Warm Apricot BYOK AI Studio'
  );
  if (pathname === '/privacy') {
    return `<noscript><main><h1>${appName} - Privacy Policy</h1><p>Bring-Your-Own-Key local storage with optional zero-knowledge encrypted Google Cloud Sync.</p><nav><a href="/terms">Terms of Service</a> <a href="/account/delete">Delete Account</a> <a href="/">Open App</a></nav></main></noscript>`;
  }
  if (pathname === '/terms') {
    return `<noscript><main><h1>${appName} - Terms of Service</h1><p>Terms governing use of ${appName} and optional cloud sync accounts.</p><nav><a href="/privacy">Privacy Policy</a> <a href="/account/delete">Delete Account</a> <a href="/">Open App</a></nav></main></noscript>`;
  }
  if (pathname === '/account/delete') {
    return `<noscript><main><h1>${appName} - Delete Account</h1><p>Permanently erase optional cloud sync data and Google authentication link.</p><nav><a href="/privacy">Privacy Policy</a> <a href="/terms">Terms of Service</a> <a href="/">Open App</a></nav></main></noscript>`;
  }
  return '';
}

const STATIC_ASSET_EXT_RE = /\.(map|js|mjs|cjs|css|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|json)$/i;

// Vite middleware or production static files with per-request CSP nonces
async function startServer() {
  // Ensure any unmatched /api/* route always returns JSON rather than falling through to index.html
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ ok: false, error: 'API route not found.' });
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });
    app.use(vite.middlewares);

    app.use('*', async (req: Request, res: Response, next) => {
      if (
        (req.method !== 'GET' && req.method !== 'HEAD') ||
        req.originalUrl.startsWith('/api/')
      ) {
        return next();
      }
      const rawPath = req.originalUrl.split('?')[0].replace(/\/+$/, '') || '/';
      if (STATIC_ASSET_EXT_RE.test(rawPath)) {
        return res.status(404).end();
      }
      try {
        const nonce = crypto.randomBytes(16).toString('base64');
        res.status(200).set({
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Security-Policy': createPerRequestCsp(nonce, false),
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
        });

        if (req.method === 'HEAD') {
          return res.end();
        }

        const templatePath = path.resolve(__dirname, 'index.html');
        let html = await fs.readFile(templatePath, 'utf8');
        html = await vite.transformIndexHtml(req.originalUrl, html);

        const noscriptMarkup = buildPublicRouteNoscriptMarkup(rawPath);
        if (noscriptMarkup) {
          html = html.replace('<div id="root"></div>', `<div id="root"></div>${noscriptMarkup}`);
        }

        html = injectNonceIntoHtml(html, nonce);
        return res.send(html);
      } catch (err) {
        vite.ssrFixStacktrace(err as Error);
        next(err);
      }
    });
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const prodTemplate = await fs.readFile(path.resolve(distPath, 'index.html'), 'utf8');
    app.use(express.static(distPath, { index: false }));

    app.get('*', (req: Request, res: Response) => {
      const rawPath = req.originalUrl.split('?')[0].replace(/\/+$/, '') || '/';
      if (STATIC_ASSET_EXT_RE.test(rawPath)) {
        return res.status(404).end();
      }
      const nonce = crypto.randomBytes(16).toString('base64');
      let html = prodTemplate;
      const noscriptMarkup = buildPublicRouteNoscriptMarkup(rawPath);
      if (noscriptMarkup) {
        html = html.replace('<div id="root"></div>', `<div id="root"></div>${noscriptMarkup}`);
      }
      html = injectNonceIntoHtml(html, nonce);

      res
        .status(200)
        .set({
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Security-Policy': createPerRequestCsp(nonce, true),
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
          'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
        })
        .send(html);
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Pebble Studio server running at http://localhost:${PORT}`);
  });
}

startServer();
