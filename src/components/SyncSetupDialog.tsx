'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'motion/react';
import {
  Shield,
  Lock,
  X,
  Eye,
  EyeOff,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import { evaluatePassphraseStrength } from '@/lib/cloud-crypto';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3RippleButton,
  M3Switch,
  M3WavyProgress,
} from '@/components/m3/M3ExpressivePrimitives';

interface SyncSetupDialogProps {
  isOpen: boolean;
  userEmail: string | null;
  isSubmitting: boolean;
  error: string | null;
  onClose: () => void;
  onConfirmSetup: (passphrase: string, alsoSyncKeys: boolean) => Promise<void>;
}

export function SyncSetupDialog({
  isOpen,
  userEmail,
  isSubmitting,
  error,
  onClose,
  onConfirmSetup,
}: SyncSetupDialogProps) {
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [consentChecked, setConsentChecked] = useState(false);
  const [alsoSyncKeys, setAlsoSyncKeys] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const firstInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setPassphrase('');
    setConfirmPassphrase('');
    setShowPassphrase(false);
    setConsentChecked(false);
    setAlsoSyncKeys(false);
    setLocalError(null);
    const t = setTimeout(() => firstInputRef.current?.focus(), 60);
    return () => clearTimeout(t);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  const strength = evaluatePassphraseStrength(passphrase);
  const passphrasesMatch =
    passphrase.length >= 12 && passphrase === confirmPassphrase;
  const canSubmit =
    strength.isValid && passphrasesMatch && consentChecked && !isSubmitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (!strength.isValid) {
      setLocalError('Sync passphrase must be at least 12 characters.');
      return;
    }
    if (passphrase !== confirmPassphrase) {
      setLocalError('Passphrases do not match.');
      return;
    }
    if (!consentChecked) {
      setLocalError('Please confirm the sync disclosure checkbox to continue.');
      return;
    }
    await onConfirmSetup(passphrase, alsoSyncKeys);
  };

  const displayError = error || localError;

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="pebble-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#30251F]/45 backdrop-blur-[3px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sync-setup-dialog-title"
        >
          <motion.div
            ref={dialogRef}
            initial={{ opacity: 0, scale: 0.94, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={M3_SPRINGS.expressiveDefaultSpatial}
            className="pebble-modal-surface w-full max-w-[540px] max-h-[92vh] overflow-y-auto rounded-[28px] bg-[#FFF8F3] border border-[#EBD6C8] shadow-[0_24px_64px_rgba(48,37,31,0.22)] p-5 sm:p-6 space-y-5 text-[#30251F]"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-[14px] bg-[#FFE1D0] text-[#783D28] flex items-center justify-center shrink-0">
                  <Lock className="w-5 h-5" />
                </div>
                <div>
                  <span className="block font-mono text-[11px] uppercase tracking-wider font-semibold text-[#783D28]">
                    End-to-End Encrypted Cloud Sync
                  </span>
                  <h2
                    id="sync-setup-dialog-title"
                    className="font-heading font-extrabold text-[19px] tracking-[-0.015em] text-[#30251F] leading-tight"
                  >
                    Enable Zero-Knowledge Chat Sync
                  </h2>
                  <p className="text-[13px] text-[#7A6459] mt-0.5">
                    {userEmail
                      ? `Signed in as ${userEmail}`
                      : 'Encrypt chats on your device before cloud storage'}
                  </p>
                </div>
              </div>

              <M3RippleButton
                type="button"
                tone="warm"
                onClick={onClose}
                disabled={isSubmitting}
                className="min-w-[44px] min-h-[44px] rounded-[12px] flex items-center justify-center text-[#7A6459] hover:bg-[#FCECE1] hover:text-[#30251F] disabled:opacity-50"
                ariaLabel="Close sync setup dialog"
              >
                <X className="w-5 h-5" />
              </M3RippleButton>
            </div>

            {isSubmitting && (
              <M3WavyProgress label="Deriving encryption key and enabling cloud sync" />
            )}

            {/* Disclosure Box */}
            <div className="p-4 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] space-y-2.5 text-[13px] leading-relaxed">
              <div className="font-heading font-bold text-[#30251F] flex items-center gap-2">
                <Shield className="w-4 h-4 text-[#DF6842] shrink-0" />
                <span>What is uploaded and where it is stored</span>
              </div>
              <ul className="list-disc pl-5 space-y-1.5 text-[#5C4A40] text-[13px]">
                <li>
                  <strong>Encrypted on your device first:</strong> Conversation titles
                  and messages are encrypted with AES-256-GCM (PBKDF2-SHA256, 600,000
                  iterations) in your browser before upload.
                </li>
                <li>
                  <strong>Unencrypted routing metadata:</strong> Thread IDs, workspace
                  IDs, and update timestamps are stored alongside the ciphertext for
                  syncing.
                </li>
                <li>
                  <strong>Where it is stored:</strong> Google Cloud Firestore in this
                  app&apos;s Firebase project. Your Google email address and user ID
                  are processed by Google/Firebase Authentication.
                </li>
                <li>
                  <strong>API-key vault sync is off by default:</strong> Your encrypted
                  API key profiles stay on this device unless you explicitly turn on
                  key sync below.
                </li>
              </ul>
              <div className="pt-1 text-[12px]">
                Read full details in our{' '}
                <Link
                  href="/privacy"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-[#B8431A] underline hover:text-[#783D28]"
                >
                  Privacy Policy
                </Link>
                .
              </div>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Passphrase Warning */}
              <div className="p-3.5 rounded-[14px] bg-[#FCECE1] border border-[#EBD6C8] flex items-start gap-2.5 text-[13px] text-[#783D28]">
                <AlertTriangle className="w-4 h-4 text-[#DF6842] shrink-0 mt-0.5" />
                <span>
                  <strong>Separate sync passphrase:</strong> Choose a passphrase
                  separate from your API-key vault passphrase.{' '}
                  <strong>
                    If you forget it, synced chats cannot be recovered. Chats on your
                    devices are not affected.
                  </strong>
                </span>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="sync-setup-passphrase"
                  className="block text-[13px] font-semibold text-[#30251F]"
                >
                  Create Sync Passphrase (minimum 12 characters)
                </label>
                <div className="relative">
                  <input
                    ref={firstInputRef}
                    id="sync-setup-passphrase"
                    type={showPassphrase ? 'text' : 'password'}
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    autoComplete="new-password"
                    placeholder="Enter at least 12 characters…"
                    className="w-full min-h-[44px] px-4 py-2.5 pr-12 rounded-[12px] bg-[#FFFFFF] border border-[#E5CFC0] text-[14px] text-[#30251F] focus:outline-none focus:border-[#DF6842] focus:ring-2 focus:ring-[#DF6842]/20"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassphrase((v) => !v)}
                    className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] rounded-[8px] flex items-center justify-center text-[#7A6459] hover:text-[#30251F] hover:bg-[#FCECE1] cursor-pointer"
                    aria-label={
                      showPassphrase ? 'Hide sync passphrase' : 'Show sync passphrase'
                    }
                  >
                    {showPassphrase ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>

                <div className="flex items-center justify-between text-[12px] pt-0.5">
                  <span
                    className={
                      strength.isValid
                        ? 'text-[#2E6F4E] font-medium'
                        : 'text-[#7A6459]'
                    }
                  >
                    {strength.feedback}
                  </span>
                  <span className="font-mono text-[#7A6459] tabular-nums">
                    {passphrase.length} chars
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="sync-setup-confirm"
                  className="block text-[13px] font-semibold text-[#30251F]"
                >
                  Confirm Sync Passphrase
                </label>
                <input
                  id="sync-setup-confirm"
                  type={showPassphrase ? 'text' : 'password'}
                  value={confirmPassphrase}
                  onChange={(e) => setConfirmPassphrase(e.target.value)}
                  autoComplete="new-password"
                  placeholder="Re-enter your sync passphrase…"
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-[12px] bg-[#FFFFFF] border border-[#E5CFC0] text-[14px] text-[#30251F] focus:outline-none focus:border-[#DF6842] focus:ring-2 focus:ring-[#DF6842]/20"
                  required
                />
                {confirmPassphrase.length > 0 && (
                  <p
                    className={`text-[12px] ${
                      passphrasesMatch
                        ? 'text-[#2E6F4E] font-medium'
                        : 'text-[#A84436]'
                    }`}
                  >
                    {passphrasesMatch
                      ? 'Passphrases match.'
                      : 'Passphrases do not match yet.'}
                  </p>
                )}
              </div>

              {/* Optional encrypted key vault toggle (off by default) */}
              <div className="flex items-center justify-between gap-3 p-3.5 rounded-[14px] bg-[#FFFFFF] border border-[#EBD6C8]">
                <span className="text-[13px] text-[#30251F] leading-snug">
                  <strong className="block">
                    Also sync my encrypted API keys (optional, off by default)
                  </strong>
                  <span className="text-[#7A6459]">
                    Uploads only profiles saved in your AES-256-GCM local vault (never
                    session-only RAM keys).
                  </span>
                </span>
                <M3Switch
                  checked={alsoSyncKeys}
                  onChange={setAlsoSyncKeys}
                  disabled={isSubmitting}
                  ariaLabel="Also sync encrypted API keys"
                />
              </div>

              {/* Required opt-in switch */}
              <div className="flex items-center justify-between gap-3 p-3.5 rounded-[14px] bg-[#FFF2E9] border border-[#E5CFC0]">
                <span className="text-[13px] text-[#30251F] leading-snug">
                  I understand that my encrypted chats (and unencrypted workspace IDs
                  and timestamps) will be stored in Google Cloud Firestore, and that
                  forgotten sync passphrases cannot be recovered.
                </span>
                <M3Switch
                  checked={consentChecked}
                  onChange={setConsentChecked}
                  disabled={isSubmitting}
                  ariaLabel="Confirm cloud sync storage and non-recoverable passphrase"
                />
              </div>

              <AnimatePresence>
                {displayError && (
                  <motion.div
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={M3_SPRINGS.expressiveFastEffects}
                    role="alert"
                    className="p-3.5 rounded-[12px] bg-[#FBEAE5] border border-[#F5C2B8] text-[13px] text-[#A84436]"
                  >
                    {displayError}
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <M3RippleButton
                  type="button"
                  tone="warm"
                  onClick={onClose}
                  disabled={isSubmitting}
                  className="min-h-[44px] px-5 py-2 rounded-[12px] bg-[#FFFFFF] border border-[#EBD6C8] hover:bg-[#FCECE1] text-[14px] font-semibold text-[#30251F] disabled:opacity-50"
                >
                  Keep Sync Off
                </M3RippleButton>
                <M3RippleButton
                  type="submit"
                  tone="dark"
                  disabled={!canSubmit}
                  className="min-h-[44px] px-5 py-2 rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] font-semibold text-[14px] flex items-center gap-2 shadow-xs disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {isSubmitting ? 'Deriving Key & Enabling…' : 'Enable Encrypted Sync'}
                  </span>
                </M3RippleButton>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
