'use client';

import React from 'react';
import Link from 'next/link';
import { motion } from 'motion/react';
import { ShieldCheck, Lock, FileText, Trash2, Server, KeyRound } from 'lucide-react';
import { PublicPageHeader, PublicPageFooter } from './PublicPageHeader';
import { StandaloneAccountDeleteForm } from './StandaloneAccountDeleteForm';
import {
  PRIVACY_POLICY_VERSION,
  TERMS_OF_SERVICE_VERSION,
} from '@/lib/privacy-constants';
import { M3_SPRINGS } from '@/lib/m3-motion';

function getBrandMeta() {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  return {
    appName: env?.VITE_APP_NAME || 'Pebble: Warm Apricot BYOK AI Studio',
    developerName: env?.VITE_DEVELOPER_NAME || 'Pebble Studio',
    contactEmail: env?.VITE_CONTACT_EMAIL || 'privacy@pebble-studio.local',
  };
}

export function PrivacyPolicyPage() {
  const { appName, developerName, contactEmail } = getBrandMeta();

  return (
    <div className="min-h-dvh bg-[#FFF8F3] text-[#30251F] flex flex-col">
      <PublicPageHeader currentPath="/privacy" />

      <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-8 py-8 sm:py-12 space-y-6">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={M3_SPRINGS.expressiveDefaultSpatial}
          className="space-y-2.5 pb-2"
        >
          <div className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider font-bold text-[#783D28]">
            <ShieldCheck className="w-4 h-4 text-[#DF6842]" aria-hidden="true" />
            <span>Policy Version {PRIVACY_POLICY_VERSION} · Local-First Architecture</span>
          </div>
          <h1 className="font-heading font-extrabold text-[2rem] sm:text-[2.35rem] tracking-[-0.025em] text-[#30251F] leading-tight">
            Privacy Policy
          </h1>
          <p className="text-[0.95rem] text-[#7A6459] leading-relaxed max-w-3xl">
            {appName} (operated by {developerName}) is a Bring-Your-Own-Key (BYOK) multi-workspace AI studio designed around local-first storage and optional zero-knowledge cloud synchronization.
          </p>
        </motion.div>

        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...M3_SPRINGS.expressiveDefaultSpatial, delay: 0.04 }}
          className="p-6 sm:p-7 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] shadow-[0_6px_24px_rgba(48,37,31,0.04)] space-y-3.5"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-[14px] bg-[#FFE1D0] text-[#783D28] flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5" aria-hidden="true" />
            </div>
            <h2 className="font-heading font-extrabold text-[17px] tracking-[-0.015em] text-[#30251F]">
              1. Local BYOK Key Vault &amp; Browser Storage
            </h2>
          </div>
          <p className="text-[0.9375rem] text-[#30251F] leading-relaxed">
            Your provider API keys (Google Gemini, OpenAI, Anthropic, OpenRouter, or custom endpoints) are encrypted in your browser using Web Crypto PBKDF2-SHA256 (600,000 iterations) and AES-256-GCM before being saved locally, or kept exclusively in volatile RAM when memory-only mode is chosen. Conversations and workspace threads are stored locally in IndexedDB on your device.
          </p>
        </motion.section>

        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...M3_SPRINGS.expressiveDefaultSpatial, delay: 0.08 }}
          className="p-6 sm:p-7 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] shadow-[0_6px_24px_rgba(48,37,31,0.04)] space-y-3.5"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-[14px] bg-[#FFE1D0] text-[#783D28] flex items-center justify-center shrink-0">
              <Server className="w-5 h-5" aria-hidden="true" />
            </div>
            <h2 className="font-heading font-extrabold text-[17px] tracking-[-0.015em] text-[#30251F]">
              2. Direct AI Provider Calls &amp; Allowlisted Proxy Fallback
            </h2>
          </div>
          <p className="text-[0.9375rem] text-[#30251F] leading-relaxed">
            When you send a prompt, file attachment, or multimodal request, {appName} asks for explicit per-provider consent and transmits your prompt directly to your selected AI provider over HTTPS. If browser CORS policies require fallback through our server proxy (<code className="font-mono text-[13px] px-1.5 py-0.5 rounded-[6px] bg-[#FFF2E9]">/api/byok-proxy</code>, <code className="font-mono text-[13px] px-1.5 py-0.5 rounded-[6px] bg-[#FFF2E9]">/api/workspace-gateway</code>, or <code className="font-mono text-[13px] px-1.5 py-0.5 rounded-[6px] bg-[#FFF2E9]">/api/byok-media</code>), requests are forwarded exclusively to strict allowlisted provider hosts without logging API keys, prompts, or response bodies.
          </p>
        </motion.section>

        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...M3_SPRINGS.expressiveDefaultSpatial, delay: 0.12 }}
          className="p-6 sm:p-7 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] shadow-[0_6px_24px_rgba(48,37,31,0.04)] space-y-3.5"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-[14px] bg-[#FFE1D0] text-[#783D28] flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5" aria-hidden="true" />
            </div>
            <h2 className="font-heading font-extrabold text-[17px] tracking-[-0.015em] text-[#30251F]">
              3. Optional Google Sign-In &amp; Zero-Knowledge Cloud Sync
            </h2>
          </div>
          <p className="text-[0.9375rem] text-[#30251F] leading-relaxed">
            Cloud sync is strictly opt-in and disabled by default. If you choose to sign in with Google via Firebase Authentication and enable cloud sync, your sync passphrase never leaves your device; conversations and encrypted vault backups are sealed client-side with AES-256-GCM before upload to Firestore. You may revoke sign-in or permanently delete all synced cloud records and your authentication link at any time via the{' '}
            <Link href="/account/delete" className="text-[#A9532F] font-semibold hover:underline">
              Account Deletion page
            </Link>
            .
          </p>
        </motion.section>

        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...M3_SPRINGS.expressiveDefaultSpatial, delay: 0.16 }}
          className="p-6 sm:p-7 rounded-[28px] bg-[#FFF2E9] border border-[#EBD6C8] space-y-3"
        >
          <h2 className="font-heading font-extrabold text-[17px] tracking-[-0.015em] text-[#30251F]">
            Related Policies &amp; Privacy Contact
          </h2>
          <p className="text-sm text-[#7A6459] leading-relaxed">
            Questions or privacy requests can be sent to{' '}
            <a
              href={`mailto:${contactEmail}`}
              className="text-[#A9532F] font-semibold hover:underline"
            >
              {contactEmail}
            </a>
            . Review our{' '}
            <Link href="/terms" className="text-[#A9532F] font-semibold hover:underline">
              Terms of Service
            </Link>{' '}
            or manage your data on the{' '}
            <Link href="/account/delete" className="text-[#A9532F] font-semibold hover:underline">
              Delete Account
            </Link>{' '}
            page.
          </p>
        </motion.section>
      </main>

      <PublicPageFooter />
    </div>
  );
}

export function TermsOfServicePage() {
  const { appName, developerName, contactEmail } = getBrandMeta();

  return (
    <div className="min-h-dvh bg-[#FFF8F3] text-[#30251F] flex flex-col">
      <PublicPageHeader currentPath="/terms" />

      <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-8 py-8 sm:py-12 space-y-6">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={M3_SPRINGS.expressiveDefaultSpatial}
          className="space-y-2.5 pb-2"
        >
          <div className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider font-bold text-[#783D28]">
            <FileText className="w-4 h-4 text-[#DF6842]" aria-hidden="true" />
            <span>Terms Version {TERMS_OF_SERVICE_VERSION} · BYOK Studio</span>
          </div>
          <h1 className="font-heading font-extrabold text-[2rem] sm:text-[2.35rem] tracking-[-0.025em] text-[#30251F] leading-tight">
            Terms of Service
          </h1>
          <p className="text-[0.95rem] text-[#7A6459] leading-relaxed max-w-3xl">
            These Terms govern your access to and use of {appName}, provided by {developerName}. By using the workspace, you agree to these terms and our{' '}
            <Link href="/privacy" className="text-[#A9532F] font-semibold hover:underline">
              Privacy Policy
            </Link>
            .
          </p>
        </motion.div>

        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...M3_SPRINGS.expressiveDefaultSpatial, delay: 0.04 }}
          className="p-6 sm:p-7 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] shadow-[0_6px_24px_rgba(48,37,31,0.04)] space-y-3"
        >
          <h2 className="font-heading font-extrabold text-[17px] tracking-[-0.015em] text-[#30251F]">
            1. Bring-Your-Own-Key (BYOK) Responsibility
          </h2>
          <p className="text-[0.9375rem] text-[#30251F] leading-relaxed">
            You supply and manage your own API keys for third-party AI model providers. You are solely responsible for API billing, rate limits, usage quotas, and compliance with each upstream provider&apos;s acceptable-use policies.
          </p>
        </motion.section>

        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...M3_SPRINGS.expressiveDefaultSpatial, delay: 0.08 }}
          className="p-6 sm:p-7 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] shadow-[0_6px_24px_rgba(48,37,31,0.04)] space-y-3"
        >
          <h2 className="font-heading font-extrabold text-[17px] tracking-[-0.015em] text-[#30251F]">
            2. AI Outputs, Safety &amp; Acceptable Use
          </h2>
          <p className="text-[0.9375rem] text-[#30251F] leading-relaxed">
            AI-generated code, text, images, audio, and video may contain inaccuracies and must be independently verified before production or regulated use. You agree not to misuse the application, attempt to bypass rate limits or host allowlists, or generate unlawful or harmful content. In-app reporting controls are available on assistant outputs.
          </p>
        </motion.section>

        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...M3_SPRINGS.expressiveDefaultSpatial, delay: 0.12 }}
          className="p-6 sm:p-7 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] shadow-[0_6px_24px_rgba(48,37,31,0.04)] space-y-3"
        >
          <h2 className="font-heading font-extrabold text-[17px] tracking-[-0.015em] text-[#30251F]">
            3. Optional Accounts, Termination &amp; Data Control
          </h2>
          <p className="text-[0.9375rem] text-[#30251F] leading-relaxed">
            You may use {appName} locally without signing in, or optionally connect a Google account for encrypted cloud sync. You can export encrypted backups locally or permanently delete your cloud account and synced data at any time on the{' '}
            <Link href="/account/delete" className="text-[#A9532F] font-semibold hover:underline">
              Account Deletion page
            </Link>
            .
          </p>
        </motion.section>

        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...M3_SPRINGS.expressiveDefaultSpatial, delay: 0.16 }}
          className="p-6 sm:p-7 rounded-[28px] bg-[#FFF2E9] border border-[#EBD6C8] space-y-2.5"
        >
          <h2 className="font-heading font-extrabold text-[17px] tracking-[-0.015em] text-[#30251F]">
            Contact
          </h2>
          <p className="text-sm text-[#7A6459] leading-relaxed">
            For questions regarding these terms, contact{' '}
            <a href={`mailto:${contactEmail}`} className="text-[#A9532F] font-semibold hover:underline">
              {contactEmail}
            </a>
            . See also our{' '}
            <Link href="/privacy" className="text-[#A9532F] font-semibold hover:underline">
              Privacy Policy
            </Link>{' '}
            and{' '}
            <Link href="/account/delete" className="text-[#A9532F] font-semibold hover:underline">
              Delete Account
            </Link>
            .
          </p>
        </motion.section>
      </main>

      <PublicPageFooter />
    </div>
  );
}

export function AccountDeletePage() {
  const { appName, contactEmail } = getBrandMeta();

  return (
    <div className="min-h-dvh bg-[#FFF8F3] text-[#30251F] flex flex-col">
      <PublicPageHeader currentPath="/account/delete" />

      <main className="flex-1 w-full max-w-3xl mx-auto px-4 sm:px-8 py-8 sm:py-12 space-y-7">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={M3_SPRINGS.expressiveDefaultSpatial}
          className="space-y-2.5"
        >
          <div className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider font-bold text-[#A84436]">
            <Trash2 className="w-4 h-4" aria-hidden="true" />
            <span>Self-Service Data &amp; Account Erasure</span>
          </div>
          <h1 className="font-heading font-extrabold text-[2rem] sm:text-[2.35rem] tracking-[-0.025em] text-[#30251F] leading-tight">
            Delete Your Account &amp; Cloud Data
          </h1>
          <p className="text-[0.95rem] text-[#7A6459] leading-relaxed">
            Use this page to permanently erase your optional {appName} cloud sync account, encrypted Firestore conversations, and synced vault records. Review our{' '}
            <Link href="/privacy" className="text-[#A9532F] font-semibold hover:underline">
              Privacy Policy
            </Link>{' '}
            and{' '}
            <Link href="/terms" className="text-[#A9532F] font-semibold hover:underline">
              Terms of Service
            </Link>{' '}
            for details on how data is handled.
          </p>
        </motion.div>

        <StandaloneAccountDeleteForm contactEmail={contactEmail} appName={appName} />
      </main>

      <PublicPageFooter />
    </div>
  );
}
