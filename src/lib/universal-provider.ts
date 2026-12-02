import type { ApiFormat, ProviderType } from './types';

export type ResolvedApiFormat = 'openai' | 'gemini' | 'anthropic';

export type EndpointTransportKind =
  | 'remote_https'
  | 'local_loopback'
  | 'local_lan'
  | 'invalid';

export type FormatDetectionSource =
  | 'manual'
  | 'official_host'
  | 'endpoint_pattern'
  | 'provider_hint'
  | 'fallback';

export interface DetectedApiFormatInfo {
  format: ResolvedApiFormat;
  source: FormatDetectionSource;
  confidence: 'high' | 'medium' | 'low';
  providerId?: string;
  providerLabel?: string;
}

export interface ProviderCapabilities {
  supportsStreamUsageOption: boolean;
  usesMaxCompletionTokensForReasoning: boolean;
  supportsReasoningEffort: boolean;
  supportsTemperatureOnReasoning: boolean;
  supportsFrequencyPenalty: boolean;
  supportsPresencePenalty: boolean;
  supportsSeed: boolean;
  supportsTopPWithTemperature: boolean;
  supportsModelsEndpoint: boolean;
  defaultAuthHeader: 'authorization_bearer' | 'x-goog-api-key' | 'x-api-key' | 'optional';
}

export interface UniversalProviderCatalogEntry {
  id: string;
  label: string;
  category: 'major' | 'local';
  hosts: string[];
  defaultEndpoint: string;
  modelsPath: string;
  defaultFormat: ResolvedApiFormat;
  internalProviderType: ProviderType;
  capabilities: Partial<ProviderCapabilities>;
}

/**
 * Extensible catalog of major cloud providers and local runtimes.
 * Presets supply convenient defaults and capability hints — users can connect
 * ANY public HTTPS or local endpoint even when not listed here.
 */
export const UNIVERSAL_PROVIDER_CATALOG: readonly UniversalProviderCatalogEntry[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    category: 'major',
    hosts: ['api.openai.com'],
    defaultEndpoint: 'https://api.openai.com/v1',
    modelsPath: '/v1/models',
    defaultFormat: 'openai',
    internalProviderType: 'openai',
    capabilities: {
      supportsStreamUsageOption: true,
      usesMaxCompletionTokensForReasoning: true,
      supportsReasoningEffort: true,
      supportsTemperatureOnReasoning: false,
      supportsFrequencyPenalty: true,
      supportsPresencePenalty: true,
      supportsSeed: true,
    },
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    category: 'major',
    hosts: ['generativelanguage.googleapis.com'],
    defaultEndpoint: 'https://generativelanguage.googleapis.com/v1beta/models',
    modelsPath: '/v1beta/models',
    defaultFormat: 'gemini',
    internalProviderType: 'gemini',
    capabilities: {
      defaultAuthHeader: 'x-goog-api-key',
      supportsSeed: true,
      supportsModelsEndpoint: true,
    },
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    category: 'major',
    hosts: ['api.anthropic.com'],
    defaultEndpoint: 'https://api.anthropic.com/v1/messages',
    modelsPath: '/v1/models',
    defaultFormat: 'anthropic',
    internalProviderType: 'anthropic',
    capabilities: {
      defaultAuthHeader: 'x-api-key',
      supportsTopPWithTemperature: false,
      supportsFrequencyPenalty: false,
      supportsPresencePenalty: false,
      supportsSeed: false,
    },
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    category: 'major',
    hosts: ['openrouter.ai'],
    defaultEndpoint: 'https://openrouter.ai/api/v1',
    modelsPath: '/api/v1/models',
    defaultFormat: 'openai',
    internalProviderType: 'openrouter',
    capabilities: {
      supportsStreamUsageOption: true,
      supportsFrequencyPenalty: true,
      supportsPresencePenalty: true,
      supportsSeed: true,
    },
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    category: 'major',
    hosts: ['api.deepseek.com'],
    defaultEndpoint: 'https://api.deepseek.com/v1',
    modelsPath: '/v1/models',
    defaultFormat: 'openai',
    internalProviderType: 'custom',
    capabilities: {
      supportsStreamUsageOption: false,
      supportsTemperatureOnReasoning: false,
      supportsFrequencyPenalty: true,
      supportsPresencePenalty: true,
      supportsSeed: false,
    },
  },
  {
    id: 'groq',
    label: 'Groq',
    category: 'major',
    hosts: ['api.groq.com'],
    defaultEndpoint: 'https://api.groq.com/openai/v1',
    modelsPath: '/openai/v1/models',
    defaultFormat: 'openai',
    internalProviderType: 'custom',
    capabilities: {
      supportsStreamUsageOption: false,
      supportsFrequencyPenalty: true,
      supportsPresencePenalty: true,
      supportsSeed: true,
    },
  },
  {
    id: 'mistral',
    label: 'Mistral',
    category: 'major',
    hosts: ['api.mistral.ai'],
    defaultEndpoint: 'https://api.mistral.ai/v1',
    modelsPath: '/v1/models',
    defaultFormat: 'openai',
    internalProviderType: 'custom',
    capabilities: {
      supportsStreamUsageOption: false,
      supportsFrequencyPenalty: false,
      supportsPresencePenalty: false,
      supportsSeed: true,
    },
  },
  {
    id: 'xai',
    label: 'xAI',
    category: 'major',
    hosts: ['api.x.ai'],
    defaultEndpoint: 'https://api.x.ai/v1',
    modelsPath: '/v1/models',
    defaultFormat: 'openai',
    internalProviderType: 'custom',
    capabilities: {
      supportsStreamUsageOption: true,
      supportsFrequencyPenalty: true,
      supportsPresencePenalty: true,
      supportsSeed: true,
    },
  },
  {
    id: 'together',
    label: 'Together AI',
    category: 'major',
    hosts: ['api.together.xyz'],
    defaultEndpoint: 'https://api.together.xyz/v1',
    modelsPath: '/v1/models',
    defaultFormat: 'openai',
    internalProviderType: 'custom',
    capabilities: {
      supportsStreamUsageOption: false,
      supportsFrequencyPenalty: true,
      supportsPresencePenalty: true,
      supportsSeed: true,
    },
  },
  {
    id: 'fireworks',
    label: 'Fireworks AI',
    category: 'major',
    hosts: ['api.fireworks.ai'],
    defaultEndpoint: 'https://api.fireworks.ai/inference/v1',
    modelsPath: '/inference/v1/models',
    defaultFormat: 'openai',
    internalProviderType: 'custom',
    capabilities: {
      supportsStreamUsageOption: false,
      supportsFrequencyPenalty: true,
      supportsPresencePenalty: true,
      supportsSeed: false,
    },
  },
  {
    id: 'cerebras',
    label: 'Cerebras',
    category: 'major',
    hosts: ['api.cerebras.ai'],
    defaultEndpoint: 'https://api.cerebras.ai/v1',
    modelsPath: '/v1/models',
    defaultFormat: 'openai',
    internalProviderType: 'custom',
    capabilities: {
      supportsStreamUsageOption: false,
      supportsFrequencyPenalty: false,
      supportsPresencePenalty: false,
      supportsSeed: true,
    },
  },
  {
    id: 'cohere',
    label: 'Cohere',
    category: 'major',
    hosts: ['api.cohere.com', 'api.cohere.ai'],
    defaultEndpoint: 'https://api.cohere.com/compatibility/v1',
    modelsPath: '/compatibility/v1/models',
    defaultFormat: 'openai',
    internalProviderType: 'custom',
    capabilities: {
      supportsStreamUsageOption: false,
      supportsFrequencyPenalty: true,
      supportsPresencePenalty: true,
      supportsSeed: true,
    },
  },
  {
    id: 'perplexity',
    label: 'Perplexity',
    category: 'major',
    hosts: ['api.perplexity.ai'],
    defaultEndpoint: 'https://api.perplexity.ai',
    modelsPath: '/models',
    defaultFormat: 'openai',
    internalProviderType: 'custom',
    capabilities: {
      supportsStreamUsageOption: false,
      supportsFrequencyPenalty: true,
      supportsPresencePenalty: true,
      supportsSeed: false,
      supportsModelsEndpoint: false,
    },
  },
  {
    id: 'ollama',
    label: 'Ollama (Local)',
    category: 'local',
    hosts: ['localhost:11434', '127.0.0.1:11434'],
    defaultEndpoint: 'http://localhost:11434/v1',
    modelsPath: '/v1/models',
    defaultFormat: 'openai',
    internalProviderType: 'custom',
    capabilities: {
      defaultAuthHeader: 'optional',
      supportsStreamUsageOption: false,
      supportsFrequencyPenalty: true,
      supportsPresencePenalty: true,
      supportsSeed: true,
    },
  },
  {
    id: 'lmstudio',
    label: 'LM Studio (Local)',
    category: 'local',
    hosts: ['localhost:1234', '127.0.0.1:1234'],
    defaultEndpoint: 'http://localhost:1234/v1',
    modelsPath: '/v1/models',
    defaultFormat: 'openai',
    internalProviderType: 'custom',
    capabilities: {
      defaultAuthHeader: 'optional',
      supportsStreamUsageOption: false,
    },
  },
  {
    id: 'vllm',
    label: 'vLLM (Local)',
    category: 'local',
    hosts: ['localhost:8000', '127.0.0.1:8000'],
    defaultEndpoint: 'http://localhost:8000/v1',
    modelsPath: '/v1/models',
    defaultFormat: 'openai',
    internalProviderType: 'custom',
    capabilities: {
      defaultAuthHeader: 'optional',
      supportsStreamUsageOption: false,
    },
  },
];

const DEFAULT_CAPABILITIES: ProviderCapabilities = {
  supportsStreamUsageOption: false,
  usesMaxCompletionTokensForReasoning: false,
  supportsReasoningEffort: false,
  supportsTemperatureOnReasoning: true,
  supportsFrequencyPenalty: false,
  supportsPresencePenalty: false,
  supportsSeed: false,
  supportsTopPWithTemperature: true,
  supportsModelsEndpoint: true,
  defaultAuthHeader: 'authorization_bearer',
};

const CREDENTIAL_QUERY_KEYS = new Set([
  'key',
  'api_key',
  'apikey',
  'token',
  'access_token',
  'auth',
  'secret',
]);

function isLoopbackHost(hostname: string): boolean {
  const clean = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    clean === 'localhost' ||
    clean === '127.0.0.1' ||
    clean === '::1' ||
    clean.endsWith('.localhost')
  );
}

function isPrivateLanHost(hostname: string): boolean {
  const clean = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (clean.endsWith('.local') || clean.endsWith('.lan')) return true;
  const ipv4 = clean.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) return false;
  const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

/**
 * Classifies an endpoint URL into its exact network transport mode:
 * - `local_loopback`: same-device localhost / 127.0.0.1 / [::1] (browser-direct)
 * - `local_lan`: private RFC1918 / .local LAN server (browser-direct, never sent to cloud SSRF-protected relay)
 * - `remote_https`: public HTTPS API (routed via same-origin `/api/ai-relay`)
 * - `invalid`: malformed or insecure plain-HTTP remote URL
 */
export function classifyEndpointTransport(rawUrl: string): {
  kind: EndpointTransportKind;
  hostname: string;
  usesBrowserDirect: boolean;
  diagnosticHint?: string;
} {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return {
      kind: 'invalid',
      hostname: '',
      usesBrowserDirect: false,
      diagnosticHint: 'Endpoint URL is empty.',
    };
  }
  const hasExplicitScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  const candidateUrl = hasExplicitScheme
    ? trimmed
    : /^(localhost|127\.0\.0\.1|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|[a-z0-9-]+\.(local|lan))(?::\d+)?(?:\/|$)/i.test(
        trimmed
      )
    ? `http://${trimmed}`
    : /^[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?(?:\/|$)/i.test(trimmed)
    ? `https://${trimmed}`
    : trimmed;
  try {
    const parsed = new URL(candidateUrl);
    const host = parsed.hostname.toLowerCase();
    const isHttp = parsed.protocol === 'http:' || parsed.protocol === 'https:';
    if (!isHttp) {
      return {
        kind: 'invalid',
        hostname: host,
        usesBrowserDirect: false,
        diagnosticHint: `Protocol "${parsed.protocol}" is not supported.`,
      };
    }
    if (isLoopbackHost(host)) {
      return {
        kind: 'local_loopback',
        hostname: parsed.port ? `${host}:${parsed.port}` : host,
        usesBrowserDirect: true,
        diagnosticHint:
          'Same-device loopback server — connects directly from your browser (ensure CORS is enabled, e.g. OLLAMA_ORIGINS=*).',
      };
    }
    if (isPrivateLanHost(host)) {
      return {
        kind: 'local_lan',
        hostname: parsed.port ? `${host}:${parsed.port}` : host,
        usesBrowserDirect: true,
        diagnosticHint:
          'Local LAN server — connects directly from your browser rather than the cloud relay (requires CORS and, on HTTPS pages, browser permission or HTTPS on the LAN host).',
      };
    }
    if (parsed.protocol === 'https:') {
      return {
        kind: 'remote_https',
        hostname: parsed.port ? `${host}:${parsed.port}` : host,
        usesBrowserDirect: false,
      };
    }
    return {
      kind: 'invalid',
      hostname: host,
      usesBrowserDirect: false,
      diagnosticHint:
        'Remote endpoints must use https://. Plain http:// is only allowed for localhost or local LAN inference servers.',
    };
  } catch {
    return {
      kind: 'invalid',
      hostname: '',
      usesBrowserDirect: false,
      diagnosticHint: 'Malformed endpoint URL.',
    };
  }
}

/**
 * Checks whether a URL points to a same-device localhost / loopback or LAN server
 * that must be fetched directly from the browser rather than the public HTTPS relay.
 */
export function isLocalhostEndpointUrl(rawUrl: string): boolean {
  const classified = classifyEndpointTransport(rawUrl);
  return classified.usesBrowserDirect;
}

export function findCatalogProviderByUrl(
  endpointUrl: string
): UniversalProviderCatalogEntry | undefined {
  try {
    const parsed = new URL(endpointUrl.trim());
    const host = parsed.hostname.toLowerCase();
    const hostPort = parsed.port ? `${host}:${parsed.port}` : host;
    return UNIVERSAL_PROVIDER_CATALOG.find(
      (entry) => entry.hosts.includes(hostPort) || entry.hosts.includes(host)
    );
  } catch {
    return undefined;
  }
}

export function getProviderCapabilities(
  endpointUrl: string,
  wireFormat: ResolvedApiFormat,
  modelId = ''
): ProviderCapabilities {
  const catalogMatch = findCatalogProviderByUrl(endpointUrl);
  const merged: ProviderCapabilities = {
    ...DEFAULT_CAPABILITIES,
    ...(wireFormat === 'gemini'
      ? { defaultAuthHeader: 'x-goog-api-key' as const, supportsSeed: true }
      : wireFormat === 'anthropic'
      ? {
          defaultAuthHeader: 'x-api-key' as const,
          supportsTopPWithTemperature: false,
        }
      : {}),
    ...(catalogMatch?.capabilities || {}),
  };

  // Reasoning models across providers (o1/o3/o4/gpt-5/deepseek-reasoner/deepseek-r1)
  const lowerModel = modelId.trim().toLowerCase();
  if (
    lowerModel.includes('deepseek-reasoner') ||
    lowerModel.includes('deepseek-r1') ||
    lowerModel.startsWith('o1') ||
    lowerModel.startsWith('o3') ||
    lowerModel.startsWith('o4') ||
    lowerModel.startsWith('gpt-5')
  ) {
    merged.supportsTemperatureOnReasoning = false;
    merged.supportsFrequencyPenalty = false;
    merged.supportsPresencePenalty = false;
  }

  return merged;
}

/**
 * Priority-ordered API wire format detector with transparent source metadata:
 * 1. Explicit user-selected API format override.
 * 2. Recognized official provider hostname.
 * 3. Recognized provider-specific endpoint patterns (never blindly assumes arbitrary `/messages` is Anthropic).
 * 4. Configured provider hint (preset / saved flow).
 * 5. Safe OpenAI-compatible fallback.
 */
export function detectApiFormatWithMeta(
  endpointUrl: string,
  override?: ApiFormat,
  providerHint?: ProviderType
): DetectedApiFormatInfo {
  // 1. Explicit manual selection always wins
  if (override === 'openai' || override === 'gemini' || override === 'anthropic') {
    const catalog = findCatalogProviderByUrl(endpointUrl);
    return {
      format: override,
      source: 'manual',
      confidence: 'high',
      providerId: catalog?.id,
      providerLabel: catalog?.label,
    };
  }

  const trimmed = (endpointUrl || '').trim();
  if (!trimmed) {
    if (providerHint === 'gemini') {
      return { format: 'gemini', source: 'provider_hint', confidence: 'medium' };
    }
    if (providerHint === 'anthropic') {
      return { format: 'anthropic', source: 'provider_hint', confidence: 'medium' };
    }
    return { format: 'openai', source: 'fallback', confidence: 'low' };
  }

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase().replace(/\/+$/, '');

    // 2. Recognized official provider hostnames
    if (host === 'generativelanguage.googleapis.com') {
      if (pathname.includes('/openai')) {
        return {
          format: 'openai',
          source: 'official_host',
          confidence: 'high',
          providerId: 'gemini-openai',
          providerLabel: 'Google Gemini (OpenAI-Compatible)',
        };
      }
      return {
        format: 'gemini',
        source: 'official_host',
        confidence: 'high',
        providerId: 'gemini',
        providerLabel: 'Google Gemini',
      };
    }

    if (host === 'api.anthropic.com') {
      return {
        format: 'anthropic',
        source: 'official_host',
        confidence: 'high',
        providerId: 'anthropic',
        providerLabel: 'Anthropic Claude',
      };
    }

    const catalogMatch = findCatalogProviderByUrl(trimmed);
    if (catalogMatch) {
      return {
        format: catalogMatch.defaultFormat,
        source: 'official_host',
        confidence: 'high',
        providerId: catalogMatch.id,
        providerLabel: catalogMatch.label,
      };
    }

    // 3. Recognized provider-specific endpoint patterns
    if (
      pathname.includes(':generatecontent') ||
      pathname.includes(':streamgeneratecontent') ||
      pathname.includes(':predictlongrunning')
    ) {
      return {
        format: 'gemini',
        source: 'endpoint_pattern',
        confidence: 'high',
      };
    }

    if (
      pathname.endsWith('/chat/completions') ||
      pathname.endsWith('/responses')
    ) {
      return {
        format: 'openai',
        source: 'endpoint_pattern',
        confidence: 'high',
      };
    }

    // Only infer Anthropic from `/messages` when the hostname or path itself also hints Anthropic/Claude,
    // preventing false positives on custom gateways that happen to expose a `/messages` route.
    if (
      pathname.endsWith('/messages') &&
      (host.includes('anthropic') ||
        host.includes('claude') ||
        pathname.includes('/anthropic/'))
    ) {
      return {
        format: 'anthropic',
        source: 'endpoint_pattern',
        confidence: 'medium',
      };
    }
  } catch {
    const lower = trimmed.toLowerCase();
    if (
      lower.includes('generativelanguage.googleapis.com') &&
      !lower.includes('/openai')
    ) {
      return {
        format: 'gemini',
        source: 'official_host',
        confidence: 'high',
        providerId: 'gemini',
        providerLabel: 'Google Gemini',
      };
    }
    if (lower.includes('api.anthropic.com')) {
      return {
        format: 'anthropic',
        source: 'official_host',
        confidence: 'high',
        providerId: 'anthropic',
        providerLabel: 'Anthropic Claude',
      };
    }
  }

  // 4. Configured provider preset hint
  if (
    providerHint === 'gemini' &&
    !trimmed.toLowerCase().includes('/openai')
  ) {
    return {
      format: 'gemini',
      source: 'provider_hint',
      confidence: 'medium',
    };
  }
  if (providerHint === 'anthropic') {
    return {
      format: 'anthropic',
      source: 'provider_hint',
      confidence: 'medium',
    };
  }

  // 5. Safe fallback (OpenAI-compatible)
  return {
    format: 'openai',
    source: 'fallback',
    confidence: 'low',
  };
}

/**
 * Automatically detects the wire protocol from an Endpoint / Base URL,
 * honoring explicit manual overrides and priority-based detection.
 */
export function detectApiFormat(
  endpointUrl: string,
  override?: ApiFormat,
  providerHint?: ProviderType
): ResolvedApiFormat {
  return detectApiFormatWithMeta(endpointUrl, override, providerHint).format;
}

/**
 * Maps an endpoint URL + resolved wire format onto Pebble's internal ProviderType
 * so avatars, workspace compatibility checks, and SSE parsers stay consistent.
 */
export function inferProviderType(
  endpointUrl: string,
  formatOverride?: ApiFormat
): ProviderType {
  const info = detectApiFormatWithMeta(endpointUrl, formatOverride);
  if (info.format === 'gemini') return 'gemini';
  if (info.format === 'anthropic') return 'anthropic';

  try {
    const host = new URL(endpointUrl.trim()).hostname.toLowerCase();
    if (host === 'api.openai.com') return 'openai';
    if (host === 'openrouter.ai') return 'openrouter';
    if (host === 'generativelanguage.googleapis.com') return 'openai';
  } catch {
    // fall through
  }

  return 'custom';
}

export function getApiFormatDisplayLabel(format: ResolvedApiFormat): string {
  if (format === 'gemini') return 'Gemini Native';
  if (format === 'anthropic') return 'Anthropic Native';
  return 'OpenAI-Compatible';
}

export function extractEndpointHostname(endpointUrl: string): string {
  try {
    const parsed = new URL(endpointUrl.trim());
    return parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
  } catch {
    return endpointUrl.trim() || 'Custom Endpoint';
  }
}

function stripCredentialQueryParams(u: URL): void {
  for (const key of Array.from(u.searchParams.keys())) {
    if (CREDENTIAL_QUERY_KEYS.has(key.toLowerCase())) {
      u.searchParams.delete(key);
    }
  }
}

/**
 * Normalizes any user-pasted Base URL or full endpoint URL into the exact
 * chat/completion URL for the detected protocol while preserving safe query parameters
 * and preventing duplicate path segments.
 */
export function normalizeChatEndpointUrl(params: {
  endpointUrl: string;
  format: ResolvedApiFormat;
  modelId: string;
  stream?: boolean;
}): string {
  const rawTrimmed = params.endpointUrl.trim();
  const hasExplicitScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(rawTrimmed);
  const raw = hasExplicitScheme
    ? rawTrimmed
    : /^(localhost|127\.0\.0\.1|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|[a-z0-9-]+\.(local|lan))(?::\d+)?(?:\/|$)/i.test(
        rawTrimmed
      )
    ? `http://${rawTrimmed}`
    : /^[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?(?:\/|$)/i.test(rawTrimmed)
    ? `https://${rawTrimmed}`
    : rawTrimmed;
  const cleanModelId = params.modelId.trim().replace(/^models\//, '');

  if (params.format === 'gemini') {
    const stripped = raw.replace(/\/+$/, '');
    if (stripped.includes(':streamGenerateContent')) {
      try {
        const u = new URL(stripped);
        stripCredentialQueryParams(u);
        if (params.stream && !u.searchParams.has('alt')) {
          u.searchParams.set('alt', 'sse');
        }
        return u.toString();
      } catch {
        return stripped;
      }
    }
    if (stripped.includes(':generateContent')) {
      try {
        const u = new URL(stripped);
        stripCredentialQueryParams(u);
        if (params.stream) {
          u.pathname = u.pathname.replace(
            /:generateContent$/i,
            ':streamGenerateContent'
          );
          if (!u.searchParams.has('alt')) {
            u.searchParams.set('alt', 'sse');
          }
        }
        return u.toString();
      } catch {
        if (params.stream) {
          return stripped.replace(
            /:generateContent$/i,
            ':streamGenerateContent?alt=sse'
          );
        }
        return stripped;
      }
    }
    const actionName = params.stream ? 'streamGenerateContent' : 'generateContent';
    try {
      const u = new URL(stripped);
      stripCredentialQueryParams(u);
      const p = u.pathname.replace(/\/+$/, '');
      if (p === '' || p === '/') {
        u.pathname = `/v1beta/models/${encodeURIComponent(cleanModelId)}:${actionName}`;
      } else if (/\/v1(?:beta|alpha)?$/i.test(p)) {
        u.pathname = `${p}/models/${encodeURIComponent(cleanModelId)}:${actionName}`;
      } else if (/\/models$/i.test(p)) {
        u.pathname = `${p}/${encodeURIComponent(cleanModelId)}:${actionName}`;
      } else {
        u.pathname = `${p}/${encodeURIComponent(cleanModelId)}:${actionName}`;
      }
      if (params.stream && !u.searchParams.has('alt')) {
        u.searchParams.set('alt', 'sse');
      }
      return u.toString();
    } catch {
      const action = params.stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
      return `${stripped}/${encodeURIComponent(cleanModelId)}:${action}`;
    }
  }

  if (params.format === 'anthropic') {
    const stripped = raw.replace(/\/+$/, '');
    try {
      const u = new URL(stripped);
      stripCredentialQueryParams(u);
      const p = u.pathname.replace(/\/+$/, '');
      if (p.endsWith('/messages')) {
        return u.toString();
      }
      if (p === '' || p === '/') {
        u.pathname = '/v1/messages';
      } else {
        u.pathname = `${p}/messages`;
      }
      return u.toString();
    } catch {
      return stripped.endsWith('/messages') ? stripped : `${stripped}/v1/messages`;
    }
  }

  // OpenAI-Compatible (handles bare host, /v1, /openai/v1, /api/v1, /v1beta/openai, Azure query params, or full endpoints)
  const stripped = raw.replace(/\/+$/, '');
  try {
    const u = new URL(stripped);
    stripCredentialQueryParams(u);
    const p = u.pathname.replace(/\/+$/, '');
    if (
      p.endsWith('/chat/completions') ||
      p.endsWith('/completions') ||
      p.endsWith('/responses')
    ) {
      return u.toString();
    }
    if (p === '' || p === '/') {
      // Perplexity serves directly at /chat/completions without /v1
      if (u.hostname.toLowerCase() === 'api.perplexity.ai') {
        u.pathname = '/chat/completions';
      } else {
        u.pathname = '/v1/chat/completions';
      }
    } else if (p.endsWith('/chat')) {
      u.pathname = `${p}/completions`;
    } else {
      u.pathname = `${p}/chat/completions`;
    }
    return u.toString();
  } catch {
    if (stripped.endsWith('/chat/completions')) return stripped;
    return `${stripped}/chat/completions`;
  }
}

/**
 * Derives the provider's `/models` discovery URL from any user-pasted Base URL or full endpoint URL.
 * Preserves safe non-credential query parameters (such as `?api-version=...`) and supports explicit overrides.
 */
export function normalizeModelsEndpointUrl(
  endpointUrl: string,
  format: ResolvedApiFormat,
  modelsEndpointOverride?: string
): string {
  if (modelsEndpointOverride && modelsEndpointOverride.trim()) {
    try {
      const overrideUrl = new URL(modelsEndpointOverride.trim());
      stripCredentialQueryParams(overrideUrl);
      return overrideUrl.toString();
    } catch {
      // fall through to derived path
    }
  }

  const stripped = endpointUrl.trim().replace(/\/+$/, '');

  if (format === 'gemini') {
    try {
      const u = new URL(stripped);
      stripCredentialQueryParams(u);
      u.searchParams.delete('alt');
      const p = u.pathname.replace(/\/+$/, '');
      if (p.includes('/models/')) {
        u.pathname = p.split('/models/')[0] + '/models';
      } else if (p.endsWith('/models')) {
        u.pathname = p;
      } else if (/\/v1(?:beta|alpha)?$/i.test(p)) {
        u.pathname = `${p}/models`;
      } else if (p === '' || p === '/') {
        u.pathname = '/v1beta/models';
      } else {
        u.pathname = `${p}/models`;
      }
      return u.toString();
    } catch {
      return 'https://generativelanguage.googleapis.com/v1beta/models';
    }
  }

  if (format === 'anthropic') {
    try {
      const u = new URL(stripped);
      stripCredentialQueryParams(u);
      const p = u.pathname.replace(/\/+$/, '');
      if (p.endsWith('/messages')) {
        u.pathname = p.replace(/\/messages$/, '/models');
      } else if (p.endsWith('/models')) {
        u.pathname = p;
      } else if (p === '' || p === '/') {
        u.pathname = '/v1/models';
      } else {
        u.pathname = `${p}/models`;
      }
      return u.toString();
    } catch {
      return 'https://api.anthropic.com/v1/models';
    }
  }

  // OpenAI-Compatible
  try {
    const u = new URL(stripped);
    stripCredentialQueryParams(u);
    const p = u.pathname.replace(/\/+$/, '');
    if (p.endsWith('/chat/completions')) {
      u.pathname = p.replace(/\/chat\/completions$/, '/models');
    } else if (p.endsWith('/completions')) {
      u.pathname = p.replace(/\/completions$/, '/models');
    } else if (p.endsWith('/responses')) {
      u.pathname = p.replace(/\/responses$/, '/models');
    } else if (p.endsWith('/models')) {
      u.pathname = p;
    } else if (p === '' || p === '/') {
      u.pathname = '/v1/models';
    } else {
      u.pathname = `${p}/models`;
    }
    return u.toString();
  } catch {
    return stripped;
  }
}
