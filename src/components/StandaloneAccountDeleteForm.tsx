'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'motion/react';
import {
  signInWithGooglePopup,
  signOutFromCloudSync,
  auth,
  onAuthStateChanged,
  User,
} from '@/lib/firebase-client';
import { deleteUserAccount } from '@/lib/account-deletion';
import {
  Trash2,
  CheckCircle2,
  AlertTriangle,
  LogOut,
  Mail,
} from 'lucide-react';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3RippleButton,
  M3Switch,
  M3WavyProgress,
  M3WavySpinner,
} from '@/components/m3/M3ExpressivePrimitives';

export function StandaloneAccountDeleteForm({
  contactEmail,
  appName,
}: {
  contactEmail: string;
  appName: string;
}) {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const [wipeLocal, setWipeLocal] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progressMsg, setProgressMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isDeleted, setIsDeleted] = useState(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
    });
    return () => unsub();
  }, []);

  const handleSignIn = async () => {
    setErrorMsg(null);
    setIsProcessing(true);
    try {
      await signInWithGooglePopup();
    } catch (err: any) {
      if (err?.code !== 'auth/popup-closed-by-user') {
        setErrorMsg(err?.message || 'Google sign-in failed.');
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await signOutFromCloudSync();
      setCurrentUser(null);
      setConfirmText('');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to sign out.');
    }
  };

  const handleExecuteDelete = async () => {
    if (confirmText.trim().toUpperCase() !== 'DELETE' || isProcessing || !currentUser) {
      return;
    }

    setIsProcessing(true);
    setErrorMsg(null);

    try {
      await deleteUserAccount({ wipeLocal }, (msg) => {
        setProgressMsg(msg);
      });
      setIsDeleted(true);
      setCurrentUser(null);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Account deletion failed.');
    } finally {
      setIsProcessing(false);
    }
  };

  if (isDeleted) {
    return (
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={M3_SPRINGS.expressiveDefaultSpatial}
        className="p-8 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] text-center space-y-4 shadow-[0_8px_28px_rgba(48,37,31,0.05)]"
      >
        <div className="w-14 h-14 rounded-full bg-[#E6F4EC] text-[#2E6F4E] mx-auto flex items-center justify-center">
          <CheckCircle2 className="w-7 h-7" />
        </div>
        <div className="space-y-1.5">
          <h2 className="font-heading font-extrabold text-[22px] tracking-[-0.015em] text-[#30251F]">
            Your Account Was Deleted
          </h2>
          <p className="text-[14px] text-[#7A6459] max-w-md mx-auto leading-relaxed">
            All your synchronized conversations, key vault documents, and Google authentication links have been permanently wiped from {appName}&apos;s Firestore database.
          </p>
        </div>
        <div className="pt-2">
          <Link
            href="/"
            className="m3-morph-pill min-h-[44px] px-6 py-2.5 bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] font-semibold text-[14px] inline-flex items-center gap-2 shadow-xs transition-colors"
          >
            Return to Home
          </Link>
        </div>
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...M3_SPRINGS.expressiveDefaultSpatial, delay: 0.06 }}
      className="p-6 sm:p-8 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] shadow-[0_8px_28px_rgba(48,37,31,0.05)] space-y-6"
    >
      <div className="space-y-1">
        <h2 className="font-heading font-extrabold text-[20px] tracking-[-0.015em] text-[#30251F]">
          Online Self-Service Deletion
        </h2>
        <p className="text-[14px] text-[#7A6459]">
          Sign in below with the Google account associated with your {appName} cloud sync data to verify identity and delete your records.
        </p>
      </div>

      {!currentUser ? (
        <div className="p-6 rounded-[24px] bg-[#FFF2E9] border border-[#EBD6C8] text-center space-y-4">
          <p className="text-[14px] text-[#783D28] font-semibold">
            Step 1: Sign in with your Google Account
          </p>
          <M3RippleButton
            type="button"
            tone="warm"
            onClick={handleSignIn}
            disabled={isProcessing}
            className="min-h-[44px] px-6 py-2.5 bg-[#FFFFFF] border border-[#EBD6C8] hover:bg-[#FCECE1] text-[#30251F] font-semibold text-[14px] inline-flex items-center gap-2.5 shadow-xs disabled:opacity-50"
          >
            {isProcessing ? (
              <M3WavySpinner size="sm" />
            ) : (
              <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.34 24 12 24z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.14-1.55.38-2.27V6.58H1.25C.45 8.18 0 9.98 0 12s.45 3.82 1.25 5.42l4.03-3.15z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.34 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z"
                />
              </svg>
            )}
            <span>Sign in with Google</span>
          </M3RippleButton>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="p-4 rounded-[22px] bg-[#FFF8F3] border border-[#EBD6C8] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#783D28]">
                Signed In As
              </div>
              <div className="font-semibold text-[14px] text-[#30251F] truncate">
                {currentUser.email}
              </div>
              <div className="text-[11px] text-[#7A6459] font-mono truncate">
                UID: {currentUser.uid}
              </div>
            </div>
            <M3RippleButton
              type="button"
              tone="warm"
              onClick={handleSignOut}
              disabled={isProcessing}
              className="min-h-[44px] px-4 py-2 border border-[#EBD6C8] bg-[#FFFFFF] hover:bg-[#FCECE1] text-[#7A6459] hover:text-[#30251F] text-[12px] font-semibold inline-flex items-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Switch</span>
            </M3RippleButton>
          </div>

          <div className="p-4 rounded-[22px] bg-[#FBEAE5] border border-[#F5C2B8] space-y-2">
            <div className="flex items-center gap-2 text-[#A84436] font-semibold text-[13px]">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Warning: This action is permanent and irreversible</span>
            </div>
            <p className="text-[13px] text-[#783D28] leading-relaxed">
              Deleting your account immediately purges all encrypted cloud conversation records and synced API-key vaults from Google Cloud Firestore, and revokes your Google account link.
            </p>
          </div>

          <div className="flex items-center justify-between gap-3 p-3.5 rounded-[18px] bg-[#FFF8F3] border border-[#EBD6C8]">
            <span className="text-[13px] text-[#30251F] font-medium">
              Also erase chats, keys and settings stored on this device
            </span>
            <M3Switch
              checked={wipeLocal}
              onChange={setWipeLocal}
              disabled={isProcessing}
              ariaLabel="Also erase local device data"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="standalone-confirm-delete"
              className="block text-[13px] font-medium text-[#7A6459]"
            >
              To confirm account deletion, please type{' '}
              <span className="font-mono font-bold text-[#A84436]">DELETE</span> below:
            </label>
            <input
              id="standalone-confirm-delete"
              type="text"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="Type DELETE to confirm"
              disabled={isProcessing}
              className="w-full min-h-[44px] px-4 py-2 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] text-[14px] text-[#30251F] placeholder:text-[#B59D90] focus:outline-none focus:ring-2 focus:ring-[#A84436]"
            />
          </div>

          {isProcessing && (
            <div className="p-3.5 rounded-[18px] bg-[#FFF2E9] border border-[#EBD6C8] space-y-2">
              <M3WavyProgress label={progressMsg || 'Processing account deletion'} />
              <div className="text-[#783D28] flex items-center gap-2 text-[13px] font-medium">
                <M3WavySpinner size="sm" />
                <span>{progressMsg || 'Processing account deletion...'}</span>
              </div>
            </div>
          )}

          <AnimatePresence>
            {errorMsg && (
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={M3_SPRINGS.expressiveFastEffects}
                role="alert"
                className="p-3.5 rounded-[16px] bg-[#FBEAE5] border border-[#F5C2B8] text-[#A84436] text-[13px]"
              >
                {errorMsg}
              </motion.div>
            )}
          </AnimatePresence>

          <div className="pt-2">
            <M3RippleButton
              type="button"
              tone="light"
              onClick={handleExecuteDelete}
              disabled={confirmText.trim().toUpperCase() !== 'DELETE' || isProcessing}
              className="w-full min-h-[44px] px-5 py-2.5 bg-[#A84436] hover:bg-[#8F3529] text-[#FFFFFF] font-semibold text-[14px] inline-flex items-center justify-center gap-2 shadow-xs disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {isProcessing ? (
                <>
                  <M3WavySpinner size="sm" tone="light" />
                  <span>Deleting Account &amp; Data...</span>
                </>
              ) : (
                <>
                  <Trash2 className="w-4 h-4" />
                  <span>Permanently Delete My Account</span>
                </>
              )}
            </M3RippleButton>
          </div>
        </div>
      )}

      {/* Manual Fallback for Users Who Cannot Sign In */}
      <div className="pt-4 border-t border-[#EBD6C8] space-y-2">
        <h3 className="font-heading font-bold text-[15px] text-[#30251F] flex items-center gap-2">
          <Mail className="w-4 h-4 text-[#DF6842]" />
          <span>Cannot Sign In to Delete?</span>
        </h3>
        <p className="text-[13px] text-[#7A6459] leading-relaxed">
          If you no longer have access to your Google account or experience technical issues, you can email a manual deletion request to{' '}
          <a
            href={`mailto:${contactEmail}?subject=Account%20Deletion%20Request%20-%20${appName}`}
            className="text-[#B8431A] font-semibold hover:underline"
          >
            {contactEmail}
          </a>
          . Manual deletion requests are verified by account email ownership and processed within 30 days.
        </p>
      </div>
    </motion.div>
  );
}
