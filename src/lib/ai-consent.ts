import { ProviderType } from './types';
import {
  PRIVACY_POLICY_VERSION,
  AI_CONSENT_STORAGE_KEY,
} from './privacy-constants';

export { AI_CONSENT_STORAGE_KEY };

export interface AiProviderConsentRecord {
  provider: ProviderType;
  policyVersion: string;
  grantedAt: string;
}

export type AiConsentMap = Partial<Record<ProviderType, AiProviderConsentRecord>>;

export const AI_PROVIDER_DISPLAY_INFO: Record<
  ProviderType,
  {
    name: string;
    privacyPolicyUrl: string;
    passesThroughServerTransit: boolean;
  }
> = {
  gemini: {
    name: 'Google Gemini',
    privacyPolicyUrl: 'https://policies.google.com/privacy',
    passesThroughServerTransit: true,
  },
  openai: {
    name: 'OpenAI',
    privacyPolicyUrl: 'https://openai.com/policies/privacy-policy',
    passesThroughServerTransit: true,
  },
  anthropic: {
    name: 'Anthropic',
    privacyPolicyUrl: 'https://www.anthropic.com/legal/privacy',
    passesThroughServerTransit: true,
  },
  openrouter: {
    name: 'OpenRouter',
    privacyPolicyUrl: 'https://openrouter.ai/privacy',
    passesThroughServerTransit: true,
  },
  custom: {
    name: 'Custom Provider',
    privacyPolicyUrl: '/privacy',
    passesThroughServerTransit: false,
  },
};

function readRawConsentMap(): AiConsentMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(AI_CONSENT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};

    // Support either an array of records or a keyed map of records
    if (Array.isArray(parsed)) {
      const map: AiConsentMap = {};
      for (const item of parsed) {
        if (
          item &&
          typeof item === 'object' &&
          typeof item.provider === 'string' &&
          typeof item.policyVersion === 'string' &&
          typeof item.grantedAt === 'string'
        ) {
          map[item.provider as ProviderType] = {
            provider: item.provider as ProviderType,
            policyVersion: item.policyVersion,
            grantedAt: item.grantedAt,
          };
        }
      }
      return map;
    }

    const map: AiConsentMap = {};
    for (const [k, val] of Object.entries(parsed)) {
      if (
        val &&
        typeof val === 'object' &&
        typeof (val as AiProviderConsentRecord).policyVersion === 'string' &&
        typeof (val as AiProviderConsentRecord).grantedAt === 'string'
      ) {
        map[k as ProviderType] = {
          provider: ((val as AiProviderConsentRecord).provider ||
            k) as ProviderType,
          policyVersion: (val as AiProviderConsentRecord).policyVersion,
          grantedAt: (val as AiProviderConsentRecord).grantedAt,
        };
      }
    }
    return map;
  } catch {
    return {};
  }
}

function writeRawConsentMap(map: AiConsentMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AI_CONSENT_STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(new CustomEvent('pebble-ai-consent-updated'));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Returns the valid consent record for `provider` if and only if
 * `policyVersion === PRIVACY_POLICY_VERSION`. Otherwise returns null.
 */
export function getConsent(
  provider: ProviderType
): AiProviderConsentRecord | null {
  const map = readRawConsentMap();
  const record = map[provider];
  if (!record) return null;
  if (record.policyVersion !== PRIVACY_POLICY_VERSION) {
    return null;
  }
  return record;
}

/**
 * Grants consent for `provider` under the current `PRIVACY_POLICY_VERSION`.
 */
export function grantConsent(provider: ProviderType): AiProviderConsentRecord {
  const map = readRawConsentMap();
  const record: AiProviderConsentRecord = {
    provider,
    policyVersion: PRIVACY_POLICY_VERSION,
    grantedAt: new Date().toISOString(),
  };
  map[provider] = record;
  writeRawConsentMap(map);
  return record;
}

/**
 * Revokes consent for a single `provider`.
 */
export function revokeConsent(provider: ProviderType): void {
  const map = readRawConsentMap();
  delete map[provider];
  writeRawConsentMap(map);
}

/**
 * Revokes consent for all providers and removes `byok_ai_consent_v1`.
 */
export function revokeAll(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(AI_CONSENT_STORAGE_KEY);
    window.dispatchEvent(new CustomEvent('pebble-ai-consent-updated'));
  } catch {
    // Ignore
  }
}

/**
 * Returns whether the given endpoint URL stays on localhost / 127.0.0.1 / [::1].
 * Localhost endpoints skip the external AI data-sharing modal and show a small inline note instead.
 */
export function isLocalhostEndpoint(endpointUrl?: string | null): boolean {
  if (!endpointUrl || typeof endpointUrl !== 'string') return false;
  try {
    const parsed = new URL(endpointUrl.trim());
    const h = parsed.hostname.toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
  } catch {
    return false;
  }
}

type ConsentDialogRequester = (provider: ProviderType) => Promise<boolean>;

let activeDialogRequester: ConsentDialogRequester | null = null;
let auditConsentInterceptor: ((provider: ProviderType) => boolean | Promise<boolean>) | null =
  null;

export function registerAiConsentRequester(
  requester: ConsentDialogRequester | null
): void {
  activeDialogRequester = requester;
}

export function registerAiConsentAuditInterceptor(
  interceptor: ((provider: ProviderType) => boolean | Promise<boolean>) | null
): void {
  auditConsentInterceptor = interceptor;
}

export class AiConsentDeclinedError extends Error {
  public readonly provider: ProviderType;
  public readonly isConsentDeclined = true;
  public readonly code = 'AI_CONSENT_DECLINED';

  constructor(provider: ProviderType) {
    const label = AI_PROVIDER_DISPLAY_INFO[provider]?.name || provider;
    super(
      `AI data-sharing consent for ${label} was not granted. Nothing was sent to ${label}.`
    );
    this.name = 'AiConsentDeclinedError';
    this.provider = provider;
  }
}

/**
 * Requests consent via the mounted `AiConsentProvider` modal if not already granted.
 * Resolves `true` when granted, or `false` when declined.
 */
export async function requestConsent(provider: ProviderType): Promise<boolean> {
  const existing = getConsent(provider);
  if (existing) return true;

  if (auditConsentInterceptor) {
    const allowed = await auditConsentInterceptor(provider);
    if (allowed) {
      grantConsent(provider);
      return true;
    }
    return false;
  }

  if (activeDialogRequester) {
    const allowed = await activeDialogRequester(provider);
    if (allowed) {
      grantConsent(provider);
      return true;
    }
    return false;
  }

  return false;
}

/**
 * Gate that MUST run before every external AI provider call.
 * - Skips the modal ONLY when `endpointUrl` is a localhost / 127.0.0.1 address.
 * - If consent is already valid for `provider`, resolves `true`.
 * - Otherwise opens the blocking AI data-sharing consent dialog and throws `AiConsentDeclinedError`
 *   if the user clicks "Not now" or presses Escape.
 */
export async function ensureAiConsent(
  provider: ProviderType,
  endpointUrl?: string | null
): Promise<boolean> {
  if (isLocalhostEndpoint(endpointUrl)) {
    return true;
  }

  const existing = getConsent(provider);
  if (existing) {
    return true;
  }

  const granted = await requestConsent(provider);
  if (!granted) {
    throw new AiConsentDeclinedError(provider);
  }
  return true;
}
