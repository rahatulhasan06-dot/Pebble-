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
  validateUniversalHttpsTarget,
  verifyPublicHostDns,
  sanitizeUniversalForwardHeaders,
  validateOAuthOrigin,
  OAuthStateStore,
  escapeHtml,
  createPerRequestCsp,
  injectNonceIntoHtml,
} from './src/lib/server/byok-proxy-guard';
import { compileVirtualWorkspaceFiles } from './src/lib/server/code-sandbox-compiler';
import {
  serverVirtualKeyVault,
  VirtualKeyConnectionPublic,
} from './src/lib/server/virtual-key-vault';
import { buildProviderRequest } from './src/lib/api-adapters';
import { detectApiFormat } from './src/lib/universal-provider';
import { ProviderType, ChatMessage } from './src/lib/types';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const githubOAuthStates = new OAuthStateStore();
void serverVirtualKeyVault.loadFromDiskIfPresent();

export interface PebbleRelayRuntimeDeps {
  fetchImpl?: typeof fetch;
  verifyDnsImpl?: typeof verifyPublicHostDns;
  relayHeaderTimeoutMs?: number;
  relayIdleTimeoutMs?: number;
}

const activeRuntimeDeps: PebbleRelayRuntimeDeps = {};

export function configureServerRuntimeDeps(deps: PebbleRelayRuntimeDeps): void {
  Object.assign(activeRuntimeDeps, deps);
}

export function resetServerRuntimeDeps(): void {
  delete activeRuntimeDeps.fetchImpl;
  delete activeRuntimeDeps.verifyDnsImpl;
  delete activeRuntimeDeps.relayHeaderTimeoutMs;
  delete activeRuntimeDeps.relayIdleTimeoutMs;
}

const app = express();
const PORT = Number(process.env.PORT || 3000);

// Parse JSON bodies with up to 16MB limit to accommodate multimodal base64 payloads
app.use(express.json({ limit: '16mb' }));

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
    port: PORT,
    relayReady: true,
    relayOperational: true,
    relayPath: '/api/ai-relay',
    routes: [
      '/api/health',
      '/api/ai-relay',
      '/api/v1/providers',
      '/api/v1/connections',
      '/api/v1/connections/:id/validate',
      '/api/v1/ai/chat',
      '/api/workspace-gateway',
      '/api/byok-proxy',
      '/api/byok-media',
      '/api/code-sandbox/compile',
      '/api/report-content',
    ],
    features: {
      universalAiRelay: true,
      topology3VirtualKeyVault: true,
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
    let slotReleased = false;
    const releaseSlotOnce = () => {
      if (!slotReleased && slot) {
        slotReleased = true;
        slot.release();
      }
    };
    const onClientClose = () => {
      if (!res.writableEnded) {
        abortController.abort();
        releaseSlotOnce();
      }
    };
    res.on('close', onClientClose);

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
      res.flushHeaders?.();

      const reader = upstreamRes.body.getReader();
      const onStreamClose = () => {
        if (!res.writableEnded) {
          reader.cancel().catch(() => {});
          releaseSlotOnce();
        }
      };
      res.on('close', onStreamClose);

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            res.end();
            break;
          }
          if (value) {
            res.write(value);
          }
        }
      } finally {
        res.off('close', onClientClose);
        res.off('close', onStreamClose);
        releaseSlotOnce();
      }
      return;
    }

    const text = await upstreamRes.text();
    res.off('close', onClientClose);
    releaseSlotOnce();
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
    let slotReleased = false;
    const releaseSlotOnce = () => {
      if (!slotReleased && slot) {
        slotReleased = true;
        slot.release();
      }
    };
    const onClientClose = () => {
      if (!res.writableEnded) {
        controller.abort();
        releaseSlotOnce();
      }
    };
    res.on('close', onClientClose);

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
      upstreamContentType.toLowerCase().includes('text/event-stream') &&
      upstreamRes.body
    ) {
      res.writeHead(upstreamRes.status, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        ...rateCheck.headers,
      });
      res.flushHeaders?.();

      const reader = upstreamRes.body.getReader();
      const onStreamClose = () => {
        if (!res.writableEnded) {
          reader.cancel().catch(() => {});
          releaseSlotOnce();
        }
      };
      res.on('close', onStreamClose);

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            res.end();
            break;
          }
          if (value) {
            res.write(value);
          }
        }
      } finally {
        res.off('close', onClientClose);
        res.off('close', onStreamClose);
        releaseSlotOnce();
      }
      return;
    }

    const rawText = await upstreamRes.text();
    res.off('close', onClientClose);
    let parsedData: unknown = rawText;
    try {
      parsedData = rawText ? JSON.parse(rawText) : {};
    } catch {
      parsedData = { raw: rawText };
    }

    releaseSlotOnce();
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

// 2b-ii. POST /api/ai-relay (Universal Public-HTTPS AI API Relay with DNS SSRF Guard & SSE Streaming)
app.post('/api/ai-relay', async (req: Request, res: Response) => {
  if (!verifySameOrigin(req)) {
    return res.status(403).set('Cache-Control', 'no-store').json({
      ok: false,
      error: 'Cross-origin requests to /api/ai-relay are forbidden.',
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
      error: `Relay rate limit exceeded. Try again in ${rateCheck.retryAfterSec}s.`,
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
          : 'Too many concurrent AI requests from this IP.',
      errorOrigin: 'relay_concurrency_limit',
      retryAfterSec: slot.retryAfterSec,
      limiter: limiterMeta,
    });
  }

  let slotReleased = false;
  const releaseSlotOnce = () => {
    if (!slotReleased && slot) {
      slotReleased = true;
      slot.release();
    }
  };

  try {
    const targetCheck = validateUniversalHttpsTarget(body.targetUrl);
    if (!targetCheck.allowed || !targetCheck.hostname) {
      releaseSlotOnce();
      return res.status(targetCheck.status).json({
        ok: false,
        error: targetCheck.reason || 'Target URL rejected.',
        errorOrigin: 'invalid_endpoint',
        limiter: limiterMeta,
      });
    }

    const methodCheck = validateByokProxyMethod(body.method);
    if (!methodCheck.valid) {
      releaseSlotOnce();
      return res.status(400).json({
        ok: false,
        error: methodCheck.reason || 'Invalid HTTP method.',
        errorOrigin: 'invalid_method',
        limiter: limiterMeta,
      });
    }

    let rawHeadersInput: Record<string, string> =
      body.headers && typeof body.headers === 'object' && !Array.isArray(body.headers)
        ? { ...(body.headers as Record<string, string>) }
        : {};

    // Topology 3: If connectionId is provided, unwrap the per-record DEK from the server-side vault
    // strictly for the authenticated userId and inject the provider auth header in memory.
    if (typeof body.connectionId === 'string' && body.connectionId.trim().length > 0) {
      const callerUserId = String(
        body.userId || req.headers['x-pebble-user-id'] || ''
      ).trim();
      if (!callerUserId) {
        releaseSlotOnce();
        return res.status(401).json({
          ok: false,
          error: 'Authentication required: userId is required to resolve a Topology 3 virtual key connectionId.',
          errorOrigin: 'upstream_auth',
          limiter: limiterMeta,
        });
      }

      try {
        const material = serverVirtualKeyVault.resolveDecryptedConnection(
          body.connectionId.trim(),
          callerUserId
        );
        const wireFmt = detectApiFormat(
          String(body.targetUrl),
          material.apiFormat,
          material.provider
        );
        if (material.rawApiKey) {
          if (wireFmt === 'gemini') {
            rawHeadersInput['x-goog-api-key'] = material.rawApiKey;
          } else if (wireFmt === 'anthropic') {
            rawHeadersInput['x-api-key'] = material.rawApiKey;
            if (!rawHeadersInput['anthropic-version']) {
              rawHeadersInput['anthropic-version'] = '2023-06-01';
            }
          } else {
            rawHeadersInput['Authorization'] = `Bearer ${material.rawApiKey}`;
          }
        }
        if (material.customHeadersJson) {
          try {
            const parsedCustom = JSON.parse(material.customHeadersJson);
            if (parsedCustom && typeof parsedCustom === 'object' && !Array.isArray(parsedCustom)) {
              Object.assign(rawHeadersInput, parsedCustom);
            }
          } catch {
            // ignore malformed custom headers
          }
        }
      } catch (vaultErr: any) {
        releaseSlotOnce();
        const errStatus = typeof vaultErr?.statusCode === 'number' ? vaultErr.statusCode : 403;
        return res.status(errStatus).json({
          ok: false,
          error:
            vaultErr instanceof Error
              ? vaultErr.message
              : 'Failed to resolve virtual key connectionId from server vault.',
          errorOrigin: 'upstream_auth',
          limiter: limiterMeta,
        });
      }
    }

    const { headers: sanitizedHeaders, forwardedHeaderKeys } =
      sanitizeUniversalForwardHeaders(rawHeadersInput);

    if (isDryRun) {
      releaseSlotOnce();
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

    const dnsVerifier = activeRuntimeDeps.verifyDnsImpl || verifyPublicHostDns;
    const dnsCheck = await dnsVerifier(targetCheck.hostname);
    if (!dnsCheck.allowed) {
      releaseSlotOnce();
      const isDnsResolutionError =
        (dnsCheck.reason || '').toLowerCase().includes('dns') ||
        (dnsCheck.reason || '').toLowerCase().includes('resolve');
      return res.status(isDnsResolutionError ? 502 : 403).json({
        ok: false,
        error: dnsCheck.reason || 'Target host failed public DNS verification.',
        errorOrigin: isDnsResolutionError ? 'dns_error' : 'private_network_blocked',
        limiter: limiterMeta,
      });
    }

    const controller = new AbortController();
    const headerTimeoutMs =
      activeRuntimeDeps.relayHeaderTimeoutMs ??
      (body.stream === true ? 60_000 : 90_000);
    const idleTimeoutMs = activeRuntimeDeps.relayIdleTimeoutMs ?? 65_000;
    const timeoutId = setTimeout(() => controller.abort(), headerTimeoutMs);
    const onClientClose = () => {
      if (!res.writableEnded) {
        controller.abort();
        releaseSlotOnce();
      }
    };
    res.on('close', onClientClose);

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

    const fetchFn = activeRuntimeDeps.fetchImpl || fetch;
    let upstreamRes: globalThis.Response;
    try {
      upstreamRes = await fetchFn(String(body.targetUrl).trim(), fetchInit);
    } finally {
      clearTimeout(timeoutId);
    }

    // Preserve relevant diagnostic/rate-limit upstream headers without leaking cookies
    const preservedUpstreamHeaders: Record<string, string> = {};
    for (const hName of [
      'retry-after',
      'x-request-id',
      'x-ratelimit-limit-requests',
      'x-ratelimit-remaining-requests',
      'x-ratelimit-reset-requests',
    ]) {
      const val = upstreamRes.headers.get(hName);
      if (val) preservedUpstreamHeaders[hName] = val;
    }

    const upstreamContentType = upstreamRes.headers.get('content-type') || '';
    const normalizedUpstreamCt = upstreamContentType.toLowerCase();
    const shouldStreamSse =
      upstreamRes.ok &&
      Boolean(upstreamRes.body) &&
      (normalizedUpstreamCt.includes('text/event-stream') ||
        (body.stream === true &&
          !normalizedUpstreamCt.includes('application/json') &&
          !normalizedUpstreamCt.includes('text/html')));

    if (shouldStreamSse && upstreamRes.body) {
      res.writeHead(upstreamRes.status, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        ...rateCheck.headers,
        ...preservedUpstreamHeaders,
      });
      res.flushHeaders?.();

      const reader = upstreamRes.body.getReader();
      let idleTimer: ReturnType<typeof setTimeout> | null = null;
      const resetIdleTimer = () => {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          reader.cancel().catch(() => {});
          controller.abort();
        }, idleTimeoutMs);
      };
      const onStreamClose = () => {
        if (!res.writableEnded) {
          if (idleTimer) clearTimeout(idleTimer);
          reader.cancel().catch(() => {});
          releaseSlotOnce();
        }
      };
      res.on('close', onStreamClose);
      resetIdleTimer();

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            res.end();
            break;
          }
          if (value) {
            resetIdleTimer();
            res.write(value);
          }
        }
      } finally {
        if (idleTimer) clearTimeout(idleTimer);
        res.off('close', onClientClose);
        res.off('close', onStreamClose);
        releaseSlotOnce();
      }
      return;
    }

    const rawText = await upstreamRes.text();
    res.off('close', onClientClose);
    const trimmed = rawText.trim();
    const isHtml =
      normalizedUpstreamCt.includes('text/html') ||
      /^<!doctype\s+html/i.test(trimmed) ||
      /^<html[\s>]/i.test(trimmed);

    if (isHtml) {
      releaseSlotOnce();
      const responseStatus = upstreamRes.status >= 400 ? upstreamRes.status : 502;
      return res
        .status(responseStatus)
        .set(preservedUpstreamHeaders)
        .json({
          ok: false,
          status: upstreamRes.status,
          errorOrigin: 'upstream_html',
          upstreamContentType,
          error: `Upstream endpoint returned an HTML page (HTTP ${upstreamRes.status}). Check that your Base URL points to the API path (e.g. /v1).`,
          data: {
            error: `Upstream endpoint returned an HTML page (HTTP ${upstreamRes.status}). Check that your Base URL points to the API path (e.g. /v1).`,
          },
          limiter: limiterMeta,
        });
    }

    let parsedData: unknown = {};
    let malformedJson = false;
    if (trimmed) {
      try {
        parsedData = JSON.parse(trimmed);
      } catch {
        malformedJson = normalizedUpstreamCt.includes('application/json');
        parsedData = { raw: rawText };
      }
    }

    const classifyUpstreamOrigin = (): string | undefined => {
      if (upstreamRes.ok && !malformedJson) return undefined;
      if (malformedJson) return 'malformed_json';
      if (upstreamRes.status === 401 || upstreamRes.status === 403) return 'upstream_auth';
      if (upstreamRes.status === 429) return 'upstream_rate_limit';
      if (upstreamRes.status === 404) return 'upstream_not_found';
      if (upstreamRes.status >= 500) return 'upstream_server';
      return 'upstream_client_error';
    };

    const errorOrigin = classifyUpstreamOrigin();
    const effectiveOk = upstreamRes.ok && !malformedJson;
    releaseSlotOnce();
    return res
      .status(effectiveOk ? 200 : malformedJson ? 502 : upstreamRes.status)
      .set(preservedUpstreamHeaders)
      .json({
        ok: effectiveOk,
        status: upstreamRes.status,
        upstreamContentType,
        ...(errorOrigin ? { errorOrigin } : {}),
        ...(malformedJson
          ? { error: `Upstream API returned malformed JSON (HTTP ${upstreamRes.status}).` }
          : {}),
        data: parsedData,
        limiter: limiterMeta,
      });
  } catch (err: unknown) {
    releaseSlotOnce();
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return res.status(isAbort ? 504 : 502).json({
      ok: false,
      errorOrigin: isAbort ? 'timeout' : 'network_error',
      error: isAbort
        ? 'Upstream API request timed out or was cancelled.'
        : 'Server relay could not reach the upstream API endpoint. Check the endpoint URL and try again.',
      limiter: limiterMeta,
    });
  }
});

// 2b-iii. Topology 3 — Vault-Backed Virtual Key Gateway APIs (/api/v1/*)
function resolveCallerUserId(req: Request): string {
  const fromHeader = req.headers['x-pebble-user-id'];
  const headerVal = Array.isArray(fromHeader) ? fromHeader[0] : fromHeader;
  const fromQuery = typeof req.query.userId === 'string' ? req.query.userId : '';
  const fromBody =
    req.body && typeof req.body.userId === 'string' ? req.body.userId : '';
  return String(headerVal || fromBody || fromQuery || '').trim();
}

app.get('/api/v1/providers', (req: Request, res: Response) => {
  const headerObj = getReqHeaders(req);
  const ip = getClientIp({ headers: headerObj } as any);
  const rate = checkRate('proxy', ip);
  res.set({ 'Cache-Control': 'no-store', ...rate.headers });
  if (!rate.allowed) {
    return res.status(429).json({
      ok: false,
      error: 'Rate limit exceeded.',
      retryAfterSec: rate.retryAfterSec,
    });
  }

  return res.status(200).json({
    ok: true,
    topology: 'topology_3_vault_backed_virtual_key_gateway',
    providers: [
      {
        id: 'gemini',
        name: 'Google Gemini',
        defaultEndpoint: 'https://generativelanguage.googleapis.com/v1beta/models',
        authHeader: 'x-goog-api-key',
      },
      {
        id: 'openai',
        name: 'OpenAI',
        defaultEndpoint: 'https://api.openai.com/v1/chat/completions',
        authHeader: 'Authorization: Bearer',
      },
      {
        id: 'anthropic',
        name: 'Anthropic',
        defaultEndpoint: 'https://api.anthropic.com/v1/messages',
        authHeader: 'x-api-key',
      },
      {
        id: 'openrouter',
        name: 'OpenRouter',
        defaultEndpoint: 'https://openrouter.ai/api/v1/chat/completions',
        authHeader: 'Authorization: Bearer',
      },
      {
        id: 'custom',
        name: 'OpenAI-Compatible Custom HTTPS',
        defaultEndpoint: 'https://api.openai.com/v1/chat/completions',
        authHeader: 'Authorization: Bearer',
      },
    ],
  });
});

app.get('/api/v1/connections', (req: Request, res: Response) => {
  if (!verifySameOrigin(req)) {
    return res.status(403).set('Cache-Control', 'no-store').json({
      ok: false,
      error: 'Cross-origin requests to /api/v1/connections are forbidden.',
    });
  }

  const headerObj = getReqHeaders(req);
  const ip = getClientIp({ headers: headerObj } as any);
  const rate = checkRate('proxy', ip);
  res.set({ 'Cache-Control': 'no-store', ...rate.headers });
  if (!rate.allowed) {
    return res.status(429).json({
      ok: false,
      error: 'Rate limit exceeded.',
      retryAfterSec: rate.retryAfterSec,
    });
  }

  const userId = resolveCallerUserId(req);
  if (!userId) {
    return res.status(401).json({
      ok: false,
      error: 'Sign in with your account (userId required) to list Topology 3 virtual key connections.',
    });
  }

  const connections: VirtualKeyConnectionPublic[] =
    serverVirtualKeyVault.listConnectionsForUser(userId);
  return res.status(200).json({
    ok: true,
    connections,
  });
});

app.post('/api/v1/connections', async (req: Request, res: Response) => {
  if (!verifySameOrigin(req)) {
    return res.status(403).set('Cache-Control', 'no-store').json({
      ok: false,
      error: 'Cross-origin requests to /api/v1/connections are forbidden.',
    });
  }

  const headerObj = getReqHeaders(req);
  const ip = getClientIp({ headers: headerObj } as any);
  const rate = checkRate('proxy', ip);
  res.set({ 'Cache-Control': 'no-store', ...rate.headers });
  if (!rate.allowed) {
    return res.status(429).json({
      ok: false,
      error: 'Rate limit exceeded.',
      retryAfterSec: rate.retryAfterSec,
    });
  }

  const userId = resolveCallerUserId(req);
  if (!userId) {
    return res.status(401).json({
      ok: false,
      error: 'Sign in with your account (userId required) to create a Topology 3 virtual key connection.',
    });
  }

  const body = req.body || {};
  const rawApiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
  const customHeadersJson =
    typeof body.customHeadersJson === 'string' ? body.customHeadersJson.trim() : undefined;
  if (!rawApiKey && !customHeadersJson) {
    return res.status(400).json({
      ok: false,
      error: 'An API key (or custom auth headers) is required to create a virtual key connection.',
    });
  }

  const endpointUrl =
    typeof body.endpointUrl === 'string' && body.endpointUrl.trim()
      ? body.endpointUrl.trim()
      : 'https://generativelanguage.googleapis.com/v1beta/models';

  const targetCheck = validateUniversalHttpsTarget(endpointUrl);
  if (!targetCheck.allowed) {
    return res.status(targetCheck.status).json({
      ok: false,
      error:
        targetCheck.reason ||
        'Topology 3 Server Vault connections require a valid public HTTPS endpoint URL.',
      errorOrigin: 'invalid_endpoint',
    });
  }

  const provider: ProviderType = ALLOWED_PROVIDERS.has(body.provider)
    ? body.provider
    : 'gemini';
  const defaultModel =
    typeof body.defaultModel === 'string' && body.defaultModel.trim()
      ? body.defaultModel.trim()
      : 'gemini-2.5-flash';
  const label =
    typeof body.label === 'string' && body.label.trim()
      ? body.label.trim()
      : defaultModel;

  try {
    const created = await serverVirtualKeyVault.createOrReplaceConnection({
      connectionId:
        typeof body.connectionId === 'string' ? body.connectionId.trim() : undefined,
      userId,
      provider,
      apiFormat: body.apiFormat,
      label,
      defaultModel,
      endpointUrl,
      rawApiKey,
      customHeadersJson,
      status: body.status === 'connected' ? 'connected' : 'untested',
    });

    return res.status(201).json({
      ok: true,
      connection: created,
    });
  } catch (err: any) {
    const status = err?.message?.includes('Cross-tenant') ? 403 : 400;
    return res.status(status).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to store virtual key connection.',
    });
  }
});

app.post('/api/v1/connections/:id/validate', async (req: Request, res: Response) => {
  if (!verifySameOrigin(req)) {
    return res.status(403).set('Cache-Control', 'no-store').json({
      ok: false,
      error: 'Cross-origin requests are forbidden.',
    });
  }

  const headerObj = getReqHeaders(req);
  const ip = getClientIp({ headers: headerObj } as any);
  const rate = checkRate('proxy', ip);
  res.set({ 'Cache-Control': 'no-store', ...rate.headers });
  if (!rate.allowed) {
    return res.status(429).json({
      ok: false,
      error: 'Rate limit exceeded.',
      retryAfterSec: rate.retryAfterSec,
    });
  }

  const userId = resolveCallerUserId(req);
  if (!userId) {
    return res.status(401).json({
      ok: false,
      error: 'Authentication required (userId missing).',
    });
  }

  const connectionId = String(req.params.id || '').trim();
  try {
    const material = serverVirtualKeyVault.resolveDecryptedConnection(
      connectionId,
      userId
    );
    const targetCheck = validateUniversalHttpsTarget(material.endpointUrl);
    if (!targetCheck.allowed || !targetCheck.hostname) {
      await serverVirtualKeyVault.updateValidationStatus(connectionId, userId, 'error');
      return res.status(targetCheck.status).json({
        ok: false,
        error: targetCheck.reason || 'Endpoint URL failed SSRF validation.',
      });
    }

    const isDryRun =
      req.headers['x-pebble-dry-run'] === '1' || req.body?.dryRun === true;
    if (isDryRun) {
      const updated = await serverVirtualKeyVault.updateValidationStatus(
        connectionId,
        userId,
        'connected'
      );
      return res.status(200).json({
        ok: true,
        valid: true,
        connection: updated,
      });
    }

    const built = buildProviderRequest({
      provider: material.provider,
      apiFormat: material.apiFormat,
      modelId: material.defaultModel,
      endpointUrl: material.endpointUrl,
      rawApiKey: material.rawApiKey,
      customHeadersJson: material.customHeadersJson,
      messages: [
        {
          id: 'ping_1',
          role: 'user',
          content: 'Reply with OK.',
          timestamp: Date.now(),
          modelCustomName: material.defaultModel,
        },
      ],
      creativity: 0,
      replyLength: 16,
      stream: false,
    });

    const fetchFn = activeRuntimeDeps.fetchImpl || fetch;
    const upstreamRes = await fetchFn(built.targetUrl, {
      method: 'POST',
      headers: built.headers,
      body: JSON.stringify(built.payload),
      redirect: 'error',
      signal: AbortSignal.timeout(25_000),
    });

    const nextStatus = upstreamRes.ok ? 'connected' : 'error';
    const updated = await serverVirtualKeyVault.updateValidationStatus(
      connectionId,
      userId,
      nextStatus
    );
    return res.status(upstreamRes.ok ? 200 : upstreamRes.status).json({
      ok: upstreamRes.ok,
      status: upstreamRes.status,
      connection: updated,
    });
  } catch (err: any) {
    const status = typeof err?.statusCode === 'number' ? err.statusCode : 502;
    return res.status(status).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Connection validation failed.',
    });
  }
});

app.delete('/api/v1/connections/:id', async (req: Request, res: Response) => {
  if (!verifySameOrigin(req)) {
    return res.status(403).set('Cache-Control', 'no-store').json({
      ok: false,
      error: 'Cross-origin requests are forbidden.',
    });
  }

  const userId = resolveCallerUserId(req);
  if (!userId) {
    return res.status(401).json({
      ok: false,
      error: 'Authentication required (userId missing).',
    });
  }

  const connectionId = String(req.params.id || '').trim();
  try {
    const deleted = await serverVirtualKeyVault.revokeAndShredConnection(
      connectionId,
      userId
    );
    return res.status(200).json({
      ok: true,
      deleted,
      connectionId,
    });
  } catch (err: any) {
    const status = typeof err?.statusCode === 'number' ? err.statusCode : 403;
    return res.status(status).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to revoke connection.',
    });
  }
});

app.post('/api/v1/ai/chat', async (req: Request, res: Response) => {
  if (!verifySameOrigin(req)) {
    return res.status(403).set('Cache-Control', 'no-store').json({
      ok: false,
      error: 'Cross-origin requests to /api/v1/ai/chat are forbidden.',
    });
  }

  const headerObj = getReqHeaders(req);
  const clientIp = getClientIp({ headers: headerObj } as any);
  const rateCheck = checkRate('proxy', clientIp);
  res.set({ 'Cache-Control': 'no-store', ...rateCheck.headers });
  if (!rateCheck.allowed) {
    return res.status(429).json({
      ok: false,
      error: 'Rate limit exceeded.',
      retryAfterSec: rateCheck.retryAfterSec,
    });
  }

  const userId = resolveCallerUserId(req);
  const body = req.body || {};
  const connectionId =
    typeof body.connectionId === 'string' ? body.connectionId.trim() : '';
  if (!userId || !connectionId) {
    return res.status(401).json({
      ok: false,
      error: 'Both userId and connectionId are required for Topology 3 /api/v1/ai/chat.',
      errorOrigin: 'upstream_auth',
    });
  }

  try {
    const material = serverVirtualKeyVault.resolveDecryptedConnection(
      connectionId,
      userId
    );
    const modelId =
      typeof body.model === 'string' && body.model.trim()
        ? body.model.trim()
        : material.defaultModel;
    const stream = body.stream !== false;
    const messages: ChatMessage[] = Array.isArray(body.messages)
      ? body.messages.map((m: any, idx: number) => ({
          id: m.id || `m_${idx}`,
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: typeof m.content === 'string' ? m.content : '',
          timestamp: Date.now(),
          modelCustomName: modelId,
        }))
      : [];

    const built = buildProviderRequest({
      provider: material.provider,
      apiFormat: material.apiFormat,
      modelId,
      endpointUrl: material.endpointUrl,
      rawApiKey: material.rawApiKey,
      customHeadersJson: material.customHeadersJson,
      messages,
      systemInstruction:
        typeof body.systemInstruction === 'string'
          ? body.systemInstruction
          : undefined,
      creativity: typeof body.temperature === 'number' ? body.temperature : 0.7,
      replyLength: typeof body.maxTokens === 'number' ? body.maxTokens : 4096,
      stream,
    });

    const targetCheck = validateUniversalHttpsTarget(built.targetUrl);
    if (!targetCheck.allowed || !targetCheck.hostname) {
      return res.status(targetCheck.status).json({
        ok: false,
        error: targetCheck.reason || 'Target URL rejected.',
        errorOrigin: 'invalid_endpoint',
      });
    }

    const dnsVerifier = activeRuntimeDeps.verifyDnsImpl || verifyPublicHostDns;
    const dnsCheck = await dnsVerifier(targetCheck.hostname);
    if (!dnsCheck.allowed) {
      return res.status(403).json({
        ok: false,
        error: dnsCheck.reason || 'Target host failed DNS check.',
        errorOrigin: 'private_network_blocked',
      });
    }

    const { headers: sanitizedHeaders } = sanitizeUniversalForwardHeaders(
      built.headers
    );
    if (targetCheck.hostname === 'generativelanguage.googleapis.com') {
      sanitizedHeaders['User-Agent'] = 'aistudio-build';
    }

    const fetchFn = activeRuntimeDeps.fetchImpl || fetch;
    const upstreamRes = await fetchFn(built.targetUrl, {
      method: 'POST',
      headers: sanitizedHeaders,
      body: JSON.stringify(built.payload),
      redirect: 'error',
    });

    const upstreamCt = (upstreamRes.headers.get('content-type') || '').toLowerCase();
    if (
      upstreamRes.ok &&
      upstreamRes.body &&
      (upstreamCt.includes('text/event-stream') || stream)
    ) {
      res.writeHead(upstreamRes.status, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      const reader = upstreamRes.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          res.end();
          break;
        }
        if (value) res.write(value);
      }
      return;
    }

    const text = await upstreamRes.text();
    let data: unknown = text;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }
    return res.status(upstreamRes.status).json({
      ok: upstreamRes.ok,
      status: upstreamRes.status,
      data,
    });
  } catch (err: any) {
    const status = typeof err?.statusCode === 'number' ? err.statusCode : 502;
    return res.status(status).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Virtual key chat execution failed.',
      errorOrigin: status === 403 || status === 401 ? 'upstream_auth' : 'network_error',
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
      let mediaSlotReleased = false;
      const releaseMediaSlotOnce = () => {
        if (!mediaSlotReleased && slot) {
          mediaSlotReleased = true;
          slot.release();
        }
      };

      const onMediaClose = () => {
        if (!res.writableEnded) {
          releaseMediaSlotOnce();
          reader.cancel().catch(() => {});
        }
      };
      res.on('close', onMediaClose);

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            releaseMediaSlotOnce();
            res.end();
            break;
          }
          if (value) {
            bytesRead += value.byteLength;
            if (bytesRead > MAX_MEDIA_PROXY_BYTES) {
              releaseMediaSlotOnce();
              reader.cancel().catch(() => {});
              res.destroy();
              break;
            }
            res.write(value);
          }
        }
      } finally {
        res.off('close', onMediaClose);
        releaseMediaSlotOnce();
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

// Ensure any unmatched /api or /api/* route always returns structured JSON 404
// before Vite middleware or production static fallback can ever touch it.
app.all(['/api', '/api/*'], (req: Request, res: Response) => {
  res.status(404).set('Cache-Control', 'no-store').json({
    ok: false,
    error: 'API route not found.',
    errorOrigin: 'relay_not_found',
    category: 'relay_not_found',
    path: req.originalUrl,
  });
});

// Structured JSON error handler for malformed JSON bodies or >16MB payloads on /api/*
app.use((err: any, req: Request, res: Response, next: express.NextFunction) => {
  if (!err) return next();
  if (req.originalUrl.startsWith('/api')) {
    const status =
      typeof err.status === 'number'
        ? err.status
        : err.type === 'entity.too.large'
        ? 413
        : 400;
    return res.status(status).set('Cache-Control', 'no-store').json({
      ok: false,
      error:
        status === 413
          ? 'Request payload exceeds the 16 MB server limit.'
          : 'Invalid JSON request payload.',
      errorOrigin: status === 413 ? 'payload_too_large' : 'malformed_json',
      category: status === 413 ? 'payload_too_large' : 'invalid_payload',
    });
  }
  return next(err);
});

let frontendMounted = false;

export async function mountFrontendRoutes(options?: {
  mode?: 'development' | 'production';
  skipViteInTest?: boolean;
}): Promise<void> {
  if (frontendMounted) return;
  frontendMounted = true;

  const isProd = (options?.mode || process.env.NODE_ENV) === 'production';

  if (!isProd) {
    if (options?.skipViteInTest) {
      app.get('*', (_req: Request, res: Response) => {
        res.status(200).set('Content-Type', 'text/html; charset=utf-8').send('<!doctype html><html><body>Dev Shell</body></html>');
      });
      return;
    }

    const { createServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createServer({
      server: {
        middlewareMode: true,
        hmr: !disableHmr,
        watch: disableHmr ? null : undefined,
      },
      appType: 'custom',
    });
    app.use(vite.middlewares);

    app.use('*', async (req: Request, res: Response, next) => {
      if (
        (req.method !== 'GET' && req.method !== 'HEAD') ||
        req.originalUrl === '/api' ||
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
    const distIndexPath = path.resolve(distPath, 'index.html');
    let prodTemplate: string;
    try {
      prodTemplate = await fs.readFile(distIndexPath, 'utf8');
    } catch {
      throw new Error(
        `Production frontend bundle not found at ${distIndexPath}. Run "npm run build" before starting in production or preview mode.`
      );
    }

    app.use(express.static(distPath, { index: false }));

    app.get('*', (req: Request, res: Response) => {
      if (req.originalUrl === '/api' || req.originalUrl.startsWith('/api/')) {
        return res.status(404).set('Cache-Control', 'no-store').json({
          ok: false,
          error: 'API route not found.',
          category: 'relay_not_found',
          path: req.originalUrl,
        });
      }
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
}

export { app };

export async function startServer(options?: {
  port?: number;
  mode?: 'development' | 'production';
  skipViteInTest?: boolean;
}) {
  const effectiveMode =
    options?.mode ||
    (process.env.NODE_ENV === 'production' ? 'production' : 'development');
  const listenPort = options?.port ?? PORT;

  await mountFrontendRoutes({
    mode: effectiveMode,
    skipViteInTest: options?.skipViteInTest,
  });

  return await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const server = app.listen(listenPort, '0.0.0.0', () => {
      const address = server.address();
      const boundPort =
        address && typeof address === 'object' ? address.port : listenPort;
      console.log(
        `[Pebble] Express server ready | env=${effectiveMode} | port=${boundPort} | api=/api/health,/api/ai-relay,/api/workspace-gateway,/api/byok-proxy`
      );
      resolve(server);
    });
  });
}

const isRunningUnderNodeTest =
  process.env.PEBBLE_SKIP_AUTO_START === '1' ||
  process.argv.some((arg) => arg.endsWith('.test.ts'));

if (!isRunningUnderNodeTest) {
  startServer().catch((err) => {
    console.error('[Pebble] Failed to start Express server:', err);
    process.exit(1);
  });
}
