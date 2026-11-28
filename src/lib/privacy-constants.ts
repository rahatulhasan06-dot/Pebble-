/**
 * PHASE 4 — PRIVACY, TERMS & CONSENT VERSIONING CONSTANTS
 *
 * Bumping PRIVACY_POLICY_VERSION or TERMS_OF_SERVICE_VERSION automatically
 * invalidates previously stored local consent records (`byok_privacy_consent_v1`
 * and `byok_ai_consent_v1`) and prompts users to review and re-accept the updated policy.
 */

export const PRIVACY_POLICY_VERSION = '2026.10.31';
export const TERMS_OF_SERVICE_VERSION = '2026.10.25';

export const PRIVACY_CONSENT_STORAGE_KEY = 'byok_privacy_consent_v1';
export const AI_CONSENT_STORAGE_KEY = 'byok_ai_consent_v1';

export interface StoredPrivacyConsentRecord {
  privacyPolicyVersion: string;
  termsOfServiceVersion: string;
  acceptedAtIso: string;
}
