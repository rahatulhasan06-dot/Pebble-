'use client';

import React, { useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'motion/react';
import {
  Cloud,
  RefreshCw,
  LogOut,
  LogIn,
  AlertCircle,
  MoreVertical,
  Trash2,
  Shield,
  FileText,
  Lock,
  Unlock,
  CheckCircle2,
} from 'lucide-react';
import type { User } from '@/lib/firebase-client';
import {
  Skeleton,
  SkeletonRegion,
} from './skeletons/SkeletonPrimitives';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3Switch,
  M3RippleButton,
  M3ExpressiveShapeBadge,
  M3WavyProgress,
  M3WavySpinner,
} from './m3/M3ExpressivePrimitives';

export type CloudSyncState =
  | 'idle'
  | 'syncOff'
  | 'needsSetup'
  | 'locked'
  | 'syncing'
  | 'synced'
  | 'error';

interface CloudSyncSidebarCardProps {
  isHydrated: boolean;
  user: User | null;
  authReady: boolean;
  syncState: CloudSyncState;
  syncChatsEnabled: boolean;
  syncKeysEnabled: boolean;
  isSyncUnlocked: boolean;
  undecryptableCount?: number;
  lastSyncedAt: number | null;
  syncError: string | null;
  encryptedProfileCount: number;
  threadCount: number;
  onSignIn: () => void;
  onSignOut: () => void;
  onSyncNow: () => void;
  onLockSync?: () => void;
  onUnlockSync?: () => void;
  onToggleSyncChats?: (enabled: boolean) => void;
  onToggleSyncKeys?: (enabled: boolean) => void;
  onOpenDeleteCloudData?: () => void;
  onOpenDeleteAccount?: () => void;
}

function formatSyncTime(epochMs: number | null): string {
  if (!epochMs) return 'Synced just now';
  try {
    const diffSec = Math.floor((Date.now() - epochMs) / 1000);
    if (diffSec < 60) return 'Synced just now';
    const date = new Date(epochMs);
    return `Synced · ${date.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    })}`;
  } catch {
    return 'Synced just now';
  }
}

export function CloudSyncSidebarCard({
  isHydrated,
  user,
  authReady,
  syncState,
  syncChatsEnabled,
  syncKeysEnabled,
  isSyncUnlocked,
  undecryptableCount = 0,
  lastSyncedAt,
  syncError,
  encryptedProfileCount,
  threadCount,
  onSignIn,
  onSignOut,
  onSyncNow,
  onLockSync,
  onUnlockSync,
  onToggleSyncChats,
  onToggleSyncKeys,
  onOpenDeleteCloudData,
  onOpenDeleteAccount,
}: CloudSyncSidebarCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    if (menuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [menuOpen]);

  const isClientReady = isHydrated && authReady;

  if (!isClientReady) {
    return (
      <SkeletonRegion
        label="cloud sync status"
        className="p-3.5 pt-2 bg-[#FFF2E9] min-w-[280px]"
      >
        <div className="p-3 rounded-[24px] bg-[#FCECE1] border border-[#EBD6C8] space-y-3">
          <div className="flex items-center gap-2.5">
            <Skeleton w="w-9" h="h-9" radius={12} tone="warm" />
            <div className="flex-1 min-w-0 space-y-1.5">
              <Skeleton w="w-24" h="h-3.5" radius={6} tone="warm" />
              <Skeleton w="w-40" h="h-2.5" radius={6} tone="warm" />
            </div>
          </div>
          <Skeleton w="w-full" h="h-[44px]" radius={12} tone="warm" />
        </div>
      </SkeletonRegion>
    );
  }

  // Signed-In State
  if (user) {
    const displayLabel =
      user.displayName || user.email || 'Connected Account';
    const initialLetter = (displayLabel.trim()[0] || 'U').toUpperCase();

    let statusDotColor = 'bg-[#7A6459]';
    let statusChipText = 'Off';
    if (!syncChatsEnabled) {
      statusDotColor = 'bg-[#7A6459]';
      statusChipText = 'Off';
    } else if (syncState === 'error') {
      statusDotColor = 'bg-[#A84436]';
      statusChipText = 'Error';
    } else if (syncState === 'syncing') {
      statusDotColor = 'bg-[#8C4F0F]';
      statusChipText = 'Syncing';
    } else if (!isSyncUnlocked || syncState === 'locked' || syncState === 'needsSetup') {
      statusDotColor = 'bg-[#8C4F0F]';
      statusChipText = 'Locked: unlock to sync';
    } else {
      statusDotColor = 'bg-[#2E6F4E]';
      statusChipText = formatSyncTime(lastSyncedAt);
    }

    return (
      <div className="p-3.5 pt-2 bg-[#FFF2E9] min-w-[280px]">
        <div className="p-3 rounded-[24px] bg-[#FCECE1] border border-[#EBD6C8] space-y-3 relative">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <M3ExpressiveShapeBadge
                isActive={syncChatsEnabled && isSyncUnlocked}
                className="w-9 h-9 rounded-[12px] bg-[#FFE1D0] text-[#783D28] font-heading font-extrabold text-[14px]"
              >
                {initialLetter}
              </M3ExpressiveShapeBadge>
              <div className="min-w-0 flex-1">
                <div className="font-heading font-bold text-[13px] text-[#30251F] truncate leading-tight">
                  {displayLabel}
                </div>
                <div className="flex items-center gap-1.5 text-[12px] text-[#6E584E] tabular-nums truncate mt-0.5">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${statusDotColor}`}
                    aria-hidden="true"
                  />
                  <span className="truncate font-medium">{statusChipText}</span>
                </div>
              </div>
            </div>

            <div className="relative shrink-0" ref={menuRef}>
              <M3RippleButton
                tone="warm"
                onClick={() => setMenuOpen((v) => !v)}
                className="min-w-[40px] min-h-[40px] rounded-[12px] flex items-center justify-center text-[#783D28] hover:bg-[#FFE1D0] transition-colors"
                ariaLabel="Cloud sync options"
              >
                <MoreVertical className="w-4 h-4" />
              </M3RippleButton>

              <AnimatePresence>
                {menuOpen && (
                  <motion.div
                    key="cloud-sync-options-menu"
                    initial={{ opacity: 0, y: 10, scale: 0.92 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.94 }}
                    transition={M3_SPRINGS.expressiveFastSpatial}
                    className="absolute right-0 bottom-full mb-2 w-56 rounded-[20px] bg-[#FFFFFF] border border-[#EBD6C8] shadow-[0_14px_34px_rgba(48,37,31,0.14)] p-1.5 z-50 text-[13px] space-y-0.5 origin-bottom-right"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        if (typeof window !== 'undefined') {
                          window.dispatchEvent(
                            new CustomEvent('pebble-open-ai-consent-settings')
                          );
                        }
                      }}
                      className="w-full min-h-[42px] px-3 py-2 rounded-[14px] text-left text-[#30251F] hover:bg-[#FFF0E5] flex items-center gap-2.5 font-medium transition-colors cursor-pointer"
                    >
                      <Shield className="w-3.5 h-3.5 text-[#DF6842]" />
                      <span>Privacy &amp; AI consent</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        if (typeof window !== 'undefined') {
                          window.dispatchEvent(
                            new CustomEvent('pebble-open-security-audit')
                          );
                        }
                      }}
                      className="w-full min-h-[42px] px-3 py-2 rounded-[14px] text-left text-[#30251F] hover:bg-[#FFF0E5] flex items-center gap-2.5 font-medium transition-colors cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#2E6F4E]" />
                      <span>Security Audit</span>
                    </button>

                    <Link
                      href="/privacy"
                      onClick={() => setMenuOpen(false)}
                      className="w-full min-h-[42px] px-3 py-2 rounded-[14px] text-left text-[#30251F] hover:bg-[#FFF0E5] flex items-center gap-2.5 font-medium transition-colors"
                    >
                      <Shield className="w-3.5 h-3.5 text-[#7A6459]" />
                      <span>Privacy Policy</span>
                    </Link>

                    <Link
                      href="/terms"
                      onClick={() => setMenuOpen(false)}
                      className="w-full min-h-[42px] px-3 py-2 rounded-[14px] text-left text-[#30251F] hover:bg-[#FFF0E5] flex items-center gap-2.5 font-medium transition-colors"
                    >
                      <FileText className="w-3.5 h-3.5 text-[#7A6459]" />
                      <span>Terms of Service</span>
                    </Link>

                    <Link
                      href="/account/delete"
                      onClick={() => setMenuOpen(false)}
                      className="w-full min-h-[42px] px-3 py-2 rounded-[14px] text-left text-[#30251F] hover:bg-[#FFF0E5] flex items-center gap-2.5 font-medium transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-[#7A6459]" />
                      <span>Account Deletion Page</span>
                    </Link>

                    <div className="my-1 border-t border-[#F0DED2]" />

                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenDeleteCloudData?.();
                      }}
                      className="w-full min-h-[42px] px-3 py-2 rounded-[14px] text-left text-[#A84436] hover:bg-[#FBEAE5] flex items-center gap-2.5 font-medium cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-[#A84436]" />
                      <span>Delete cloud data</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenDeleteAccount?.();
                      }}
                      className="w-full min-h-[42px] px-3 py-2 rounded-[14px] text-left text-[#A84436] hover:bg-[#FBEAE5] flex items-center gap-2.5 font-medium cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-[#A84436]" />
                      <span>Delete account</span>
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>

          {/* M3 Expressive Toggle 1: Sync chats (outer 24px - 12px = 12px inner) */}
          <div className="pt-1 border-t border-[#EBD6C8] space-y-2">
            <div className="flex items-center justify-between gap-2 min-h-[46px] px-3 py-1.5 rounded-[12px] bg-[#FFFFFF] border border-[#EBD6C8]">
              <span className="text-[13px] font-semibold text-[#30251F]">
                Sync chats
              </span>
              <M3Switch
                checked={syncChatsEnabled}
                onChange={(next) => onToggleSyncChats?.(next)}
                ariaLabel="Sync chats"
              />
            </div>

            {/* M3 Expressive Toggle 2: Sync encrypted API keys */}
            <div
              className="pebble-disclosure-grid"
              data-open={syncChatsEnabled ? 'true' : 'false'}
            >
              <div className="pebble-disclosure-inner">
                <div className="pt-0.5">
                  <div className="flex items-start justify-between gap-2 min-h-[46px] px-3 py-2 rounded-[12px] bg-[#FFFFFF] border border-[#EBD6C8]">
                    <span className="text-[12px] text-[#30251F] leading-snug">
                      <strong className="block font-semibold">
                        Also sync my encrypted API keys
                      </strong>
                      <span className="text-[#6E584E] text-[11px]">
                        Uploads AES-256-GCM vault keys; turning off deletes cloud keys immediately.
                      </span>
                    </span>
                    <div className="mt-0.5">
                      <M3Switch
                        checked={syncKeysEnabled}
                        disabled={!syncChatsEnabled}
                        onChange={(next) => onToggleSyncKeys?.(next)}
                        ariaLabel="Also sync my encrypted API keys"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {undecryptableCount > 0 && (
            <div
              role="status"
              className="p-2.5 rounded-[12px] bg-[#FFF8F3] border border-[#DF6842] text-[12px] text-[#783D28]"
            >
              {undecryptableCount}{' '}
              {undecryptableCount === 1 ? 'thread could' : 'threads could'} not be
              decrypted with the current passphrase and{' '}
              {undecryptableCount === 1 ? 'was' : 'were'} left untouched in the
              cloud.
            </div>
          )}

          {syncError && (
            <div
              role="alert"
              className="p-2.5 rounded-[12px] bg-[#FBEAE5] border border-[#F5C2B8] text-[12px] text-[#A84436] flex items-start gap-1.5"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span className="leading-tight">{syncError}</span>
            </div>
          )}

          {syncState === 'syncing' && (
            <M3WavyProgress label="Synchronizing encrypted cloud data" />
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            {syncChatsEnabled && !isSyncUnlocked ? (
              <M3RippleButton
                tone="dark"
                onClick={onUnlockSync}
                className="flex-1 min-h-[44px] px-3.5 py-2 rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] font-semibold text-[13px] flex items-center justify-center gap-1.5"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>Unlock to sync</span>
              </M3RippleButton>
            ) : syncChatsEnabled && isSyncUnlocked ? (
              <>
                <M3RippleButton
                  tone="warm"
                  onClick={onSyncNow}
                  disabled={syncState === 'syncing'}
                  className="flex-1 min-h-[44px] px-3 py-2 rounded-[12px] bg-[#FFFFFF] hover:bg-[#FFF8F3] border border-[#EBD6C8] text-[#30251F] font-semibold text-[12px] flex items-center justify-center gap-1.5 disabled:opacity-60"
                  ariaLabel="Sync now"
                >
                  {syncState === 'syncing' ? (
                    <M3WavySpinner label="Syncing cloud vault" size="xs" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5 text-[#783D28]" />
                  )}
                  <span>{syncState === 'syncing' ? 'Syncing…' : 'Sync now'}</span>
                </M3RippleButton>

                <M3RippleButton
                  tone="warm"
                  onClick={onLockSync}
                  className="min-h-[44px] px-3 py-2 rounded-[12px] bg-[#FFFFFF] hover:bg-[#FFF8F3] border border-[#EBD6C8] text-[#30251F] font-semibold text-[12px] flex items-center justify-center gap-1"
                  ariaLabel="Lock cloud sync key in memory"
                  title="Lock sync passphrase in memory"
                >
                  <Lock className="w-3.5 h-3.5 text-[#783D28]" />
                  <span>Lock</span>
                </M3RippleButton>
              </>
            ) : null}

            <M3RippleButton
              tone="warm"
              onClick={onSignOut}
              className="min-h-[44px] px-3 py-2 rounded-[12px] bg-[#FFFFFF]/80 hover:bg-[#FBEAE5] border border-[#EBD6C8] hover:border-[#F5C2B8] text-[#6E584E] hover:text-[#A84436] font-semibold text-[12px] flex items-center justify-center gap-1"
              ariaLabel="Sign out of cloud sync"
              title="Sign out of cloud sync (keeps local data on device)"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </M3RippleButton>
          </div>
        </div>
      </div>
    );
  }

  // Signed-Out State (outer 24px - 12px = 12px inner)
  const keyLabel = encryptedProfileCount === 1 ? 'key' : 'keys';
  const chatLabel = threadCount === 1 ? 'chat' : 'chats';

  return (
    <div className="p-3.5 pt-2 bg-[#FFF2E9] min-w-[280px]">
      <div className="p-3 rounded-[24px] bg-[#FCECE1] border border-[#EBD6C8] space-y-3">
        <div className="flex items-center gap-2.5">
          <M3ExpressiveShapeBadge className="w-9 h-9 rounded-[12px] bg-[#FFE1D0] text-[#783D28]">
            <Cloud className="w-4 h-4" />
          </M3ExpressiveShapeBadge>
          <div className="min-w-0 flex-1">
            <div className="font-heading font-bold text-[13px] text-[#30251F] leading-tight">
              Cloud Sync (Optional)
            </div>
            <div className="text-[12px] text-[#6E584E] tabular-nums leading-snug mt-0.5 truncate">
              On this device · {encryptedProfileCount} {keyLabel} ·{' '}
              {threadCount} {chatLabel}
            </div>
          </div>
        </div>

        {syncError && (
          <div
            role="alert"
            className="p-2.5 rounded-[12px] bg-[#FBEAE5] border border-[#F5C2B8] text-[12px] text-[#A84436] flex items-start gap-1.5"
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span className="leading-tight">{syncError}</span>
          </div>
        )}

        <M3RippleButton
          tone="warm"
          onClick={onSignIn}
          disabled={syncState === 'syncing'}
          className="w-full min-h-[44px] px-4 py-2.5 rounded-[12px] bg-[#FFFFFF] hover:bg-[#FFF8F3] border border-[#EBD6C8] text-[#30251F] font-semibold text-[13px] flex items-center justify-center gap-2 disabled:opacity-60 shadow-[0_1px_4px_rgba(48,37,31,0.04)]"
        >
          <LogIn className="w-4 h-4 text-[#783D28]" />
          <span>
            {syncState === 'syncing'
              ? 'Connecting Google…'
              : 'Sign in to Sync'}
          </span>
        </M3RippleButton>

        <div className="pt-1 space-y-2">
          <M3RippleButton
            tone="warm"
            onClick={() => {
              if (typeof window !== 'undefined') {
                window.dispatchEvent(
                  new CustomEvent('pebble-open-ai-consent-settings')
                );
              }
            }}
            className="w-full min-h-[44px] px-3.5 py-1.5 rounded-[12px] bg-[#FFF8F3]/85 hover:bg-[#FFFFFF] border border-[#EBD6C8] text-[12px] font-semibold text-[#783D28] flex items-center justify-center gap-1.5"
          >
            <Shield className="w-3.5 h-3.5 text-[#DF6842]" />
            <span>Privacy &amp; AI consent</span>
          </M3RippleButton>
          <div className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1 text-[11px] text-[#6E584E]">
            <button
              type="button"
              onClick={() => {
                if (typeof window !== 'undefined') {
                  window.dispatchEvent(new CustomEvent('pebble-open-security-audit'));
                }
              }}
              className="hover:text-[#30251F] underline-offset-2 hover:underline transition-colors font-semibold text-[#2E6F4E] cursor-pointer whitespace-nowrap"
            >
              Security Audit
            </button>
            <span aria-hidden="true">·</span>
            <Link
              href="/privacy"
              className="hover:text-[#30251F] underline-offset-2 hover:underline transition-colors whitespace-nowrap"
            >
              Privacy
            </Link>
            <span aria-hidden="true">·</span>
            <Link
              href="/terms"
              className="hover:text-[#30251F] underline-offset-2 hover:underline transition-colors whitespace-nowrap"
            >
              Terms
            </Link>
            <span aria-hidden="true">·</span>
            <Link
              href="/account/delete"
              className="hover:text-[#30251F] underline-offset-2 hover:underline transition-colors whitespace-nowrap"
            >
              Delete
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
