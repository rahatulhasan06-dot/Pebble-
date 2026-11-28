import crypto from 'node:crypto';
import { PROXY_ALLOWED_HOSTS } from '../types';

export interface ProxyTargetValidationResult {
  allowed: boolean;
  status: 200 | 400 | 403;
  reason?: string;
  hostname?: string;
}

const ALLOWED_PROXY_METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE']);

const FORBIDDEN_QUERY_PARAM_KEYS = new Set([
  'key',
  'api_key',
  'apikey',
  'token',
  'access_token',
  'auth',
  'secret',
]);

const ALLOWED_FORWARD_HEADER_NAMES = new Set([
  'authorization',
  'x-api-key',
  'x-goog-api-key',
  'anthropic-version',
  'anthropic-beta',
  'anthropic-dangerous-direct-browser-access',
  'content-type',
  'accept',
  'http-referer',
  'x-title',
  'openai-organization',
  'openai-project',
]);

/**
 * Checks whether a hostname is a literal IPv4/IPv6 or private/loopback/link-local host.
 */
export function isPrivateOrIpHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1' ||
    host.startsWith('fe80:') ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.includes(':')
  ) {
    return true;
  }

  // IPv4 literal check (including decimal/hex/octal obfuscated forms)
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return true;
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    return true;
  }

  return false;
}

/**
 * Strictly validates an outbound target URL for `/api/byok-proxy`:
 * - Must be valid URL using HTTPS only.
 * - Must not target IP literals, loopback, link-local metadata, or internal hosts.
 * - Hostname must be an exact match in `PROXY_ALLOWED_HOSTS`.
 * - Query string must not contain credential parameters (`?key=`, `?api_key=`, etc.).
 */
export function validateByokProxyTarget(rawUrl: unknown): ProxyTargetValidationResult {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return {
      allowed: false,
      status: 400,
      reason: 'Missing or invalid targetUrl.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return {
      allowed: false,
      status: 400,
      reason: 'Malformed targetUrl.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      allowed: false,
      status: 403,
      reason: 'Embedded credentials in targetUrl are forbidden.',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      allowed: false,
      status: 403,
      reason: `Protocol "${parsed.protocol}" is forbidden on /api/byok-proxy. Only HTTPS is permitted.`,
    };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (isPrivateOrIpHost(hostname)) {
    return {
      allowed: false,
      status: 403,
      reason: `Host "${hostname}" is blocked by SSRF private-network protection.`,
    };
  }

  if (!PROXY_ALLOWED_HOSTS.has(hostname)) {
    return {
      allowed: false,
      status: 403,
      reason: `Host "${hostname}" is not in the strict /api/byok-proxy allowlist.`,
    };
  }

  for (const paramKey of parsed.searchParams.keys()) {
    if (FORBIDDEN_QUERY_PARAM_KEYS.has(paramKey.toLowerCase())) {
      return {
        allowed: false,
        status: 400,
        reason: `Query-string credential parameter "?${paramKey}=..." is forbidden on /api/byok-proxy. Pass API keys via headers only.`,
      };
    }
  }

  return {
    allowed: true,
    status: 200,
    hostname,
  };
}

export function validateByokProxyMethod(rawMethod: unknown): {
  valid: boolean;
  method: string;
  reason?: string;
} {
  if (rawMethod === undefined || rawMethod === null || rawMethod === '') {
    return { valid: true, method: 'POST' };
  }
  if (typeof rawMethod !== 'string') {
    return { valid: false, method: 'POST', reason: 'Invalid HTTP method type.' };
  }
  const normalized = rawMethod.trim().toUpperCase();
  if (!ALLOWED_PROXY_METHODS.has(normalized)) {
    return {
      valid: false,
      method: normalized,
      reason: `HTTP method "${normalized}" is not allowed on /api/byok-proxy.`,
    };
  }
  return { valid: true, method: normalized };
}

/**
 * Strips all non-allowlisted headers (Cookie, Host, X-Forwarded-For, etc.) and
 * blocks CRLF header injection before forwarding to an allowlisted AI provider.
 */
export function sanitizeProxyForwardHeaders(rawHeaders: unknown): {
  headers: Record<string, string>;
  forwardedHeaderKeys: string[];
} {
  const sanitized: Record<string, string> = {};
  const forwardedHeaderKeys: string[] = [];

  if (!rawHeaders || typeof rawHeaders !== 'object' || Array.isArray(rawHeaders)) {
    return { headers: sanitized, forwardedHeaderKeys };
  }

  for (const [rawKey, rawVal] of Object.entries(rawHeaders as Record<string, unknown>)) {
    if (typeof rawVal !== 'string') continue;
    const key = rawKey.trim();
    const lower = key.toLowerCase();
    if (!ALLOWED_FORWARD_HEADER_NAMES.has(lower)) continue;
    // Reject CR/LF header injection attempts
    if (/[\r\n]/.test(key) || /[\r\n]/.test(rawVal)) continue;

    sanitized[key] = rawVal;
    forwardedHeaderKeys.push(key);
  }

  return { headers: sanitized, forwardedHeaderKeys };
}

/**
 * Validates that a caller origin is an allowed same-app origin for GitHub OAuth popup messaging.
 */
export function validateOAuthOrigin(
  rawOrigin: string | undefined,
  appUrl?: string
): string | null {
  if (!rawOrigin || typeof rawOrigin !== 'string') return null;
  let parsed: URL;
  try {
    parsed = new URL(rawOrigin.trim());
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1')) {
    return parsed.origin;
  }
  if (parsed.protocol === 'https:' && host.endsWith('.run.app')) {
    return parsed.origin;
  }
  if (appUrl) {
    try {
      const configured = new URL(appUrl);
      if (configured.origin === parsed.origin) {
        return parsed.origin;
      }
    } catch {
      // ignore invalid APP_URL
    }
  }
  return null;
}

interface OAuthStateRecord {
  origin: string;
  expiresAt: number;
}

export class OAuthStateStore {
  private readonly records = new Map<string, OAuthStateRecord>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(ttlMs = 10 * 60_000, maxEntries = 1000) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
  }

  create(origin: string, nowMs = Date.now()): string {
    this.prune(nowMs);
    if (this.records.size >= this.maxEntries) {
      const oldestKey = this.records.keys().next().value;
      if (oldestKey) this.records.delete(oldestKey);
    }
    const state = crypto.randomBytes(24).toString('hex');
    this.records.set(state, { origin, expiresAt: nowMs + this.ttlMs });
    return state;
  }

  consume(state: string, nowMs = Date.now()): { origin: string } | null {
    if (!state || typeof state !== 'string') return null;
    const record = this.records.get(state);
    this.records.delete(state);
    if (!record || record.expiresAt < nowMs) {
      return null;
    }
    return { origin: record.origin };
  }

  private prune(nowMs: number): void {
    for (const [key, rec] of this.records.entries()) {
      if (rec.expiresAt < nowMs) {
        this.records.delete(key);
      }
    }
  }
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Generates a strict per-request Content Security Policy header.
 * Allows exact BYOK provider hosts, Firebase Auth/Firestore, and local dev endpoints.
 */
export function createPerRequestCsp(nonce: string, isProd: boolean): string {
  const scriptSrc = isProd
    ? `'self' 'nonce-${nonce}' 'strict-dynamic'`
    : `'self' 'nonce-${nonce}' 'unsafe-eval'`;

  const connectSrc = [
    "'self'",
    'https://generativelanguage.googleapis.com',
    'https://api.openai.com',
    'https://api.anthropic.com',
    'https://openrouter.ai',
    'http://localhost:11434',
    'http://127.0.0.1:11434',
    'http://localhost:1234',
    'http://127.0.0.1:1234',
    'https://firestore.googleapis.com',
    'https://identitytoolkit.googleapis.com',
    'https://securetoken.googleapis.com',
  ].join(' ');

  const frameAncestors = isProd
    ? "frame-ancestors 'self' https://aistudio.google.com https://ai.studio https://makersuite.google.com"
    : "frame-ancestors 'self' https://aistudio.google.com https://ai.studio https://makersuite.google.com https://*.google.com https://*.usercontent.goog";

  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob: https:",
    `connect-src ${connectSrc}`,
    "frame-src 'self' https://accounts.google.com https://*.firebaseapp.com",
    frameAncestors,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

/**
 * Injects a per-request cryptographic nonce onto every `<script>` element in HTML.
 */
export function injectNonceIntoHtml(html: string, nonce: string): string {
  return html.replace(/<script\b([^>]*)>/gi, (full, attrs: string) => {
    if (/\bnonce\s*=/i.test(attrs)) {
      return full.replace(/\bnonce\s*=\s*["'][^"']*["']/i, `nonce="${nonce}"`);
    }
    return `<script nonce="${nonce}"${attrs}>`;
  });
}
