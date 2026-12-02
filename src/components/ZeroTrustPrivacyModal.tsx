'use client';

import React from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'motion/react';
import { ShieldCheck, Lock, KeyRound, Server, HardDrive, CheckCircle2, X, ExternalLink } from 'lucide-react';
import { M3_SPRINGS } from '@/lib/m3-motion';
import { M3RippleButton } from '@/components/m3/M3ExpressivePrimitives';

export function ZeroTrustPrivacyModal({
  isOpen,
  onClose,
  onOpenSecurityAudit,
}: {
  isOpen: boolean;
  onClose: () => void;
  onOpenSecurityAudit?: () => void;
}) {
  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="zero-trust-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#30251F]/42 backdrop-blur-[3px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="zero-trust-modal-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={M3_SPRINGS.expressiveDefaultSpatial}
            className="w-full max-w-xl rounded-[28px] bg-[#FFF8F3] border border-[#EBD6C8] shadow-[0_24px_64px_rgba(48,37,31,0.18)] overflow-hidden"
          >
            {/* Header */}
            <div className="px-6 py-5 bg-[#FFF2E9] border-b border-[#EBD6C8] flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-[14px] bg-[#FFE1D0] flex items-center justify-center">
                  <ShieldCheck className="w-5 h-5 text-[#783D28]" />
                </div>
                <div>
                  <h2
                    id="zero-trust-modal-title"
                    className="font-heading font-extrabold text-[19px] tracking-[-0.015em] text-[#30251F]"
                  >
                    Zero-Trust BYOK Privacy &amp; Security Guarantee
                  </h2>
                  <p className="text-[13px] text-[#6E584E]">
                    Four architectural guarantees that protect your credentials and data
                  </p>
                </div>
              </div>
              <M3RippleButton
                type="button"
                tone="warm"
                onClick={onClose}
                className="min-h-[44px] min-w-[44px] rounded-[12px] flex items-center justify-center text-[#6E584E] hover:text-[#30251F] hover:bg-[#FCECE1]"
                aria-label="Close Privacy Guarantee"
              >
                <X className="w-4 h-4" />
              </M3RippleButton>
            </div>

            {/* Content Body */}
            <div className="p-6 space-y-3.5 max-h-[70vh] overflow-y-auto">
              {/* Pillar 1 */}
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ ...M3_SPRINGS.expressiveFastSpatial, delay: 0.03 }}
                className="p-4 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] space-y-1.5"
              >
                <div className="flex items-center gap-2.5 text-[#30251F]">
                  <KeyRound className="w-4 h-4 text-[#DF6842]" />
                  <h3 className="font-heading font-bold text-[15px]">
                    1. 100% Bring-Your-Own-Key (BYOK) Architecture
                  </h3>
                </div>
                <p className="text-[13px] text-[#6E584E] leading-relaxed">
                  Pebble ships with <strong>zero pre-bundled AI models</strong> and zero proprietary billing markups. You connect your own API keys directly from Google AI Studio, OpenAI, Anthropic, or OpenRouter, or route requests to your local Ollama server.
                </p>
              </motion.div>

              {/* Pillar 2 */}
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ ...M3_SPRINGS.expressiveFastSpatial, delay: 0.06 }}
                className="p-4 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] space-y-1.5"
              >
                <div className="flex items-center gap-2.5 text-[#30251F]">
                  <Lock className="w-4 h-4 text-[#DF6842]" />
                  <h3 className="font-heading font-bold text-[15px]">
                    2. Client-Side Web Crypto AES-256-GCM Vault
                  </h3>
                </div>
                <p className="text-[13px] text-[#6E584E] leading-relaxed">
                  Your API keys are encrypted locally in your browser using the standard Web Crypto API with <strong>PBKDF2-SHA256 (600,000 iterations)</strong> and AES-256-GCM. Unencrypted keys exist only in volatile RAM during active sessions and are completely wiped after 15 minutes of inactivity or upon clicking Lock Vault.
                </p>
              </motion.div>

              {/* Pillar 3 */}
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ ...M3_SPRINGS.expressiveFastSpatial, delay: 0.09 }}
                className="p-4 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] space-y-1.5"
              >
                <div className="flex items-center gap-2.5 text-[#30251F]">
                  <Server className="w-4 h-4 text-[#DF6842]" />
                  <h3 className="font-heading font-bold text-[15px]">
                    3. Zero Credential Retention &amp; Secure HTTPS Forwarding
                  </h3>
                </div>
                <p className="text-[13px] text-[#6E584E] leading-relaxed">
                  Your key is encrypted in your browser. When you send a message, it travels over HTTPS to this site&apos;s server, which forwards it to the provider and does not store or log it. Local and custom endpoints (for example Ollama) are called directly from your browser.
                </p>
              </motion.div>

              {/* Pillar 4 */}
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ ...M3_SPRINGS.expressiveFastSpatial, delay: 0.12 }}
                className="p-4 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] space-y-1.5"
              >
                <div className="flex items-center gap-2.5 text-[#30251F]">
                  <HardDrive className="w-4 h-4 text-[#DF6842]" />
                  <h3 className="font-heading font-bold text-[15px]">
                    4. Local Browser Persistence &amp; Optional Zero-Knowledge Cloud Sync
                  </h3>
                </div>
                <p className="text-[13px] text-[#6E584E] leading-relaxed">
                  All threads, code projects, audio tracks, and images reside primarily within your browser&apos;s IndexedDB. Account creation is completely optional. If you choose to enable optional Google cloud sync, your chats are encrypted client-side with your personal sync passphrase before reaching Firestore. You can delete cloud records or your account at any time at{' '}
                  <Link href="/account/delete" onClick={onClose} className="text-[#B8431A] font-semibold hover:underline">
                    /account/delete
                  </Link>.
                </p>
              </motion.div>

              {/* Legal Navigation Links */}
              <div className="pt-2 px-1 flex items-center justify-between text-[13px] text-[#6E584E]">
                <Link
                  href="/privacy"
                  onClick={onClose}
                  className="text-[#783D28] font-medium hover:underline inline-flex items-center gap-1"
                >
                  <span>Privacy Policy</span>
                  <ExternalLink className="w-3 h-3" />
                </Link>
                <Link
                  href="/terms"
                  onClick={onClose}
                  className="text-[#783D28] font-medium hover:underline inline-flex items-center gap-1"
                >
                  <span>Terms of Service</span>
                  <ExternalLink className="w-3 h-3" />
                </Link>
                <Link
                  href="/account/delete"
                  onClick={onClose}
                  className="text-[#A84436] font-medium hover:underline inline-flex items-center gap-1"
                >
                  <span>Delete Account</span>
                  <ExternalLink className="w-3 h-3" />
                </Link>
              </div>
            </div>

            {/* Footer */}
            <div className="px-6 py-4 bg-[#FFF2E9] border-t border-[#EBD6C8] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#2E6F4E]">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Audited against OWASP LLM01 &amp; ISO/IEC 27001 Standards</span>
              </div>
              <div className="flex items-center gap-2">
                {onOpenSecurityAudit && (
                  <M3RippleButton
                    type="button"
                    tone="warm"
                    onClick={onOpenSecurityAudit}
                    className="min-h-[44px] px-4 py-1.5 rounded-[12px] bg-[#FFFFFF] hover:bg-[#FFE1D0] border border-[#EBD6C8] text-[#783D28] text-[13px] font-semibold"
                  >
                    Run Security Audit
                  </M3RippleButton>
                )}
                <M3RippleButton
                  type="button"
                  tone="dark"
                  onClick={onClose}
                  className="min-h-[44px] px-5 py-1.5 rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[13px] font-semibold shadow-xs"
                >
                  Understood
                </M3RippleButton>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}


