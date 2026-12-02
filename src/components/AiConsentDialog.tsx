'use client';

import React, { useEffect, useRef } from 'react';
import Link from 'next/link';
import { motion } from 'motion/react';
import {
  ShieldCheck,
  ExternalLink,
  Lock,
  FileText,
  KeyRound,
  MessageSquare,
  Paperclip,
  Sparkles,
} from 'lucide-react';
import { ProviderType } from '@/lib/types';
import { AI_PROVIDER_DISPLAY_INFO } from '@/lib/ai-consent';
import { PRIVACY_POLICY_VERSION } from '@/lib/privacy-constants';
import { M3_SPRINGS } from '@/lib/m3-motion';
import { M3RippleButton } from '@/components/m3/M3ExpressivePrimitives';

export interface AiConsentDialogProps {
  provider: ProviderType;
  onAgree: () => void;
  onDecline: () => void;
}

export function AiConsentDialog({
  provider,
  onAgree,
  onDecline,
}: AiConsentDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const info =
    AI_PROVIDER_DISPLAY_INFO[provider] || AI_PROVIDER_DISPLAY_INFO.custom;

  // Focus trap + Escape = decline
  useEffect(() => {
    dialogRef.current?.querySelector<HTMLButtonElement>('[data-m3-agree]')?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onDecline();
        return;
      }

      if (e.key === 'Tab' && dialogRef.current) {
        const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];

        if (e.shiftKey) {
          if (document.activeElement === first) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onDecline]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-[#30251F]/45 backdrop-blur-[3px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-consent-dialog-title"
      aria-describedby="ai-consent-dialog-desc"
    >
      <motion.div
        ref={dialogRef}
        initial={{ opacity: 0, scale: 0.94, y: 14 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        transition={M3_SPRINGS.expressiveDefaultSpatial}
        className="w-full max-w-lg rounded-[28px] bg-[#FFF8F3] border border-[#EBD6C8] shadow-[0_24px_64px_rgba(48,37,31,0.20)] overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-5 bg-[#FFF2E9] border-b border-[#EBD6C8] flex items-center gap-3">
          <div className="w-11 h-11 rounded-[14px] bg-[#FFE1D0] text-[#783D28] flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <span className="inline-block font-mono text-[11px] uppercase tracking-wider font-semibold text-[#783D28]">
              AI Data-Sharing Consent · Policy v{PRIVACY_POLICY_VERSION}
            </span>
            <h2
              id="ai-consent-dialog-title"
              className="font-heading font-extrabold text-[18px] tracking-[-0.015em] text-[#30251F]"
            >
              Send workspace data to {info.name}?
            </h2>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 space-y-4 text-[13px] text-[#30251F] max-h-[78vh] overflow-y-auto">
          <p id="ai-consent-dialog-desc" className="leading-relaxed">
            Your permission is required{' '}
            <strong className="font-semibold text-[#783D28]">
              to generate a reply from {info.name}
            </strong>
            . Before this request leaves your device, please review the exact
            data that will be transmitted to{' '}
            <strong className="font-semibold">{info.name}</strong>:
          </p>

          <ul className="space-y-2.5 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] p-4 text-[13px]">
            <li className="flex items-start gap-2.5">
              <MessageSquare className="w-4 h-4 text-[#DF6842] shrink-0 mt-0.5" />
              <span>
                <strong>Your message text</strong> (the prompt or query you
                entered)
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Sparkles className="w-4 h-4 text-[#DF6842] shrink-0 mt-0.5" />
              <span>
                <strong>Earlier messages in the conversation</strong> (excluding
                any hidden or error turns)
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Paperclip className="w-4 h-4 text-[#DF6842] shrink-0 mt-0.5" />
              <span>
                <strong>Attached files, images, or audio</strong> you added to
                this request
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <FileText className="w-4 h-4 text-[#DF6842] shrink-0 mt-0.5" />
              <span>
                <strong>The workspace instructions</strong> (system prompt and
                active workspace parameters)
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <KeyRound className="w-4 h-4 text-[#DF6842] shrink-0 mt-0.5" />
              <span>
                <strong>Your API key as an authorization header</strong> (sent
                strictly in HTTP headers, never in URLs)
              </span>
            </li>
          </ul>

          <div className="rounded-[14px] bg-[#FCECE1] border border-[#EBD6C8] p-3.5 text-[12px] text-[#783D28] leading-relaxed flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-[#783D28] shrink-0 mt-0.5" />
            <div>
              For <strong>Google Gemini</strong>, <strong>OpenAI</strong>,{' '}
              <strong>Anthropic</strong>, and <strong>OpenRouter</strong>, the
              request passes through this site&apos;s server in transit without
              being stored or logged. You can revoke consent for any provider at
              any time from the sidebar footer menu.
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[12px]">
            <Link
              href="/privacy"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-[#783D28] underline hover:text-[#30251F] min-h-[44px] px-1"
            >
              <span>Read our Privacy Policy</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </Link>

            {info.privacyPolicyUrl.startsWith('http') && (
              <a
                href={info.privacyPolicyUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-[#783D28] underline hover:text-[#30251F] min-h-[44px] px-1"
              >
                <span>{info.name} Privacy Policy</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 bg-[#FFF2E9] border-t border-[#EBD6C8] flex flex-wrap items-center justify-end gap-2.5">
          <M3RippleButton
            type="button"
            tone="warm"
            onClick={onDecline}
            className="min-h-[44px] px-5 py-2 rounded-[12px] bg-[#FFFFFF] hover:bg-[#FCECE1] border border-[#EBD6C8] text-[#30251F] text-[13px] font-semibold"
          >
            Not now
          </M3RippleButton>
          <M3RippleButton
            type="button"
            tone="dark"
            data-m3-agree="true"
            onClick={onAgree}
            className="min-h-[44px] px-5 py-2 rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[14px] font-semibold shadow-xs"
          >
            I agree and continue
          </M3RippleButton>
        </div>
      </motion.div>
    </motion.div>
  );
}

