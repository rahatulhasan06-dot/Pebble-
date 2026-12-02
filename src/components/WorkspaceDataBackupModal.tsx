'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3RippleButton,
  M3Switch,
  M3WavyProgress,
} from '@/components/m3/M3ExpressivePrimitives';
import {
  HardDrive,
  Download,
  Upload,
  Trash2,
  X,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  Lock,
  Unlock,
  Film,
} from 'lucide-react';
import {
  exportFullWorkspaceBundle,
  importFullWorkspaceBundle,
  clearIndexedDbData,
  clearAllMediaBlobsInIndexedDb,
  getMediaAssetsQuotaUsage,
  getWorkspaceEncryptionStatus,
  enableWorkspaceEncryption,
  unlockWorkspaceEncryption,
  disableWorkspaceEncryption,
  lockWorkspaceEncryptionInMemory,
  subscribeWorkspaceEncryption,
  IdbStoreName,
} from '@/lib/indexeddb-manager';
import { Skeleton, SkeletonRegion } from './skeletons/SkeletonPrimitives';
import { useDelayedLoading } from './skeletons/useSkeletonTiming';

export function WorkspaceDataBackupModal({
  isOpen,
  onClose,
  onClearLocalStorageThreads,
  onImportComplete,
}: {
  isOpen: boolean;
  onClose: () => void;
  onClearLocalStorageThreads: () => void;
  onImportComplete: () => void;
}) {
  const [statusBanner, setStatusBanner] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [confirmClearStore, setConfirmClearStore] = useState<
    IdbStoreName | 'all' | null
  >(null);

  // Backup Export confirmation checkbox ("I understand chats and files may contain secrets I pasted")
  const [exportSecretAckChecked, setExportSecretAckChecked] = useState(false);

  // Media Blob Storage Quota Meter (100MB per-item cap, 500MB total cap)
  const [mediaQuota, setMediaQuota] = useState<{
    totalBytes: number;
    count: number;
    maxTotalBytes: number;
    maxItemBytes: number;
  }>({
    totalBytes: 0,
    count: 0,
    maxTotalBytes: 500 * 1024 * 1024,
    maxItemBytes: 100 * 1024 * 1024,
  });

  // Optional Workspace Encryption State
  const [encryptionStatus, setEncryptionStatus] = useState<{
    enabled: boolean;
    unlocked: boolean;
  }>(() => getWorkspaceEncryptionStatus());
  const [workspacePassphraseInput, setWorkspacePassphraseInput] = useState('');

  const [isLoadingQuota, setIsLoadingQuota] = useState(false);
  const showQuotaSkeleton = useDelayedLoading(isLoadingQuota, {
    delayMs: 150,
    minShowMs: 350,
  });

  const fileInputRef = useRef<HTMLInputElement>(null);

  const refreshStats = useCallback(async () => {
    setIsLoadingQuota(true);
    try {
      setEncryptionStatus(getWorkspaceEncryptionStatus());
      const quota = await getMediaAssetsQuotaUsage();
      setMediaQuota(quota);
    } finally {
      setIsLoadingQuota(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void refreshStats();
    const unsub = subscribeWorkspaceEncryption(() => {
      setEncryptionStatus(getWorkspaceEncryptionStatus());
    });
    return () => unsub();
  }, [isOpen, refreshStats]);

  const handleExportBundle = async () => {
    if (!exportSecretAckChecked) {
      setStatusBanner({
        ok: false,
        message:
          'Please confirm "I understand chats and files may contain secrets I pasted" before downloading your backup.',
      });
      return;
    }

    setIsBusy(true);
    setStatusBanner(null);
    try {
      // Excludes binary media blobs by default
      const bundle = await exportFullWorkspaceBundle({
        includeMediaBlobs: false,
      });
      const jsonText = JSON.stringify(bundle, null, 2);
      const blob = new Blob([jsonText], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `pebble-workspace-backup-${new Date()
        .toISOString()
        .slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusBanner({
        ok: true,
        message:
          'Exported workspace backup (.json). Binary media blobs and API keys are excluded by default.',
      });
    } catch (err) {
      setStatusBanner({
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : 'Failed to export workspace bundle.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsBusy(true);
    setStatusBanner(null);

    const reader = new FileReader();
    reader.onload = async () => {
      const rawText = String(reader.result || '');
      const res = await importFullWorkspaceBundle(rawText);
      setStatusBanner({ ok: res.ok, message: res.message });
      setIsBusy(false);
      await refreshStats();
      if (res.ok) {
        onImportComplete();
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleClearMediaBlobs = async () => {
    setIsBusy(true);
    setStatusBanner(null);
    try {
      await clearAllMediaBlobsInIndexedDb();
      await refreshStats();
      setStatusBanner({
        ok: true,
        message: 'Cleared all binary media Blobs (Images, Videos, Audio) from IndexedDB.',
      });
    } catch (err) {
      setStatusBanner({
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : 'Failed to clear media Blobs from IndexedDB.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleClearStore = async (store: IdbStoreName | 'all') => {
    setIsBusy(true);
    setStatusBanner(null);
    try {
      await clearIndexedDbData(store);
      if (store === 'all' || store === 'threads') {
        onClearLocalStorageThreads();
      }
      await refreshStats();
      setConfirmClearStore(null);
      setStatusBanner({
        ok: true,
        message:
          store === 'all'
            ? 'Cleared all workspace data in IndexedDB (your encrypted API key profiles remain intact).'
            : `Cleared IndexedDB store "${store}".`,
      });
    } catch (err) {
      setStatusBanner({
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : `Failed to clear IndexedDB store "${store}".`,
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleEnableEncryption = async () => {
    setIsBusy(true);
    setStatusBanner(null);
    const res = await enableWorkspaceEncryption(workspacePassphraseInput);
    setIsBusy(false);
    if (res.ok) {
      setWorkspacePassphraseInput('');
      setEncryptionStatus(getWorkspaceEncryptionStatus());
      setStatusBanner({
        ok: true,
        message:
          'Workspace data encryption enabled (PBKDF2 600,000 iterations + AES-256-GCM with random salt & IV per record).',
      });
    } else {
      setStatusBanner({
        ok: false,
        message: res.error || 'Failed to enable workspace encryption.',
      });
    }
  };

  const handleUnlockEncryption = async () => {
    setIsBusy(true);
    setStatusBanner(null);
    const res = await unlockWorkspaceEncryption(workspacePassphraseInput);
    setIsBusy(false);
    if (res.ok) {
      setWorkspacePassphraseInput('');
      setEncryptionStatus(getWorkspaceEncryptionStatus());
      onImportComplete();
      setStatusBanner({
        ok: true,
        message: 'Workspace data unlocked in volatile RAM.',
      });
    } else {
      setStatusBanner({
        ok: false,
        message: res.error || 'Incorrect workspace passphrase.',
      });
    }
  };

  const handleDisableEncryption = async () => {
    setIsBusy(true);
    setStatusBanner(null);
    const res = await disableWorkspaceEncryption(
      workspacePassphraseInput || undefined
    );
    setIsBusy(false);
    if (res.ok) {
      setWorkspacePassphraseInput('');
      setEncryptionStatus(getWorkspaceEncryptionStatus());
      onImportComplete();
      setStatusBanner({
        ok: true,
        message:
          'Workspace data encryption disabled. Records are now stored unencrypted in this browser.',
      });
    } else {
      setStatusBanner({
        ok: false,
        message: res.error || 'Failed to disable workspace encryption.',
      });
    }
  };

  const usedMb = (mediaQuota.totalBytes / (1024 * 1024)).toFixed(2);
  const maxMb = Math.round(mediaQuota.maxTotalBytes / (1024 * 1024));
  const quotaPct = Math.min(
    100,
    Math.round((mediaQuota.totalBytes / mediaQuota.maxTotalBytes) * 100)
  );

  const storeItems: Array<{ id: IdbStoreName; label: string; desc: string }> = [
    {
      id: 'threads',
      label: 'Chat & Workspace Threads',
      desc: 'Multi-turn conversation histories across all 12 workspaces',
    },
    {
      id: 'code_projects',
      label: 'Chat & Code Project Trees',
      desc: 'Virtual multi-file HTML/CSS/JS/TS project files and architecture blueprints',
    },
    {
      id: 'datasets',
      label: 'Data Analysts Datasets (5MB Cap)',
      desc: 'Uploaded CSV/TSV/JSON tables and deterministic schema profiles',
    },
    {
      id: 'documents',
      label: 'Documents & Version Snapshots',
      desc: 'Saved Markdown/Technical docs and version comparison snapshots',
    },
    {
      id: 'prompt_library',
      label: 'Prompt Engineer Library',
      desc: 'Saved 6-step optimized prompts and evaluation notes',
    },
    {
      id: 'assets',
      label: 'Media Assets Blob Store (100MB/item, 500MB total)',
      desc: 'Generated Image, Video (Veo MP4), and Voice (WAV/MP3) binary Blobs',
    },
  ];

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="workspace-backup-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#30251F]/42 backdrop-blur-[3px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="workspace-backup-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={M3_SPRINGS.expressiveDefaultSpatial}
            className="w-full max-w-2xl rounded-[28px] bg-[#FFF8F3] border border-[#EBD6C8] shadow-[0_24px_64px_rgba(48,37,31,0.18)] overflow-hidden"
          >
            {/* Header */}
            <div className="px-6 py-5 bg-[#FFF2E9] border-b border-[#EBD6C8] flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-[14px] bg-[#FFE1D0] flex items-center justify-center">
                  <HardDrive className="w-5 h-5 text-[#783D28]" />
                </div>
                <div>
                  <h2
                    id="workspace-backup-title"
                    className="font-heading font-extrabold text-[19px] tracking-[-0.015em] text-[#30251F]"
                  >
                    Workspace Data, Encryption &amp; Backup (IndexedDB)
                  </h2>
                  <p className="text-[13px] text-[#6E584E]">
                    Export/import portable JSON bundles, manage 500MB media Blob storage, or enable optional workspace encryption
                  </p>
                </div>
              </div>
              <M3RippleButton
                type="button"
                tone="warm"
                onClick={onClose}
                className="min-h-[44px] min-w-[44px] rounded-[12px] flex items-center justify-center text-[#6E584E] hover:text-[#30251F] hover:bg-[#FCECE1]"
                aria-label="Close Data Management Modal"
              >
                <X className="w-5 h-5" />
              </M3RippleButton>
            </div>

            <div className="p-6 space-y-5 max-h-[74vh] overflow-y-auto">
              {isBusy && <M3WavyProgress label="Processing workspace data" />}
              {statusBanner && (
                <div
                  className={`p-3.5 rounded-[14px] flex items-center gap-2.5 text-[13px] font-medium ${
                    statusBanner.ok
                      ? 'bg-[#E6F4EC] text-[#2E6F4E]'
                      : 'bg-[#FBEAE5] text-[#A84436]'
                  }`}
                >
                  {statusBanner.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{statusBanner.message}</span>
                </div>
              )}

              {/* Optional Toggle: "Encrypt workspace data" */}
              <div className="p-4 sm:p-5 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {encryptionStatus.enabled ? (
                  <Lock className="w-4 h-4 text-[#DF6842]" />
                ) : (
                  <Unlock className="w-4 h-4 text-[#7A6459]" />
                )}
                <h3 className="font-heading font-bold text-[15px] text-[#30251F]">
                  Encrypt workspace data (Optional · Separate Passphrase)
                </h3>
              </div>
              <span
                className={`px-2.5 py-0.5 rounded-[8px] text-[11px] font-semibold ${
                  encryptionStatus.enabled
                    ? encryptionStatus.unlocked
                      ? 'bg-[#E6F4EC] text-[#2E6F4E]'
                      : 'bg-[#FBEAE5] text-[#A84436]'
                    : 'bg-[#F3E6DE] text-[#7A6459]'
                }`}
              >
                {encryptionStatus.enabled
                  ? encryptionStatus.unlocked
                    ? 'Encrypted (Unlocked in RAM)'
                    : 'Locked: Unlock workspace data'
                  : 'Off by Default (Unencrypted)'}
              </span>
            </div>

            {!encryptionStatus.enabled ? (
              <>
                <p className="text-[13px] text-[#7A6459]">
                  <strong>Notice:</strong> Workspace data is currently stored{' '}
                  <strong>unencrypted in this browser</strong> (IndexedDB). Turn
                  on workspace encryption below with a separate 12+ character
                  passphrase (PBKDF2 600,000 iterations, AES-256-GCM, random
                  salt + IV per record). The 15-minute inactivity lock also
                  clears the workspace key.
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="password"
                    value={workspacePassphraseInput}
                    onChange={(e) =>
                      setWorkspacePassphraseInput(e.target.value)
                    }
                    placeholder="Enter separate workspace passphrase (12+ chars)..."
                    className="flex-1 min-h-[44px] px-3.5 rounded-[10px] bg-[#FFF8F3] border border-[#F0DED2] text-[13px] text-[#30251F]"
                  />
                  <M3RippleButton
                    type="button"
                    tone="dark"
                    disabled={isBusy || workspacePassphraseInput.length < 12}
                    onClick={handleEnableEncryption}
                    className="min-h-[44px] px-5 rounded-[10px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[13px] font-semibold disabled:opacity-50 shadow-xs whitespace-nowrap"
                  >
                    Enable Workspace Encryption
                  </M3RippleButton>
                </div>
              </>
            ) : !encryptionStatus.unlocked ? (
              <div className="space-y-2.5">
                <p className="text-[13px] text-[#A84436] font-medium">
                  Workspace data is encrypted as{' '}
                  <code className="font-mono">{'{iv, salt, ciphertext}'}</code>{' '}
                  and currently locked. Enter your workspace passphrase to
                  unlock workspace data:
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="password"
                    value={workspacePassphraseInput}
                    onChange={(e) =>
                      setWorkspacePassphraseInput(e.target.value)
                    }
                    placeholder="Enter workspace passphrase to unlock..."
                    className="flex-1 min-h-[44px] px-3.5 rounded-[10px] bg-[#FFF8F3] border border-[#EBD6C8] text-[13px] text-[#30251F]"
                  />
                  <M3RippleButton
                    type="button"
                    tone="dark"
                    disabled={isBusy}
                    onClick={handleUnlockEncryption}
                    className="min-h-[44px] px-5 rounded-[10px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[13px] font-semibold shadow-xs"
                  >
                    Unlock workspace data
                  </M3RippleButton>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <p className="text-[12px] text-[#6E584E]">
                  Records are encrypted with AES-256-GCM (`{`{iv, ciphertext}`}`).
                </p>
                <div className="flex items-center gap-2">
                  <M3RippleButton
                    type="button"
                    tone="warm"
                    onClick={() => {
                      lockWorkspaceEncryptionInMemory();
                      setEncryptionStatus(getWorkspaceEncryptionStatus());
                    }}
                    className="min-h-[44px] px-4 py-1.5 rounded-[10px] bg-[#FCECE1] hover:bg-[#FFE1D0] text-[#783D28] text-[12px] font-semibold"
                  >
                    Lock Workspace Data Now
                  </M3RippleButton>
                  <M3RippleButton
                    type="button"
                    tone="warm"
                    onClick={handleDisableEncryption}
                    className="min-h-[44px] px-4 py-1.5 rounded-[10px] bg-[#FBEAE5] hover:bg-[#f5d8cf] text-[#A84436] text-[12px] font-semibold"
                  >
                    Disable Encryption
                  </M3RippleButton>
                </div>
              </div>
            )}
          </div>

          {/* Media Assets Blob Quota Usage Meter (100MB per item / 500MB total) */}
          <div className="p-4 sm:p-5 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Film className="w-4 h-4 text-[#DF6842]" />
                <span className="font-heading font-bold text-[15px] text-[#30251F]">
                  Media Blob Storage Meter (Images, Videos &amp; Audio)
                </span>
              </div>
              <div className="flex items-center gap-2">
                {showQuotaSkeleton ? (
                  <Skeleton w="w-36" h="h-5" radius={8} />
                ) : (
                  <span className="font-mono text-[12px] text-[#6E584E] tabular-nums">
                    {usedMb} MB / {maxMb} MB ({mediaQuota.count} Blobs)
                  </span>
                )}
                <M3RippleButton
                  type="button"
                  tone="warm"
                  disabled={isBusy || mediaQuota.count === 0}
                  onClick={handleClearMediaBlobs}
                  className="min-h-[44px] px-3.5 py-1 rounded-[10px] bg-[#FBEAE5] hover:bg-[#f5d8cf] text-[#A84436] text-[12px] font-semibold disabled:opacity-40"
                >
                  Clear Media Blobs
                </M3RippleButton>
              </div>
            </div>
            {showQuotaSkeleton ? (
              <SkeletonRegion label="IndexedDB media storage usage">
                <Skeleton w="w-full" h="h-2.5" radius="pill" />
              </SkeletonRegion>
            ) : (
              <div className="w-full h-2.5 rounded-[6px] bg-[#F3E6DE] overflow-hidden">
                <div
                  className="h-full bg-[#F47F55] transition-all"
                  style={{ width: `${Math.max(2, quotaPct)}%` }}
                />
              </div>
            )}
            <p className="text-[12px] text-[#7A6459]">
              Per-item cap: <strong>100 MB</strong> · Total cap:{' '}
              <strong>500 MB</strong>. Finished videos, images, and audio are
              persisted as local <code className="font-mono">Blob</code> objects
              rather than expiring remote URIs.
            </p>
          </div>

          {/* Export / Import Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-4 sm:p-5 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] space-y-3">
              <div className="flex items-center gap-2 text-[14px] font-heading font-bold text-[#30251F]">
                <Download className="w-4 h-4 text-[#DF6842]" />
                <span>Export Workspace Bundle (.json)</span>
              </div>
              <p className="text-[12px] text-[#6E584E] leading-relaxed">
                Downloads your chat threads, Code &amp; Chat file trees,
                datasets, documents, and prompt library. Media blobs and API
                keys are excluded by default.
              </p>
              <div className="flex items-center justify-between gap-3 p-3 rounded-[10px] bg-[#FFF8F3] border border-[#EBD6C8] text-[12px] text-[#30251F]">
                <span>
                  I understand chats and files may contain secrets I pasted
                </span>
                <M3Switch
                  checked={exportSecretAckChecked}
                  onChange={setExportSecretAckChecked}
                  ariaLabel="Confirm backup secret acknowledgement"
                />
              </div>
              {encryptionStatus.enabled && !encryptionStatus.unlocked && (
                <div className="p-2.5 rounded-[10px] bg-[#FBEAE5] border border-[#F5C2B8] text-[12px] text-[#A84436] font-medium">
                  Workspace encryption is locked. Unlock your workspace passphrase above before exporting so encrypted records are not omitted.
                </div>
              )}
              <M3RippleButton
                type="button"
                tone="dark"
                disabled={
                  isBusy ||
                  !exportSecretAckChecked ||
                  (encryptionStatus.enabled && !encryptionStatus.unlocked)
                }
                onClick={handleExportBundle}
                className="w-full min-h-[44px] px-4 py-2 rounded-[10px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[13px] font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-45 disabled:cursor-not-allowed shadow-xs"
              >
                <Download className="w-4 h-4" />
                <span>Export Backup JSON</span>
              </M3RippleButton>
            </div>

            <div className="p-4 sm:p-5 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] space-y-3 flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-2 text-[14px] font-heading font-bold text-[#30251F]">
                  <Upload className="w-4 h-4 text-[#DF6842]" />
                  <span>Import Workspace Bundle (.json)</span>
                </div>
                <p className="text-[12px] text-[#6E584E] leading-relaxed mt-1.5">
                  Restores a previously exported Pebble backup file after
                  scanning the payload to reject any secret key patterns.
                </p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleImportFile}
                className="hidden"
              />
              <M3RippleButton
                type="button"
                tone="warm"
                disabled={isBusy}
                onClick={() => fileInputRef.current?.click()}
                className="w-full min-h-[44px] px-4 py-2 rounded-[10px] bg-[#FCECE1] hover:bg-[#FFE1D0] text-[#783D28] border border-[#EBD6C8] text-[13px] font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Upload className="w-4 h-4" />
                <span>Select Backup .json to Import</span>
              </M3RippleButton>
            </div>
          </div>

          {/* Granular Store Clear Controls */}
          <div className="p-4 sm:p-5 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#2E6F4E]" />
                <h3 className="font-heading font-bold text-[15px] text-[#30251F]">
                  IndexedDB Object Stores (Zero-Key Verified)
                </h3>
              </div>
              {confirmClearStore === 'all' ? (
                <div className="flex items-center gap-1.5">
                  <M3RippleButton
                    type="button"
                    tone="light"
                    onClick={() => handleClearStore('all')}
                    className="min-h-[44px] px-4 py-1 rounded-[10px] bg-[#A84436] text-[#FFFFFF] text-[12px] font-semibold"
                  >
                    Confirm Clear All Data
                  </M3RippleButton>
                  <M3RippleButton
                    type="button"
                    tone="warm"
                    onClick={() => setConfirmClearStore(null)}
                    className="min-h-[44px] px-3 py-1 rounded-[10px] text-[#6E584E] hover:bg-[#FCECE1] text-[12px] font-semibold"
                  >
                    Cancel
                  </M3RippleButton>
                </div>
              ) : (
                <M3RippleButton
                  type="button"
                  tone="warm"
                  onClick={() => setConfirmClearStore('all')}
                  className="min-h-[44px] px-4 py-1.5 rounded-[10px] bg-[#FBEAE5] hover:bg-[#f5d8cf] text-[#A84436] text-[12px] font-semibold inline-flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear All Workspace Data</span>
                </M3RippleButton>
              )}
            </div>

            <div className="divide-y divide-[#EBD6C8]">
              {storeItems.map((st) => (
                <div
                  key={st.id}
                  className="py-2.5 flex items-center justify-between gap-3"
                >
                  <div>
                    <div className="text-[13px] font-semibold text-[#30251F]">
                      {st.label}
                    </div>
                    <div className="text-[12px] text-[#6E584E]">{st.desc}</div>
                  </div>
                  <M3RippleButton
                    type="button"
                    tone="warm"
                    onClick={() => handleClearStore(st.id)}
                    className="min-h-[44px] px-4 py-1 rounded-[10px] bg-[#FFF8F3] hover:bg-[#FBEAE5] hover:text-[#A84436] border border-[#EBD6C8] text-[#6E584E] text-[12px] font-semibold shrink-0"
                  >
                    Clear
                  </M3RippleButton>
                </div>
              ))}
            </div>
          </div>
        </div>

            {/* Footer */}
            <div className="px-6 py-4 bg-[#FFF2E9] border-t border-[#EBD6C8] flex items-center justify-between">
              <span className="text-[12px] text-[#6E584E]">
                Database: <code className="font-mono">pebble_phase3_workspace_db</code>
              </span>
              <M3RippleButton
                type="button"
                tone="dark"
                onClick={onClose}
                className="min-h-[44px] px-5 py-2 rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[13px] font-semibold shadow-xs"
              >
                Done
              </M3RippleButton>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

