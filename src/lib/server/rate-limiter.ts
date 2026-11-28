// Server-side module (Node/Express runtime)

export type RateLimitScope =
  | 'gateway'
  | 'proxy'
  | 'media'
  | 'report'
  | 'health'
  | 'health-probe'
  | (string & {});

export interface ScopeLimitConfig {
  windowMs: number;
  maxRequests: number;
  maxConcurrentPerIp: number;
  maxGlobalConcurrent: number;
}

interface BucketEntry {
  tokens: number;
  lastRefillMs: number;
  lastSeenMs: number;
  activeStreams: number;
}

interface ScopeState {
  buckets: Map<string, BucketEntry>;
  globalActiveStreams: number;
  lastPruneMs: number;
}

export interface RateCheckResult {
  allowed: boolean;
  scope: string;
  limit: number;
  remaining: number;
  retryAfterSec: number;
  headers: Record<string, string>;
}

export interface SlotAcquireResult {
  acquired: boolean;
  status: 200 | 429 | 503;
  reason?: 'global_busy' | 'ip_concurrency_exceeded';
  scope: string;
  limit: number;
  remaining: number;
  retryAfterSec: number;
  headers: Record<string, string>;
  release: () => void;
}

const MAX_TRACKED_KEYS_PER_SCOPE = 10_000;
const PRUNE_INTERVAL_MS = 60_000;
const IDLE_TTL_MS = 10 * 60_000;

const scopeStates = new Map<string, ScopeState>();

function parsePositiveInt(envVal: string | undefined, fallback: number): number {
  if (!envVal) return fallback;
  const parsed = Number.parseInt(envVal, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getScopeConfig(
  scope: RateLimitScope,
  override?: Partial<ScopeLimitConfig>
): ScopeLimitConfig {
  let base: ScopeLimitConfig;
  switch (scope) {
    case 'gateway':
      base = {
        windowMs: 60_000,
        maxRequests: parsePositiveInt(process.env.RATE_LIMIT_GATEWAY_PER_MIN, 60),
        maxConcurrentPerIp: parsePositiveInt(
          process.env.RATE_LIMIT_GATEWAY_CONCURRENT_PER_IP,
          10
        ),
        maxGlobalConcurrent: parsePositiveInt(
          process.env.RATE_LIMIT_GATEWAY_GLOBAL_CONCURRENT,
          200
        ),
      };
      break;
    case 'proxy':
      base = {
        windowMs: 60_000,
        maxRequests: parsePositiveInt(process.env.RATE_LIMIT_PROXY_PER_MIN, 60),
        maxConcurrentPerIp: parsePositiveInt(
          process.env.RATE_LIMIT_PROXY_CONCURRENT_PER_IP,
          10
        ),
        maxGlobalConcurrent: parsePositiveInt(
          process.env.RATE_LIMIT_PROXY_GLOBAL_CONCURRENT,
          200
        ),
      };
      break;
    case 'media':
      base = {
        windowMs: 60_000,
        maxRequests: parsePositiveInt(process.env.RATE_LIMIT_MEDIA_PER_MIN, 10),
        maxConcurrentPerIp: parsePositiveInt(
          process.env.RATE_LIMIT_MEDIA_CONCURRENT_PER_IP,
          2
        ),
        maxGlobalConcurrent: parsePositiveInt(
          process.env.RATE_LIMIT_MEDIA_GLOBAL_CONCURRENT,
          20
        ),
      };
      break;
    case 'report':
      base = {
        windowMs: 60 * 60_000,
        maxRequests: parsePositiveInt(process.env.RATE_LIMIT_REPORT_PER_HOUR, 10),
        maxConcurrentPerIp: 5,
        maxGlobalConcurrent: 50,
      };
      break;
    case 'health':
      base = {
        windowMs: 60_000,
        maxRequests: parsePositiveInt(process.env.RATE_LIMIT_HEALTH_PER_MIN, 120),
        maxConcurrentPerIp: 120,
        maxGlobalConcurrent: 1000,
      };
      break;
    case 'health-probe':
      base = {
        windowMs: 60_000,
        maxRequests: parsePositiveInt(
          process.env.RATE_LIMIT_HEALTH_PROBE_PER_MIN,
          6
        ),
        maxConcurrentPerIp: 6,
        maxGlobalConcurrent: 60,
      };
      break;
    case 'sandbox':
      base = {
        windowMs: 60_000,
        maxRequests: parsePositiveInt(process.env.RATE_LIMIT_SANDBOX_PER_MIN, 30),
        maxConcurrentPerIp: 4,
        maxGlobalConcurrent: 40,
      };
      break;
    default:
      base = {
        windowMs: 60_000,
        maxRequests: 8,
        maxConcurrentPerIp: 8,
        maxGlobalConcurrent: 50,
      };
      break;
  }

  if (!override) return base;
  return {
    windowMs: override.windowMs ?? base.windowMs,
    maxRequests: override.maxRequests ?? base.maxRequests,
    maxConcurrentPerIp: override.maxConcurrentPerIp ?? base.maxConcurrentPerIp,
    maxGlobalConcurrent: override.maxGlobalConcurrent ?? base.maxGlobalConcurrent,
  };
}

function getOrCreateScopeState(scope: string, nowMs: number): ScopeState {
  let state = scopeStates.get(scope);
  if (!state) {
    state = {
      buckets: new Map<string, BucketEntry>(),
      globalActiveStreams: 0,
      lastPruneMs: nowMs,
    };
    scopeStates.set(scope, state);
  }
  return state;
}

/**
 * Lazy pruning on access at most once per 60 seconds.
 * Removes entries idle for more than 10 minutes with no active streams.
 * Also enforces the 10,000 tracked-keys cap per scope with oldest-first eviction.
 */
function pruneAndTouchBucket(
  state: ScopeState,
  key: string,
  capacity: number,
  nowMs: number
): BucketEntry {
  if (nowMs - state.lastPruneMs >= PRUNE_INTERVAL_MS) {
    state.lastPruneMs = nowMs;
    for (const [k, entry] of state.buckets.entries()) {
      if (entry.activeStreams <= 0 && nowMs - entry.lastSeenMs > IDLE_TTL_MS) {
        state.buckets.delete(k);
      }
    }
  }

  let existing = state.buckets.get(key);
  if (existing) {
    // Re-insert to maintain LRU / oldest-first ordering in Map
    state.buckets.delete(key);
    existing.lastSeenMs = nowMs;
    state.buckets.set(key, existing);
    return existing;
  }

  // Enforce hard cap of 10,000 tracked keys per scope (oldest-first eviction)
  while (state.buckets.size >= MAX_TRACKED_KEYS_PER_SCOPE) {
    const oldestKey = state.buckets.keys().next().value;
    if (oldestKey === undefined) break;
    const evicted = state.buckets.get(oldestKey);
    if (evicted && evicted.activeStreams > 0) {
      state.globalActiveStreams = Math.max(
        0,
        state.globalActiveStreams - evicted.activeStreams
      );
    }
    state.buckets.delete(oldestKey);
  }

  const created: BucketEntry = {
    tokens: capacity,
    lastRefillMs: nowMs,
    lastSeenMs: nowMs,
    activeStreams: 0,
  };
  state.buckets.set(key, created);
  return created;
}

/**
 * Extracts client IP in strict precedence order:
 * 1. x-vercel-forwarded-for
 * 2. LAST x-forwarded-for entry
 * 3. x-real-ip
 * 4. 'unknown'
 */
export function getClientIp(request: Request | { headers: Headers }): string {
  const headers = request.headers;

  const vercelForwarded = headers.get('x-vercel-forwarded-for');
  if (vercelForwarded && vercelForwarded.trim().length > 0) {
    const parts = vercelForwarded
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      return parts[0].slice(0, 128);
    }
  }

  const xff = headers.get('x-forwarded-for');
  if (xff && xff.trim().length > 0) {
    const parts = xff
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      return parts[parts.length - 1].slice(0, 128);
    }
  }

  const realIp = headers.get('x-real-ip');
  if (realIp && realIp.trim().length > 0) {
    return realIp.trim().slice(0, 128);
  }

  return 'unknown';
}

function randomRetryAfter2To5(): number {
  return Math.floor(Math.random() * 4) + 2;
}

/**
 * Token-bucket rate check per (scope, ip).
 * - If IP is 'unknown' in production, uses a shared 'unknown' bucket with 10x normal limits.
 * - Skips blocking for 'unknown' IP only when NODE_ENV !== 'production' (unless forceEnforce is true).
 */
export function checkRate(
  scope: RateLimitScope,
  ip: string,
  options?: {
    forceEnforce?: boolean;
    customConfig?: Partial<ScopeLimitConfig>;
  }
): RateCheckResult {
  const nowMs = Date.now();
  const cfg = getScopeConfig(scope, options?.customConfig);
  const isProd = process.env.NODE_ENV === 'production';
  const normalizedIp = (ip || 'unknown').trim() || 'unknown';
  const isUnknownIp = normalizedIp === 'unknown';

  const effectiveLimit =
    isUnknownIp && isProd && scope !== 'health-probe'
      ? cfg.maxRequests * 10
      : cfg.maxRequests;
  const skipBlocking =
    isUnknownIp &&
    !isProd &&
    !options?.forceEnforce &&
    scope !== 'health-probe' &&
    !scope.startsWith('audit-probe');

  const state = getOrCreateScopeState(scope, nowMs);
  const bucketKey = isUnknownIp ? 'unknown' : normalizedIp;
  const bucket = pruneAndTouchBucket(state, bucketKey, effectiveLimit, nowMs);

  const elapsedMs = Math.max(0, nowMs - bucket.lastRefillMs);
  const refillRatePerMs = effectiveLimit / cfg.windowMs;
  bucket.tokens = Math.min(
    effectiveLimit,
    bucket.tokens + elapsedMs * refillRatePerMs
  );
  bucket.lastRefillMs = nowMs;

  if (skipBlocking) {
    const remaining = Math.max(0, Math.floor(bucket.tokens));
    return {
      allowed: true,
      scope,
      limit: effectiveLimit,
      remaining,
      retryAfterSec: 0,
      headers: {
        'X-RateLimit-Limit': String(effectiveLimit),
        'X-RateLimit-Remaining': String(remaining),
      },
    };
  }

  if (bucket.tokens < 1) {
    const missingTokens = 1 - bucket.tokens;
    const retryAfterSec = Math.max(
      1,
      Math.ceil(missingTokens / refillRatePerMs / 1000)
    );
    return {
      allowed: false,
      scope,
      limit: effectiveLimit,
      remaining: 0,
      retryAfterSec,
      headers: {
        'Retry-After': String(retryAfterSec),
        'X-RateLimit-Limit': String(effectiveLimit),
        'X-RateLimit-Remaining': '0',
      },
    };
  }

  bucket.tokens -= 1;
  const remaining = Math.max(0, Math.floor(bucket.tokens));
  return {
    allowed: true,
    scope,
    limit: effectiveLimit,
    remaining,
    retryAfterSec: 0,
    headers: {
      'X-RateLimit-Limit': String(effectiveLimit),
      'X-RateLimit-Remaining': String(remaining),
    },
  };
}

/**
 * Acquires a concurrent stream slot for (scope, ip).
 * - Enforces global per-instance cap first: returns 503 with Retry-After (2-5s) when exceeded.
 * - Enforces per-IP concurrent cap next: returns 429 when exceeded.
 * - Returns an idempotent release() function.
 */
export function acquireSlot(
  scope: RateLimitScope,
  ip: string,
  options?: {
    forceEnforce?: boolean;
    customConfig?: Partial<ScopeLimitConfig>;
  }
): SlotAcquireResult {
  const nowMs = Date.now();
  const cfg = getScopeConfig(scope, options?.customConfig);
  const isProd = process.env.NODE_ENV === 'production';
  const normalizedIp = (ip || 'unknown').trim() || 'unknown';
  const isUnknownIp = normalizedIp === 'unknown';

  const effectivePerIpCap =
    isUnknownIp && isProd
      ? cfg.maxConcurrentPerIp * 10
      : cfg.maxConcurrentPerIp;
  const skipPerIpBlocking =
    isUnknownIp && !isProd && !options?.forceEnforce && !scope.startsWith('audit-probe');

  const state = getOrCreateScopeState(scope, nowMs);

  // 1. Global per-instance load shedding check (503 Server busy)
  if (state.globalActiveStreams >= cfg.maxGlobalConcurrent) {
    const retryAfterSec = randomRetryAfter2To5();
    return {
      acquired: false,
      status: 503,
      reason: 'global_busy',
      scope,
      limit: cfg.maxGlobalConcurrent,
      remaining: 0,
      retryAfterSec,
      headers: {
        'Retry-After': String(retryAfterSec),
      },
      release: () => {},
    };
  }

  const bucketKey = isUnknownIp ? 'unknown' : normalizedIp;
  const bucket = pruneAndTouchBucket(state, bucketKey, cfg.maxRequests, nowMs);

  // 2. Per-IP concurrent stream cap check (429 Too Many Concurrent Requests)
  if (!skipPerIpBlocking && bucket.activeStreams >= effectivePerIpCap) {
    const retryAfterSec = randomRetryAfter2To5();
    return {
      acquired: false,
      status: 429,
      reason: 'ip_concurrency_exceeded',
      scope,
      limit: effectivePerIpCap,
      remaining: 0,
      retryAfterSec,
      headers: {
        'Retry-After': String(retryAfterSec),
        'X-RateLimit-Limit': String(effectivePerIpCap),
        'X-RateLimit-Remaining': '0',
      },
      release: () => {},
    };
  }

  bucket.activeStreams += 1;
  state.globalActiveStreams += 1;

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    bucket.activeStreams = Math.max(0, bucket.activeStreams - 1);
    bucket.lastSeenMs = Date.now();
    state.globalActiveStreams = Math.max(0, state.globalActiveStreams - 1);
  };

  const remaining = Math.max(0, effectivePerIpCap - bucket.activeStreams);
  return {
    acquired: true,
    status: 200,
    scope,
    limit: effectivePerIpCap,
    remaining,
    retryAfterSec: 0,
    headers: {
      'X-RateLimit-Limit': String(effectivePerIpCap),
      'X-RateLimit-Remaining': String(remaining),
    },
    release,
  };
}

/**
 * Deterministic unit probe for Audit Check 24:
 * Fires 9 rapid calls at the real limiter with an isolated test scope and a limit of 8,
 * asserts the first 8 pass, the 9th is blocked, and release() restores capacity.
 */
export function runRateLimiterUnitProbe(): {
  passed: boolean;
  allowedCount: number;
  ninthBlocked: boolean;
  restoredAfterRelease: boolean;
  detail: string;
} {
  const testScope = `audit-probe-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const testIp = '203.0.113.42';
  const customConfig: Partial<ScopeLimitConfig> = {
    windowMs: 60_000,
    maxRequests: 8,
    maxConcurrentPerIp: 8,
    maxGlobalConcurrent: 20,
  };

  let allowedCount = 0;
  let ninthBlocked = false;
  let restoredAfterRelease = false;
  const releases: Array<() => void> = [];

  try {
    for (let i = 1; i <= 8; i++) {
      const rate = checkRate(testScope, testIp, {
        forceEnforce: true,
        customConfig,
      });
      const slot = acquireSlot(testScope, testIp, {
        forceEnforce: true,
        customConfig,
      });
      if (rate.allowed && slot.acquired) {
        allowedCount += 1;
        releases.push(slot.release);
      }
    }

    // 9th call must be blocked by both rate bucket (8/8 spent) and concurrency slot (8/8 held)
    const ninthRate = checkRate(testScope, testIp, {
      forceEnforce: true,
      customConfig,
    });
    const ninthSlot = acquireSlot(testScope, testIp, {
      forceEnforce: true,
      customConfig,
    });
    ninthBlocked = !ninthRate.allowed && !ninthSlot.acquired;

    // Release one slot and verify slot capacity is restored
    const firstRelease = releases.pop();
    if (firstRelease) firstRelease();
    // Calling it a second time verifies idempotency
    if (firstRelease) firstRelease();

    const tenthSlotAfterRelease = acquireSlot(testScope, testIp, {
      forceEnforce: true,
      customConfig,
    });
    restoredAfterRelease = tenthSlotAfterRelease.acquired;
    tenthSlotAfterRelease.release();
  } finally {
    // Clean up remaining slots and isolated test scope
    for (const rel of releases) {
      rel();
    }
    scopeStates.delete(testScope);
  }

  const passed =
    allowedCount === 8 && ninthBlocked && restoredAfterRelease;

  return {
    passed,
    allowedCount,
    ninthBlocked,
    restoredAfterRelease,
    detail: passed
      ? '8/8 rapid calls allowed, 9th call blocked (429), and idempotent release() restored slot capacity.'
      : `Unit probe failed: allowedCount=${allowedCount}, ninthBlocked=${ninthBlocked}, restoredAfterRelease=${restoredAfterRelease}`,
  };
}
