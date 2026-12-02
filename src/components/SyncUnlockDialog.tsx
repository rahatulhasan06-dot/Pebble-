'use client';

import React, { useState, useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Lock, X, Eye, EyeOff, Unlock, AlertCircle } from 'lucide-react';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3RippleButton,
  M3WavyProgress,
} from '@/components/m3/M3ExpressivePrimitives';

interface SyncUnlockDialogProps {
  isOpen: boolean;
  userEmail: string | null;
  isSubmitting: boolean;
  error: string | null;
  retryAfterMs: number;
  onClose: () => void;
  onUnlock: (passphrase: string) => Promise<void>;
}

export function SyncUnlockDialog({
  isOpen,
  userEmail,
  isSubmitting,
  error,
  retryAfterMs,
  onClose,
  onUnlock,
}: SyncUnlockDialogProps) {
  const [passphrase, setPassphrase] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [countdownSec, setCountdownSec] = useState(0);

  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setPassphrase('');
    setShowPassphrase(false);
    const t = setTimeout(() => inputRef.current?.focus(), 60);
    return () => clearTimeout(t);
  }, [isOpen]);

  useEffect(() => {
    if (retryAfterMs <= 0) {
      setCountdownSec(0);
      return;
    }
    setCountdownSec(Math.ceil(retryAfterMs / 1000));
    const interval = setInterval(() => {
      setCountdownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [retryAfterMs]);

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

  const isLockedOut = countdownSec > 0;
  const canSubmit = passphrase.length >= 12 && !isSubmitting && !isLockedOut;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    await onUnlock(passphrase);
  };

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
          aria-labelledby="sync-unlock-dialog-title"
        >
          <motion.div
            ref={dialogRef}
            initial={{ opacity: 0, scale: 0.94, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={M3_SPRINGS.expressiveDefaultSpatial}
            className="pebble-modal-surface w-full max-w-[460px] rounded-[28px] bg-[#FFF8F3] border border-[#EBD6C8] shadow-[0_24px_64px_rgba(48,37,31,0.22)] p-5 sm:p-6 space-y-4 text-[#30251F]"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-[14px] bg-[#FFE1D0] text-[#783D28] flex items-center justify-center shrink-0">
                  <Lock className="w-5 h-5" />
                </div>
                <div>
                  <span className="block font-mono text-[11px] uppercase tracking-wider font-semibold text-[#783D28]">
                    Zero-Knowledge Unlock
                  </span>
                  <h2
                    id="sync-unlock-dialog-title"
                    className="font-heading font-extrabold text-[19px] tracking-[-0.015em] text-[#30251F] leading-tight"
                  >
                    Unlock Cloud Sync
                  </h2>
                  <p className="text-[13px] text-[#7A6459] mt-0.5">
                    {userEmail
                      ? `Enter sync passphrase for ${userEmail}`
                      : 'Enter your 12+ character sync passphrase'}
                  </p>
                </div>
              </div>

              <M3RippleButton
                type="button"
                tone="warm"
                onClick={onClose}
                disabled={isSubmitting}
                className="min-w-[44px] min-h-[44px] rounded-[12px] flex items-center justify-center text-[#7A6459] hover:bg-[#FCECE1] hover:text-[#30251F] disabled:opacity-50"
                ariaLabel="Close unlock sync dialog"
              >
                <X className="w-5 h-5" />
              </M3RippleButton>
            </div>

            {isSubmitting && (
              <M3WavyProgress label="Verifying sync passphrase" />
            )}

            <p className="text-[13px] text-[#5C4A40] leading-relaxed">
              Your synced chats are encrypted with your sync passphrase (separate from
              your API-key vault passphrase). The derived encryption key is kept only
              in memory and locks automatically after 15 minutes of inactivity.
            </p>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="sync-unlock-passphrase"
                  className="block text-[13px] font-semibold text-[#30251F]"
                >
                  Sync Passphrase
                </label>
                <div className="relative">
                  <input
                    ref={inputRef}
                    id="sync-unlock-passphrase"
                    type={showPassphrase ? 'text' : 'password'}
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    autoComplete="current-password"
                    placeholder="Enter your 12+ character sync passphrase…"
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
              </div>

              <AnimatePresence>
                {error && (
                  <motion.div
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={M3_SPRINGS.expressiveFastEffects}
                    role="alert"
                    className="p-3.5 rounded-[12px] bg-[#FBEAE5] border border-[#F5C2B8] text-[13px] text-[#A84436] flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <M3RippleButton
                  type="button"
                  tone="warm"
                  onClick={onClose}
                  disabled={isSubmitting}
                  className="min-h-[44px] px-5 py-2 rounded-[12px] bg-[#FFFFFF] border border-[#EBD6C8] hover:bg-[#FCECE1] text-[14px] font-semibold text-[#30251F] disabled:opacity-50"
                >
                  Cancel
                </M3RippleButton>
                <M3RippleButton
                  type="submit"
                  tone="dark"
                  disabled={!canSubmit}
                  className="min-h-[44px] px-5 py-2 rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] font-semibold text-[14px] flex items-center gap-2 shadow-xs disabled:opacity-50"
                >
                  <Unlock className="w-4 h-4" />
                  <span>
                    {isSubmitting
                      ? 'Verifying…'
                      : isLockedOut
                        ? `Wait ${countdownSec}s…`
                        : 'Unlock & Sync'}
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
