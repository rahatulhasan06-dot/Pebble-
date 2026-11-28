'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'motion/react';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3RippleButton,
  M3Switch,
} from '@/components/m3/M3ExpressivePrimitives';
import {
  ShieldCheck,
  CheckCircle2,
  XCircle,
  ExternalLink,
  Trash2,
  X,
} from 'lucide-react';
import { ProviderType } from '@/lib/types';
import {
  AI_PROVIDER_DISPLAY_INFO,
  AiProviderConsentRecord,
  getConsent,
  grantConsent,
  revokeConsent,
  revokeAll,
  registerAiConsentRequester,
} from '@/lib/ai-consent';
import { PRIVACY_POLICY_VERSION } from '@/lib/privacy-constants';
import { AiConsentDialog } from './AiConsentDialog';

interface AiConsentContextValue {
  requestConsent: (provider: ProviderType) => Promise<boolean>;
  openConsentSettingsModal: () => void;
  consentRefreshTick: number;
}

const AiConsentContext = createContext<AiConsentContextValue>({
  requestConsent: async () => false,
  openConsentSettingsModal: () => {},
  consentRefreshTick: 0,
});

export function useAiConsent() {
  return useContext(AiConsentContext);
}

const ALL_PROVIDERS: ProviderType[] = [
  'gemini',
  'openai',
  'anthropic',
  'openrouter',
  'custom',
];

export function AiConsentProvider({ children }: { children: React.ReactNode }) {
  const [pendingProvider, setPendingProvider] = useState<ProviderType | null>(
    null
  );
  const pendingResolversRef = useRef<Array<(granted: boolean) => void>>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [consentRefreshTick, setConsentRefreshTick] = useState(0);

  const refreshConsents = useCallback(() => {
    setConsentRefreshTick((t) => t + 1);
  }, []);

  const requestConsent = useCallback(
    (provider: ProviderType): Promise<boolean> => {
      const existing = getConsent(provider);
      if (existing) {
        return Promise.resolve(true);
      }

      return new Promise<boolean>((resolve) => {
        pendingResolversRef.current.push(resolve);
        setPendingProvider(provider);
      });
    },
    []
  );

  useEffect(() => {
    registerAiConsentRequester(requestConsent);
    return () => {
      registerAiConsentRequester(null);
    };
  }, [requestConsent]);

  useEffect(() => {
    const onUpdated = () => refreshConsents();
    const onOpenSettings = () => setSettingsOpen(true);
    window.addEventListener('pebble-ai-consent-updated', onUpdated);
    window.addEventListener('pebble-open-ai-consent-settings', onOpenSettings);
    return () => {
      window.removeEventListener('pebble-ai-consent-updated', onUpdated);
      window.removeEventListener(
        'pebble-open-ai-consent-settings',
        onOpenSettings
      );
    };
  }, [refreshConsents]);

  const handleAgree = useCallback(() => {
    if (pendingProvider) {
      grantConsent(pendingProvider);
    }
    const resolvers = pendingResolversRef.current.splice(0);
    setPendingProvider(null);
    refreshConsents();
    for (const r of resolvers) {
      r(true);
    }
  }, [pendingProvider, refreshConsents]);

  const handleDecline = useCallback(() => {
    const resolvers = pendingResolversRef.current.splice(0);
    setPendingProvider(null);
    refreshConsents();
    for (const r of resolvers) {
      r(false);
    }
  }, [refreshConsents]);

  const providerRecords: Record<ProviderType, AiProviderConsentRecord | null> = {
    gemini: getConsent('gemini'),
    openai: getConsent('openai'),
    anthropic: getConsent('anthropic'),
    openrouter: getConsent('openrouter'),
    custom: getConsent('custom'),
  };

  return (
    <AiConsentContext.Provider
      value={{
        requestConsent,
        openConsentSettingsModal: () => setSettingsOpen(true),
        consentRefreshTick,
      }}
    >
      {children}

      <AnimatePresence>
        {pendingProvider && (
          <AiConsentDialog
            key="ai-consent-prompt"
            provider={pendingProvider}
            onAgree={handleAgree}
            onDecline={handleDecline}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {settingsOpen && (
          <motion.div
            key="privacy-consent-settings-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-[125] flex items-center justify-center bg-[#30251F]/50 backdrop-blur-[3px] p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="privacy-ai-consent-settings-title"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={M3_SPRINGS.expressiveDefaultSpatial}
              className="w-full max-w-xl rounded-[28px] bg-[#FFF8F3] border border-[#EBD6C8] shadow-[0_24px_64px_rgba(48,37,31,0.22)] overflow-hidden"
            >
              <div className="px-6 py-5 bg-[#FFF2E9] border-b border-[#EBD6C8] flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-[16px] bg-[#FFE1D0] text-[#783D28] flex items-center justify-center">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <h2
                      id="privacy-ai-consent-settings-title"
                      className="font-heading font-extrabold text-[18px] tracking-[-0.015em] text-[#30251F]"
                    >
                      Privacy &amp; AI Data-Sharing Consent
                    </h2>
                    <p className="text-[12px] text-[#6E584E]">
                      Policy Version {PRIVACY_POLICY_VERSION} · Stored locally in{' '}
                      <code className="font-mono">byok_ai_consent_v1</code>
                    </p>
                  </div>
                </div>
                <M3RippleButton
                  type="button"
                  tone="warm"
                  onClick={() => setSettingsOpen(false)}
                  aria-label="Close Privacy and AI consent settings"
                  className="min-h-[44px] min-w-[44px] hover:bg-[#FCECE1] flex items-center justify-center text-[#6E584E] hover:text-[#30251F]"
                >
                  <X className="w-4 h-4" />
                </M3RippleButton>
              </div>

              <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
                <p className="text-[13px] text-[#6E584E] leading-relaxed">
                  Manage which external AI providers are allowed to receive your
                  prompts, conversation history, attachments, workspace
                  instructions, and API key headers. Revoking consent immediately
                  blocks outgoing calls to that provider until you agree again.
                </p>

                <div className="space-y-2.5">
                  {ALL_PROVIDERS.map((prov) => {
                    const info = AI_PROVIDER_DISPLAY_INFO[prov];
                    const rec = providerRecords[prov];
                    return (
                      <div
                        key={prov}
                        className="p-4 rounded-[20px] bg-[#FFFFFF] border border-[#EBD6C8] flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-heading font-bold text-[14px] text-[#30251F]">
                              {info.name}
                            </span>
                            {rec ? (
                              <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#2E6F4E]">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Consented
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#6E584E]">
                                <XCircle className="w-3.5 h-3.5" />
                                Not granted
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#6E584E] mt-0.5">
                            {rec
                              ? `Granted ${new Date(
                                  rec.grantedAt
                                ).toLocaleString()} (v${rec.policyVersion})`
                              : 'Will ask before sending any data'}
                          </div>
                        </div>

                        <M3Switch
                          checked={Boolean(rec)}
                          onChange={(next) => {
                            if (next) grantConsent(prov);
                            else revokeConsent(prov);
                            refreshConsents();
                          }}
                          ariaLabel={`Toggle AI data-sharing consent for ${info.name}`}
                        />
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#EBD6C8]">
                  <div className="flex flex-wrap items-center gap-3 text-[12px]">
                    <Link
                      href="/privacy"
                      onClick={() => setSettingsOpen(false)}
                      className="min-h-[44px] inline-flex items-center gap-1 font-semibold text-[#783D28] underline hover:text-[#30251F]"
                    >
                      <span>Privacy Policy</span>
                      <ExternalLink className="w-3 h-3" />
                    </Link>
                    <Link
                      href="/terms"
                      onClick={() => setSettingsOpen(false)}
                      className="min-h-[44px] inline-flex items-center gap-1 font-semibold text-[#783D28] underline hover:text-[#30251F]"
                    >
                      <span>Terms of Service</span>
                      <ExternalLink className="w-3 h-3" />
                    </Link>
                    <Link
                      href="/account/delete"
                      onClick={() => setSettingsOpen(false)}
                      className="min-h-[44px] inline-flex items-center gap-1 font-semibold text-[#A84436] underline hover:text-[#30251F]"
                    >
                      <span>Delete Account &amp; Data</span>
                      <ExternalLink className="w-3 h-3" />
                    </Link>
                  </div>

                  <M3RippleButton
                    type="button"
                    tone="warm"
                    onClick={() => {
                      revokeAll();
                      refreshConsents();
                    }}
                    className="min-h-[44px] px-4 py-1.5 border border-[#A84436]/30 bg-[#FBEAE5] hover:bg-[#F5C2B8] text-[#A84436] text-[12px] font-semibold inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Revoke All</span>
                  </M3RippleButton>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </AiConsentContext.Provider>
  );
}
