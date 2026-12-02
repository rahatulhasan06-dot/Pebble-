import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { PROXY_ALLOWED_HOSTS } from '../types';

export interface ProxyTargetValidationResult {
  allowed: boolean;
  status: 200 | 400 | 403;
  reason?: string;
  hostname?: string;
}

const ALLOWED_PROXY_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']);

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
 * Checks whether a literal IPv4 or IPv6 address falls into any non-public range
 * (loopback, RFC1918 private, link-local / cloud metadata, CGNAT, multicast, ULA, or mapped IPv4).
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8 private
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
    if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
    if (a === 192 && b === 0 && parts[2] === 2) return true; // TEST-NET-1
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  if (version === 6) {
    if (ip === '::' || ip === '::1') return true;
    // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
    if (ip.startsWith('::ffff:')) {
      const mapped = ip.slice('::ffff:'.length);
      if (net.isIP(mapped) === 4) {
        return isPrivateOrReservedIp(mapped);
      }
      return true;
    }
    if (ip.startsWith('fe80:') || ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
      return true; // link-local fe80::/10
    }
    if (ip.startsWith('fc') || ip.startsWith('fd')) {
      return true; // unique local fc00::/7
    }
    if (ip.startsWith('ff')) {
      return true; // multicast
    }
    return false;
  }

  return true;
}

/**
 * Validates any public HTTPS AI API endpoint for the universal `/api/ai-relay` route:
 * - Strictly requires `https:` (never `http:`, `file:`, etc.)
 * - Rejects embedded credentials, IP literals, loopback, `.internal`/`.local`, and query-string API keys
 */
export function validateUniversalHttpsTarget(rawUrl: unknown): ProxyTargetValidationResult {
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
      reason: `Protocol "${parsed.protocol}" is forbidden on /api/ai-relay. Remote endpoints must use HTTPS (use browser-direct for http://localhost).`,
    };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname.includes('.') || isPrivateOrIpHost(hostname)) {
    return {
      allowed: false,
      status: 403,
      reason: `Host "${hostname}" is blocked by private-network protection.`,
    };
  }

  for (const paramKey of parsed.searchParams.keys()) {
    if (FORBIDDEN_QUERY_PARAM_KEYS.has(paramKey.toLowerCase())) {
      return {
        allowed: false,
        status: 400,
        reason: `Query-string credential parameter "?${paramKey}=..." is forbidden. Pass API keys via headers only.`,
      };
    }
  }

  return {
    allowed: true,
    status: 200,
    hostname,
  };
}

/**
 * Resolves DNS for a target hostname and rejects any host that resolves to a private,
 * loopback, link-local, or cloud metadata IP address (SSRF & DNS rebinding defense).
 */
export async function verifyPublicHostDns(hostname: string): Promise<{
  allowed: boolean;
  reason?: string;
}> {
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  try {
    const records = await Promise.race([
      dns.lookup(hostname, { all: true, verbatim: true }),
      new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => {
          reject(new Error('DNS lookup timed out'));
        }, 6000);
      }),
    ]);
    if (!records || records.length === 0) {
      return { allowed: false, reason: `Could not resolve DNS for "${hostname}".` };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return {
          allowed: false,
          reason: `Host "${hostname}" resolved to a restricted non-public IP address.`,
        };
      }
    }
    return { allowed: true };
  } catch {
    // Allow through only if DNS lookup failed transiently for an already allowlisted host; otherwise fail closed
    if (PROXY_ALLOWED_HOSTS.has(hostname.toLowerCase())) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: `DNS lookup failed or timed out for "${hostname}". Check that the endpoint domain is valid and reachable.`,
    };
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }
}

const BLOCKED_RELAY_HEADER_NAMES = new Set([
  'host',
  'cookie',
  'set-cookie',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-length',
  'origin',
  'forwarded',
  'via',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
]);

/**
 * Sanitizes outbound headers for the universal `/api/ai-relay` endpoint:
 * strips hop-by-hop, Cookie, Host, and proxy-spoofing headers and blocks CRLF injection,
 * while permitting standard auth headers and user-configured custom headers for 3rd-party APIs.
 */
export function sanitizeUniversalForwardHeaders(rawHeaders: unknown): {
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
    if (!key || !/^[a-zA-Z0-9-]+$/.test(key)) continue;
    const lower = key.toLowerCase();
    if (BLOCKED_RELAY_HEADER_NAMES.has(lower)) continue;
    if (/[\r\n]/.test(rawVal)) continue;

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
