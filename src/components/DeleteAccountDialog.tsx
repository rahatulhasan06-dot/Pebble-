'use client';

import React, { useState, useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Trash2,
  X,
  Download,
  CheckCircle2,
  ShieldAlert,
} from 'lucide-react';
import { deleteCloudData, deleteUserAccount, purgeAllLocalData } from '@/lib/account-deletion';
import { auth } from '@/lib/firebase-client';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3RippleButton,
  M3Switch,
  M3WavyProgress,
  M3WavySpinner,
} from '@/components/m3/M3ExpressivePrimitives';

interface DeleteAccountDialogProps {
  isOpen: boolean;
  onClose: () => void;
  mode: 'cloud_data' | 'account';
  onSuccess: (mode: 'cloud_data' | 'account', localWiped?: boolean) => void;
  onLocalDataWiped?: () => void;
  onTriggerExport?: () => void;
}

export function DeleteAccountDialog({
  isOpen,
  onClose,
  mode,
  onSuccess,
  onLocalDataWiped,
  onTriggerExport,
}: DeleteAccountDialogProps) {
  const [deleteConfirmationText, setDeleteConfirmationText] = useState('');
  const [wipeLocalData, setWipeLocalData] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progressMessage, setProgressMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isComplete, setIsComplete] = useState(false);
  const [localDataPurgedAfterward, setLocalDataPurgedAfterward] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setDeleteConfirmationText('');
      setWipeLocalData(false);
      setIsProcessing(false);
      setProgressMessage('');
      setErrorMessage(null);
      setIsComplete(false);
      setLocalDataPurgedAfterward(false);
      setTimeout(() => {
        inputRef.current?.focus();
      }, 60);
    }
  }, [isOpen, mode]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isProcessing) {
        onClose();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];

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
  }, [isOpen, isProcessing, onClose]);

  const isConfirmed =
    mode === 'cloud_data' || deleteConfirmationText.trim().toUpperCase() === 'DELETE';

  const handleExecuteDeletion = async () => {
    if (!isConfirmed || isProcessing) return;

    setIsProcessing(true);
    setErrorMessage(null);

    const uid = auth.currentUser?.uid;
    if (!uid) {
      setErrorMessage('No active signed-in session detected. Please sign in to proceed.');
      setIsProcessing(false);
      return;
    }

    try {
      if (mode === 'cloud_data') {
        await deleteCloudData(uid, (msg) => {
          setProgressMessage(msg);
        });
        setIsComplete(true);
        onSuccess('cloud_data', false);
      } else {
        await deleteUserAccount(
          { wipeLocal: wipeLocalData },
          (msg) => {
            setProgressMessage(msg);
          }
        );
        if (wipeLocalData) {
          onLocalDataWiped?.();
        }
        setIsComplete(true);
        onSuccess('account', wipeLocalData);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'An error occurred during deletion.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handlePurgeLocalDataAfterward = async () => {
    setErrorMessage(null);
    try {
      await purgeAllLocalData();
      onLocalDataWiped?.();
      setLocalDataPurgedAfterward(true);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to erase local data.');
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-dialog-title"
          className="pebble-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#30251F]/45 backdrop-blur-[3px]"
        >
          <motion.div
            ref={dialogRef}
            initial={{ opacity: 0, scale: 0.94, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={M3_SPRINGS.expressiveDefaultSpatial}
            className="pebble-modal-surface w-full max-w-lg bg-[#FFF8F3] border border-[#EBD6C8] rounded-[28px] shadow-[0_24px_64px_rgba(48,37,31,0.22)] overflow-hidden flex flex-col"
          >
            {/* Header */}
            <div className="px-6 py-4 border-b border-[#EBD6C8] flex items-center justify-between bg-[#FFF2E9]">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-[12px] bg-[#FBEAE5] text-[#A84436] flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <span className="block font-mono text-[11px] uppercase tracking-wider font-semibold text-[#A84436]">
                    Permanent Action
                  </span>
                  <h2
                    id="delete-dialog-title"
                    className="font-heading font-extrabold text-[18px] tracking-[-0.015em] text-[#30251F]"
                  >
                    {mode === 'cloud_data' ? 'Delete Cloud Data' : 'Delete Account'}
                  </h2>
                  <p className="text-[12px] text-[#7A6459]">
                    {mode === 'cloud_data'
                      ? 'Remove your cloud threads and synced key vault'
                      : 'Permanently remove your cloud data and Google sign-in link'}
                  </p>
                </div>
              </div>
              {!isProcessing && (
                <M3RippleButton
                  type="button"
                  tone="warm"
                  onClick={onClose}
                  className="min-h-[44px] min-w-[44px] rounded-[12px] text-[#7A6459] hover:bg-[#FCECE1] hover:text-[#30251F] flex items-center justify-center"
                  ariaLabel="Close dialog"
                >
                  <X className="w-4 h-4" />
                </M3RippleButton>
              )}
            </div>

            {/* Content Body */}
            <div className="p-6 space-y-4 overflow-y-auto max-h-[75vh]">
              {isComplete ? (
                <motion.div
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={M3_SPRINGS.expressiveDefaultSpatial}
                  className="space-y-4 py-3 text-center"
                >
                  <div className="w-12 h-12 rounded-[14px] bg-[#E6F4EC] text-[#2E6F4E] mx-auto flex items-center justify-center">
                    <CheckCircle2 className="w-6 h-6" />
                  </div>
                  <div className="space-y-1.5">
                    <h3 className="font-heading font-extrabold text-[19px] text-[#30251F]">
                      {mode === 'cloud_data' ? 'Cloud Data Deleted' : 'Your Account Was Deleted'}
                    </h3>
                    <p className="text-[14px] text-[#7A6459] max-w-sm mx-auto">
                      {mode === 'cloud_data'
                        ? 'All cloud threads and synced vault entries have been completely removed from Firestore. Your local data remains intact and sync is now turned off.'
                        : 'Your cloud data and Google account link have been permanently deleted. Pebble continues to work locally in this browser without an account.'}
                    </p>
                  </div>

                  {mode === 'account' && !wipeLocalData && !localDataPurgedAfterward && (
                    <div className="mt-4 p-4 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] text-left space-y-2.5">
                      <p className="text-[13px] text-[#7A6459]">
                        Local chats and vault keys are still saved on this device. If you wish to wipe them now:
                      </p>
                      <M3RippleButton
                        type="button"
                        tone="warm"
                        onClick={handlePurgeLocalDataAfterward}
                        className="min-h-[44px] px-4 py-2 rounded-[10px] bg-[#FBEAE5] text-[#A84436] hover:bg-[#F5C2B8] text-[13px] font-semibold inline-flex items-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Erase local data now</span>
                      </M3RippleButton>
                    </div>
                  )}

                  {localDataPurgedAfterward && (
                    <div className="p-3.5 rounded-[14px] bg-[#E6F4EC] text-[#2E6F4E] text-[13px] font-medium">
                      ✓ Local device data, IndexedDB stores, and storage caches have been wiped.
                    </div>
                  )}

                  <div className="pt-2">
                    <M3RippleButton
                      type="button"
                      tone="dark"
                      onClick={onClose}
                      className="min-h-[44px] w-full px-5 py-2.5 rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] font-semibold text-[14px] shadow-xs"
                    >
                      Done
                    </M3RippleButton>
                  </div>
                </motion.div>
              ) : (
                <>
                  {/* Disclosure of What is Deleted vs Retained */}
                  <div className="space-y-3">
                    <div className="p-4 rounded-[16px] bg-[#FBEAE5] border border-[#F5C2B8] space-y-2">
                      <div className="flex items-center gap-2 text-[#A84436] font-semibold text-[13px]">
                        <ShieldAlert className="w-4 h-4 shrink-0" />
                        <span>What will be deleted:</span>
                      </div>
                      <ul className="text-[13px] text-[#783D28] space-y-1 list-disc list-inside">
                        <li>All encrypted chat records stored in Google Cloud Firestore</li>
                        <li>Your synced encrypted API-key vault in Firestore (if enabled)</li>
                        <li>Your cloud sync credentials and sync metadata</li>
                        {mode === 'account' && (
                          <li>Your Google sign-in authentication link to this application</li>
                        )}
                      </ul>
                    </div>

                    <div className="p-4 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] space-y-2">
                      <div className="text-[13px] font-semibold text-[#783D28]">
                        What will NOT be deleted:
                      </div>
                      <ul className="text-[13px] text-[#7A6459] space-y-1 list-disc list-inside">
                        <li>Data or prompts already transmitted to third-party AI model providers</li>
                        <li>Chats or vaults saved on your other devices</li>
                        <li>
                          Local data on this device{' '}
                          {mode === 'account' &&
                            '(unless you toggle the local erase switch below)'}
                        </li>
                      </ul>
                    </div>
                  </div>

                  {mode === 'account' && (
                    <div className="space-y-3 pt-1">
                      {onTriggerExport && (
                        <div className="flex justify-end">
                          <M3RippleButton
                            type="button"
                            tone="warm"
                            onClick={onTriggerExport}
                            className="min-h-[44px] px-3.5 rounded-[12px] text-[12px] font-semibold text-[#783D28] hover:bg-[#FCECE1] inline-flex items-center gap-1.5"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Download a backup first</span>
                          </M3RippleButton>
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-3 p-3.5 rounded-[14px] bg-[#FFFFFF] border border-[#EBD6C8]">
                        <span className="text-[13px] text-[#30251F] font-medium leading-snug">
                          Also erase chats, keys and settings stored on this device
                        </span>
                        <M3Switch
                          checked={wipeLocalData}
                          onChange={setWipeLocalData}
                          disabled={isProcessing}
                          ariaLabel="Also erase local chats, keys and settings"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="confirm-delete-input"
                          className="block text-[13px] font-medium text-[#7A6459]"
                        >
                          To confirm account deletion, please type{' '}
                          <span className="font-mono font-bold text-[#A84436]">DELETE</span> below:
                        </label>
                        <input
                          id="confirm-delete-input"
                          ref={inputRef}
                          type="text"
                          value={deleteConfirmationText}
                          onChange={(e) => setDeleteConfirmationText(e.target.value)}
                          placeholder="Type DELETE to confirm"
                          disabled={isProcessing}
                          className="w-full min-h-[44px] px-4 py-2 rounded-[12px] bg-[#FFFFFF] border border-[#EBD6C8] text-[14px] text-[#30251F] placeholder:text-[#B59D90] focus:outline-none focus:ring-2 focus:ring-[#A84436]"
                        />
                      </div>
                    </div>
                  )}

                  {/* Error Banner */}
                  <AnimatePresence>
                    {errorMessage && (
                      <motion.div
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={M3_SPRINGS.expressiveFastEffects}
                        role="alert"
                        className="p-3.5 rounded-[14px] bg-[#FBEAE5] border border-[#F5C2B8] text-[#A84436] text-[13px]"
                      >
                        {errorMessage}
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Progress State */}
                  {isProcessing && (
                    <div className="p-3.5 rounded-[14px] bg-[#FFF2E9] border border-[#EBD6C8] space-y-2.5">
                      <M3WavyProgress label={progressMessage || 'Processing deletion'} />
                      <div className="text-[#783D28] flex items-center gap-2 text-[13px] font-medium">
                        <M3WavySpinner size="sm" className="shrink-0" />
                        <span>{progressMessage || 'Processing deletion...'}</span>
                      </div>
                    </div>
                  )}

                  {/* Action Buttons */}
                  <div className="flex items-center justify-end gap-3 pt-2">
                    <M3RippleButton
                      type="button"
                      tone="warm"
                      onClick={onClose}
                      disabled={isProcessing}
                      className="min-h-[44px] px-5 py-2 rounded-[12px] border border-[#EBD6C8] bg-[#FFFFFF] text-[#7A6459] hover:bg-[#FCECE1] hover:text-[#30251F] text-[14px] font-semibold disabled:opacity-50"
                    >
                      Cancel
                    </M3RippleButton>

                    <M3RippleButton
                      type="button"
                      tone="light"
                      onClick={handleExecuteDeletion}
                      disabled={!isConfirmed || isProcessing}
                      className="min-h-[44px] px-5 py-2 rounded-[12px] bg-[#A84436] hover:bg-[#8F3529] text-[#FFFFFF] font-semibold text-[14px] disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-2 shadow-xs"
                    >
                      {isProcessing ? (
                        <>
                          <M3WavySpinner size="sm" tone="light" />
                          <span>Deleting...</span>
                        </>
                      ) : (
                        <>
                          <Trash2 className="w-4 h-4" />
                          <span>
                            {mode === 'cloud_data'
                              ? 'Delete Cloud Data'
                              : 'Delete Account Permanently'}
                          </span>
                        </>
                      )}
                    </M3RippleButton>
                  </div>
                </>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
