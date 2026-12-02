'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence, MotionConfig } from 'motion/react';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3RippleButton,
  M3ExpressiveShapeBadge,
  M3Select,
} from '@/components/m3/M3ExpressivePrimitives';
import {
  Plus,
  MessageSquare,
  Layers,
  KeyRound,
  ShieldCheck,
  Lock,
  Edit3,
  Trash2,
  Check,
  X,
  Film,
  PanelLeft,
} from 'lucide-react';
import {
  UserModelProfile,
  ChatThread,
  ChatMessage,
  ChatAttachment,
  WorkspaceId,
  PLAYGROUND_WORKSPACES,
  DecryptedSecretBundle,
  ThinkingLevel,
  ModelModality,
} from '@/lib/types';
import {
  executeByokChatCompletion,
  getOrCreateClientPrincipalId,
  deleteServerVaultConnection,
} from '@/lib/api-adapters';
import { isLocalhostEndpointUrl } from '@/lib/universal-provider';
import { PebbleBrandLogo, WorkspaceGeometricIcon } from '@/components/PebbleBrand';
import { ChatWorkspaceView } from '@/components/ChatWorkspaceView';
import {
  AppShellSkeleton,
  SidebarThreadRowsSkeleton,
} from '@/components/skeletons/AppShellSkeleton';
import { streamStore } from '@/lib/stream-store';
import {
  prefetchWorkspaceChunk,
  scheduleIdleWorkspacePrefetch,
} from '@/lib/workspace-prefetch';
import { PerfDiagnosticHud } from '@/components/PerfDiagnosticHud';
import { PWAInstallButton } from '@/components/PWAInstallButton';
import { PlaygroundDirectory } from '@/components/PlaygroundDirectory';
import { ModelsManagerView } from '@/components/ModelsManagerView';
import { SecurityAuditModal } from '@/components/SecurityAuditModal';
import { ZeroTrustPrivacyModal } from '@/components/ZeroTrustPrivacyModal';
import { WorkspaceDataBackupModal } from '@/components/WorkspaceDataBackupModal';
import { DeleteAccountDialog } from '@/components/DeleteAccountDialog';
import { CodeChatIdeStudio } from '@/components/workspaces/CodeChatIdeStudio';
import { ImageGenWorkspace } from '@/components/workspaces/ImageGenWorkspace';
import { VideoGenWorkspace } from '@/components/workspaces/VideoGenWorkspace';
import { PromptEngineerWorkspace } from '@/components/workspaces/PromptEngineerWorkspace';
import { VoiceGenWorkspace } from '@/components/workspaces/VoiceGenWorkspace';
import { DataAnalystWorkspace } from '@/components/workspaces/DataAnalystWorkspace';
import { DocumentsStudioWorkspace } from '@/components/workspaces/DocumentsStudioWorkspace';
import { SpecializedStrategicWorkspaces } from '@/components/workspaces/SpecializedStrategicWorkspaces';
import {
  globalVideoJobStore,
  VideoJobNotificationEvent,
} from '@/lib/global-video-job-store';
import {
  persistThreadsToIndexedDb,
  loadThreadsFromIndexedDb,
  deleteThreadFromIndexedDb,
  migrateLocalStorageThreadsOnce,
  lockWorkspaceEncryptionInMemory,
  cancelPendingIndexedDbWrites,
} from '@/lib/indexeddb-manager';
import {
  startInactivityWatchdog,
  executeVaultLock,
  setUnlockedKeysStateForWatchdog,
  INACTIVITY_LOCK_DEFAULT_MS,
} from '@/lib/inactivity-watchdog';
import {
  auth,
  onAuthStateChanged,
  signInWithGooglePopup,
  signOutFromCloudSync,
  verifyFirestoreConnectivityOnce,
  User,
} from '@/lib/firebase-client';
import {
  syncWorkspaceWithCloud,
  pushVaultAndThreadsToCloud,
  deleteThreadFromCloud,
  getSyncPreferences,
  setSyncPreferences,
  isSyncUnlockedInMemory,
  wipeSyncCryptoKeyFromMemory,
  fetchSyncMetaFromCloud,
  initializeCloudSyncPassphrase,
  unlockCloudSyncWithPassphrase,
  deleteEncryptedProfilesFromCloud,
  deleteVirtualConnectionFromCloud,
  scheduleDebouncedThreadPush,
  flushPendingThreadPushes,
  getUndecryptableThreadCount,
  getPassphraseBackoffRemainingMs,
  SyncMetaDocument,
} from '@/lib/cloud-sync';
import {
  CloudSyncSidebarCard,
  CloudSyncState,
} from '@/components/CloudSyncSidebarCard';
import { SyncSetupDialog } from '@/components/SyncSetupDialog';
import { SyncUnlockDialog } from '@/components/SyncUnlockDialog';

const STORAGE_KEYS = {
  MODEL_PROFILES: 'byok_model_profiles',
  ACTIVE_MODEL_ID: 'byok_active_model_id',
  CHAT_THREADS: 'byok_chat_threads',
};

type MainViewMode = 'chat' | 'playground' | 'models';

function createFreshThread(workspaceId: WorkspaceId): ChatThread {
  const wsMeta = PLAYGROUND_WORKSPACES.find((w) => w.id === workspaceId);
  return {
    id: `thread_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    workspaceId,
    title: wsMeta ? `New ${wsMeta.title} Session` : 'New Conversation',
    messages: [],
    updatedAt: Date.now(),
  };
}

function getStaticFallbackThread(workspaceId: WorkspaceId): ChatThread {
  const wsMeta = PLAYGROUND_WORKSPACES.find((w) => w.id === workspaceId);
  return {
    id: `thread_ssr_${workspaceId}`,
    workspaceId,
    title: wsMeta ? `New ${wsMeta.title} Session` : 'New Conversation',
    messages: [],
    updatedAt: 0,
  };
}

export default function PebblePhaseOneApp() {
  // Navigation & Responsive Side Panel State
  // Mobile drawer initial state is strictly FALSE on server and client (no hydration mismatch).
  // Desktop (lg) displays the sidebar via CSS (`lg:translate-x-0`) unless collapsed on desktop.
  const [mainView, setMainView] = useState<MainViewMode>('chat');
  const [activeWorkspaceId, setActiveWorkspaceId] =
    useState<WorkspaceId>('default');
  const [sidePanelOpen, setSidePanelOpen] = useState(false);
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState(false);
  const [securityModalOpen, setSecurityModalOpen] = useState(false);
  const [promptHandoff, setPromptHandoff] = useState<string | null>(null);

  useEffect(() => {
    const handleOpenSecurityAudit = () => setSecurityModalOpen(true);
    window.addEventListener('pebble-open-security-audit', handleOpenSecurityAudit);
    return () =>
      window.removeEventListener('pebble-open-security-audit', handleOpenSecurityAudit);
  }, []);

  // BYOK Model Profiles & Active Model
  const [profiles, setProfiles] = useState<UserModelProfile[]>([]);
  const [activeModelId, setActiveModelId] = useState<string | null>(null);

  // Volatile RAM-Only Map of unlocked secret bundles (profileId -> { rawApiKey, customHeadersJson })
  // Wipes on Lock Vault, 15m inactivity, or tab close. Never persisted to localStorage.
  const [unlockedSecretsMap, setUnlockedSecretsMap] = useState<
    Record<string, DecryptedSecretBundle>
  >({});

  // Chat Threads State
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [currentThreadId, setCurrentThreadId] = useState<string | null>(null);
  const [isHydrated, setIsHydrated] = useState(false);

  // Thread inline rename state in sidebar
  const [renamingThreadId, setRenamingThreadId] = useState<string | null>(null);
  const [renameTitleInput, setRenameTitleInput] = useState('');

  // Thinking Level ('low' | 'medium' | 'high')
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevel>('medium');

  // Generation / Streaming / AbortController State
  const [isGenerating, setIsGenerating] = useState(false);
  const [streamingPreviewText, setStreamingPreviewText] = useState('');
  const abortControllerRef = useRef<AbortController | null>(null);

  // Vault Locked notification toast
  const [vaultToast, setVaultToast] = useState<string | null>(null);

  // Phase 3 Workspace Data Backup, Modality Preset & Video Notification State
  const [dataBackupModalOpen, setDataBackupModalOpen] = useState(false);
  const [deleteDialogMode, setDeleteDialogMode] = useState<'cloud_data' | 'account' | null>(null);
  const [presetModality, setPresetModality] = useState<ModelModality | null>(
    null
  );
  const [selectedVideoJobId, setSelectedVideoJobId] = useState<string | null>(
    null
  );
  const [videoJobNotification, setVideoJobNotification] =
    useState<VideoJobNotificationEvent | null>(null);
  const [zeroTrustModalOpen, setZeroTrustModalOpen] = useState(false);

  // Optional Login & Zero-Knowledge Cloud Sync State
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [cloudSyncState, setCloudSyncState] = useState<CloudSyncState>('idle');
  const [syncChatsEnabled, setSyncChatsEnabled] = useState(false);
  const [syncKeysEnabled, setSyncKeysEnabled] = useState(false);
  const [isSyncUnlocked, setIsSyncUnlocked] = useState(false);
  const [undecryptableCount, setUndecryptableCount] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);

  // Sync Passphrase Dialogs (Setup vs Unlock)
  const [syncSetupOpen, setSyncSetupOpen] = useState(false);
  const [syncUnlockOpen, setSyncUnlockOpen] = useState(false);
  const [syncDialogSubmitting, setSyncDialogSubmitting] = useState(false);
  const [syncDialogError, setSyncDialogError] = useState<string | null>(null);
  const [syncUnlockRetryAfterMs, setSyncUnlockRetryAfterMs] = useState(0);
  const cachedSyncMetaRef = useRef<SyncMetaDocument | null>(null);

  const unlockedSecretsRef = useRef<Record<string, DecryptedSecretBundle>>(
    unlockedSecretsMap
  );
  const profilesRef = useRef<UserModelProfile[]>(profiles);
  const activeModelIdRef = useRef<string | null>(activeModelId);
  const threadsRef = useRef<ChatThread[]>(threads);
  const isApplyingCloudMergeRef = useRef(false);
  const isWipingLocalDataRef = useRef(false);

  // Close mobile sidebar on Escape key
  useEffect(() => {
    if (!sidePanelOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSidePanelOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sidePanelOpen]);

  const handleToggleSidePanel = useCallback(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setSidePanelOpen((v) => !v);
    } else {
      setDesktopSidebarCollapsed((v) => !v);
    }
  }, []);

  useEffect(() => {
    profilesRef.current = profiles;
  }, [profiles]);

  useEffect(() => {
    activeModelIdRef.current = activeModelId;
  }, [activeModelId]);

  useEffect(() => {
    threadsRef.current = threads;
  }, [threads]);

  useEffect(() => {
    unlockedSecretsRef.current = unlockedSecretsMap;
    setUnlockedKeysStateForWatchdog(unlockedSecretsMap);
    globalVideoJobStore.setVaultKeyGetter((profileId: string) => {
      return unlockedSecretsRef.current[profileId];
    });
  }, [unlockedSecretsMap]);

  // Subscribe to background video job notifications (completed, failed, timed_out_recoverable, paused_locked)
  useEffect(() => {
    return globalVideoJobStore.onJobNotification((notif) => {
      setVideoJobNotification(notif);
    });
  }, []);

  const showToast = useCallback((msg: string) => {
    setVaultToast(msg);
    setTimeout(() => {
      setVaultToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  // Hydrate encrypted profiles, activeModelId, and threads from localStorage
  useEffect(() => {
    // Always clear any lingering sign-in error text on page load
    setCloudSyncError(null);

    try {
      const rawProfiles = window.localStorage.getItem(
        STORAGE_KEYS.MODEL_PROFILES
      );
      let loadedProfiles: UserModelProfile[] = [];
      if (rawProfiles) {
        const parsed = JSON.parse(rawProfiles);
        if (Array.isArray(parsed)) {
          // Load saved profiles (Remember-on-Device, AES-256-GCM Encrypted Vault, and Topology 3 Server Virtual Key)
          loadedProfiles = parsed
            .filter(
              (p: UserModelProfile) =>
                p &&
                p.id &&
                p.customName &&
                (p.storageMode === 'encrypted_local' ||
                  p.storageMode === 'local_unencrypted' ||
                  (p.storageMode === 'server_vault' &&
                    typeof p.connectionId === 'string' &&
                    p.connectionId.length > 0))
            )
            .map((p: any) => ({
              id: p.id,
              customName: p.customName,
              provider: p.provider,
              apiFormat: p.apiFormat,
              modelId: p.modelId,
              endpointUrl: p.endpointUrl,
              storageMode: p.storageMode,
              connectionId:
                p.storageMode === 'server_vault' &&
                typeof p.connectionId === 'string'
                  ? p.connectionId
                  : undefined,
              encryptedKey:
                p.storageMode === 'encrypted_local' ? p.encryptedKey : undefined,
              localSecretBundle:
                p.storageMode === 'local_unencrypted' &&
                p.localSecretBundle &&
                typeof p.localSecretBundle.rawApiKey === 'string'
                  ? {
                      rawApiKey: p.localSecretBundle.rawApiKey,
                      customHeadersJson:
                        typeof p.localSecretBundle.customHeadersJson === 'string'
                          ? p.localSecretBundle.customHeadersJson
                          : undefined,
                    }
                  : undefined,
              maskedKey: p.maskedKey,
              status: p.status,
              createdAt: p.createdAt,
              optionalParamsJson: p.optionalParamsJson,
              modalityOverrides: Array.isArray(p.modalityOverrides)
                ? p.modalityOverrides
                : undefined,
            }));
        }
      }
      setProfiles(loadedProfiles);

      // Auto-hydrate unprotected local profiles into memory so they work immediately across reloads
      const autoHydratedSecrets: Record<string, DecryptedSecretBundle> = {};
      for (const prof of loadedProfiles) {
        if (prof.storageMode === 'local_unencrypted' && prof.localSecretBundle) {
          autoHydratedSecrets[prof.id] = prof.localSecretBundle;
        }
      }
      if (Object.keys(autoHydratedSecrets).length > 0) {
        unlockedSecretsRef.current = autoHydratedSecrets;
        setUnlockedSecretsMap(autoHydratedSecrets);
      }

      const savedActiveId = window.localStorage.getItem(
        STORAGE_KEYS.ACTIVE_MODEL_ID
      );
      if (
        savedActiveId &&
        loadedProfiles.some((p) => p.id === savedActiveId)
      ) {
        setActiveModelId(savedActiveId);
      } else if (loadedProfiles.length > 0) {
        setActiveModelId(loadedProfiles[0].id);
      }

      // Purge any legacy Token Cost Ledger data from localStorage
      window.localStorage.removeItem('byok_token_cost_ledger');
    } catch {
      // ignore profile parse error
    }

    // Mark hydrated immediately after synchronous localStorage read so the app UI renders without waiting on IndexedDB
    setIsHydrated(true);

    // Migrate existing localStorage threads once to IndexedDB, clear old copy, and load from IndexedDB
    let mounted = true;
    (async () => {
      try {
        await migrateLocalStorageThreadsOnce();
        window.localStorage.removeItem(STORAGE_KEYS.CHAT_THREADS);
        window.localStorage.removeItem('pebble_byok_chat_threads_v1');
        const idbThreads = await loadThreadsFromIndexedDb();
        if (!mounted) return;
        const validThreads = idbThreads.filter(
          (t) => t && Array.isArray(t.messages) && t.messages.length > 0
        );
        setThreads(validThreads);
        setCurrentThreadId(validThreads[0]?.id ?? null);
      } catch {
        if (!mounted) return;
        setThreads([]);
        setCurrentThreadId(null);
      } finally {
        if (mounted) {
          setCloudSyncError(null);
          scheduleIdleWorkspacePrefetch();
        }
      }
    })();

    return () => {
      mounted = false;
    };
  }, []);

  // Persist encrypted_local, local_unencrypted, and server_vault profiles to localStorage (never memory_only profiles)
  useEffect(() => {
    if (!isHydrated || isWipingLocalDataRef.current) return;
    const diskSafeProfiles = profiles
      .filter(
        (p) =>
          p.storageMode === 'encrypted_local' ||
          p.storageMode === 'local_unencrypted' ||
          (p.storageMode === 'server_vault' && Boolean(p.connectionId))
      )
      .map((p) => ({
        id: p.id,
        customName: p.customName,
        provider: p.provider,
        apiFormat: p.apiFormat,
        modelId: p.modelId,
        endpointUrl: p.endpointUrl,
        storageMode: p.storageMode,
        connectionId:
          p.storageMode === 'server_vault' ? p.connectionId : undefined,
        encryptedKey:
          p.storageMode === 'encrypted_local' ? p.encryptedKey : undefined,
        localSecretBundle:
          p.storageMode === 'local_unencrypted' ? p.localSecretBundle : undefined,
        maskedKey: p.maskedKey,
        status: p.status,
        createdAt: p.createdAt,
        optionalParamsJson: p.optionalParamsJson,
        modalityOverrides: p.modalityOverrides,
      }));
    window.localStorage.setItem(
      STORAGE_KEYS.MODEL_PROFILES,
      JSON.stringify(diskSafeProfiles)
    );
  }, [profiles, isHydrated]);

  // Persist activeModelId
  useEffect(() => {
    if (!isHydrated || isWipingLocalDataRef.current) return;
    if (activeModelId) {
      window.localStorage.setItem(STORAGE_KEYS.ACTIVE_MODEL_ID, activeModelId);
    } else {
      window.localStorage.removeItem(STORAGE_KEYS.ACTIVE_MODEL_ID);
    }
  }, [activeModelId, isHydrated]);

  // Persist chat threads exclusively to IndexedDB (old localStorage copy is migrated & cleared once)
  useEffect(() => {
    if (!isHydrated || isWipingLocalDataRef.current) return;
    void persistThreadsToIndexedDb(threads);
  }, [threads, isHydrated]);

  // Helper to format Firestore / Auth errors into actionable user messages
  const formatCloudSyncErrorMessage = useCallback((err: unknown): string => {
    const raw = err instanceof Error ? err.message : String(err);
    if (
      raw.includes('popup-closed-by-user') ||
      raw.includes('cancelled-popup-request')
    ) {
      return 'Sign-in window was closed before completing authentication.';
    }
    if (raw.includes('popup-blocked')) {
      return 'Sign-in popup was blocked by the browser. Allow popups for this site and try again.';
    }
    if (raw.includes('Quota exceeded') || raw.includes('resource-exhausted')) {
      return 'Daily Firestore free-tier quota reached. Local storage remains active and quota resets tomorrow.';
    }
    if (raw.includes('permission-denied') || raw.includes('Missing or insufficient permissions')) {
      return 'Cloud sync permission was denied by security rules. Verify your sync passphrase and try again.';
    }
    return 'Cloud sync encountered a connection issue. Your local vault and chats remain safe on this device.';
  }, []);

  // Run full bidirectional Zero-Knowledge Cloud Sync (only when syncChatsEnabled && unlocked)
  const runFullCloudSync = useCallback(
    async (uid: string, silentToast = false, forcePull = false) => {
      const prefs = getSyncPreferences(uid);
      if (!prefs.syncChatsEnabled) {
        setCloudSyncState('syncOff');
        return;
      }
      if (!isSyncUnlockedInMemory(uid)) {
        setIsSyncUnlocked(false);
        setCloudSyncState('locked');
        return;
      }

      setCloudSyncState('syncing');
      setCloudSyncError(null);
      try {
        const unlockedIds = new Set(Object.keys(unlockedSecretsRef.current));
        const merged = await syncWorkspaceWithCloud(
          uid,
          profilesRef.current,
          activeModelIdRef.current,
          threadsRef.current,
          unlockedIds,
          { forcePull }
        );

        isApplyingCloudMergeRef.current = true;
        setProfiles(merged.profiles);
        setActiveModelId(merged.activeModelId);
        const validMergedThreads = merged.threads.filter(
          (t) => t && Array.isArray(t.messages) && t.messages.length > 0
        );
        const hadNoLocalThreads = threadsRef.current.length === 0;
        setThreads(validMergedThreads);
        setCurrentThreadId((prevId) => {
          if (prevId && validMergedThreads.some((t) => t.id === prevId)) {
            return prevId;
          }
          if (hadNoLocalThreads && validMergedThreads.length > 0) {
            return validMergedThreads[0].id;
          }
          return null;
        });
        setUndecryptableCount(merged.undecryptableCount);
        setLastSyncedAt(merged.syncedAt);
        setCloudSyncState('synced');
        if (merged.capWarning) {
          setCloudSyncError(merged.capWarning);
        }
        setTimeout(() => {
          isApplyingCloudMergeRef.current = false;
        }, 250);

        if (!silentToast) {
          showToast('Encrypted cloud sync complete.');
        }
      } catch (err) {
        setCloudSyncState('error');
        setCloudSyncError(formatCloudSyncErrorMessage(err));
      }
    },
    [
      formatCloudSyncErrorMessage,
      showToast,
      setCloudSyncState,
      setIsSyncUnlocked,
      setUndecryptableCount,
    ]
  );

  // Subscribe to Firebase Auth state changes. Signing in uploads NOTHING until user turns on "Sync chats".
  useEffect(() => {
    void verifyFirestoreConnectivityOnce();
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setCloudUser(user);
      setAuthReady(true);
      setCloudSyncError(null);

      if (!user) {
        wipeSyncCryptoKeyFromMemory();
        setSyncChatsEnabled(false);
        setSyncKeysEnabled(false);
        setIsSyncUnlocked(false);
        setUndecryptableCount(0);
        setCloudSyncState('idle');
        return;
      }

      const prefs = getSyncPreferences(user.uid);
      setSyncChatsEnabled(prefs.syncChatsEnabled);
      setSyncKeysEnabled(prefs.syncKeysEnabled);
      const unlocked = isSyncUnlockedInMemory(user.uid);
      setIsSyncUnlocked(unlocked);

      if (!prefs.syncChatsEnabled) {
        setCloudSyncState('syncOff');
      } else if (unlocked) {
        setCloudSyncState('synced');
      } else {
        setCloudSyncState('locked');
      }
    });
    return () => unsubscribe();
  }, []);

  const currentUid = cloudUser?.uid || null;

  // Schedule 10s per-thread debounced encrypted push when threads change while sync is enabled and unlocked
  useEffect(() => {
    if (!isHydrated || !authReady || !currentUid) return;
    if (!syncChatsEnabled || !isSyncUnlocked) return;
    if (isApplyingCloudMergeRef.current) return;

    for (const thread of threads) {
      if (thread && Array.isArray(thread.messages) && thread.messages.length > 0) {
        scheduleDebouncedThreadPush(
          currentUid,
          thread,
          (syncedTs) => {
            setLastSyncedAt(syncedTs);
            setCloudSyncState('synced');
          },
          (err) => {
            setCloudSyncState('error');
            setCloudSyncError(formatCloudSyncErrorMessage(err));
          }
        );
      }
    }
  }, [
    threads,
    isHydrated,
    authReady,
    currentUid,
    syncChatsEnabled,
    isSyncUnlocked,
    formatCloudSyncErrorMessage,
  ]);

  // Also push encrypted API key profiles when profiles change AND syncKeysEnabled is explicitly true
  useEffect(() => {
    if (!isHydrated || !authReady || !currentUid) return;
    if (!syncChatsEnabled || !syncKeysEnabled || !isSyncUnlocked) return;
    if (isApplyingCloudMergeRef.current) return;

    const timer = setTimeout(async () => {
      try {
        const { syncedAt } = await pushVaultAndThreadsToCloud(
          currentUid,
          profilesRef.current,
          activeModelIdRef.current,
          []
        );
        setLastSyncedAt(syncedAt);
      } catch (err) {
        setCloudSyncError(formatCloudSyncErrorMessage(err));
      }
    }, 3000);
    return () => clearTimeout(timer);
  }, [
    profiles,
    activeModelId,
    isHydrated,
    authReady,
    currentUid,
    syncChatsEnabled,
    syncKeysEnabled,
    isSyncUnlocked,
    formatCloudSyncErrorMessage,
  ]);

  // Flush queued thread pushes on tab hidden & pull on tab focus (min 60s interval enforced in cloud-sync)
  useEffect(() => {
    if (!currentUid || !syncChatsEnabled || !isSyncUnlocked) return;
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void flushPendingThreadPushes();
      } else if (document.visibilityState === 'visible') {
        void runFullCloudSync(currentUid, true, false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () =>
      document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [currentUid, syncChatsEnabled, isSyncUnlocked, runFullCloudSync]);

  // Sign in with Google: uploads NOTHING until the user turns on "Sync chats"
  const handleGoogleSignIn = async () => {
    setCloudSyncError(null);
    setCloudSyncState('syncing');
    try {
      const signedInUser = await signInWithGooglePopup();
      const prefs = getSyncPreferences(signedInUser.uid);
      setSyncChatsEnabled(prefs.syncChatsEnabled);
      setSyncKeysEnabled(prefs.syncKeysEnabled);
      setIsSyncUnlocked(isSyncUnlockedInMemory(signedInUser.uid));
      setCloudSyncState(prefs.syncChatsEnabled ? 'locked' : 'syncOff');
      showToast(
        'Signed in with Google. Turn on "Sync chats" when you want to enable zero-knowledge encrypted sync.'
      );
    } catch (err) {
      setCloudSyncState('idle');
      setCloudSyncError(formatCloudSyncErrorMessage(err));
    }
  };

  const handleGoogleSignOut = async () => {
    try {
      wipeSyncCryptoKeyFromMemory();
      await signOutFromCloudSync();
      setCloudUser(null);
      setSyncChatsEnabled(false);
      setSyncKeysEnabled(false);
      setIsSyncUnlocked(false);
      setUndecryptableCount(0);
      setCloudSyncState('idle');
      setCloudSyncError(null);
      showToast(
        'Signed out of cloud sync · Local vault and conversations remain on this device.'
      );
    } catch (err) {
      setCloudSyncError(formatCloudSyncErrorMessage(err));
    }
  };

  const handleToggleSyncChats = async (enabled: boolean) => {
    if (!cloudUser) return;
    setCloudSyncError(null);

    if (!enabled) {
      wipeSyncCryptoKeyFromMemory();
      setSyncPreferences(cloudUser.uid, { syncChatsEnabled: false });
      setSyncChatsEnabled(false);
      setIsSyncUnlocked(false);
      setCloudSyncState('syncOff');
      showToast('Cloud chat sync turned off. Local data remains on this device.');
      return;
    }

    // Turning ON "Sync chats": check whether sync_meta already exists in Firestore
    try {
      setCloudSyncState('syncing');
      const existingMeta = await fetchSyncMetaFromCloud(cloudUser.uid);
      cachedSyncMetaRef.current = existingMeta;
      setSyncDialogError(null);
      if (existingMeta) {
        setCloudSyncState('locked');
        setSyncUnlockRetryAfterMs(getPassphraseBackoffRemainingMs());
        setSyncUnlockOpen(true);
      } else {
        setCloudSyncState('needsSetup');
        setSyncSetupOpen(true);
      }
    } catch (err) {
      setCloudSyncState('error');
      setCloudSyncError(formatCloudSyncErrorMessage(err));
    }
  };

  const handleOpenUnlockSyncDialog = async () => {
    if (!cloudUser) return;
    setSyncDialogError(null);
    try {
      const existingMeta =
        cachedSyncMetaRef.current || (await fetchSyncMetaFromCloud(cloudUser.uid));
      cachedSyncMetaRef.current = existingMeta;
      if (existingMeta) {
        setSyncUnlockRetryAfterMs(getPassphraseBackoffRemainingMs());
        setSyncUnlockOpen(true);
      } else {
        setSyncSetupOpen(true);
      }
    } catch (err) {
      setCloudSyncError(formatCloudSyncErrorMessage(err));
    }
  };

  const handleConfirmSyncSetup = async (
    passphrase: string,
    alsoSyncKeys: boolean
  ) => {
    if (!cloudUser) return;
    setSyncDialogSubmitting(true);
    setSyncDialogError(null);
    try {
      const meta = await initializeCloudSyncPassphrase(cloudUser.uid, passphrase);
      cachedSyncMetaRef.current = meta;
      setSyncPreferences(cloudUser.uid, {
        syncChatsEnabled: true,
        syncKeysEnabled: alsoSyncKeys,
      });
      setSyncChatsEnabled(true);
      setSyncKeysEnabled(alsoSyncKeys);
      setIsSyncUnlocked(true);
      setSyncSetupOpen(false);
      await runFullCloudSync(cloudUser.uid, false, true);
    } catch (err) {
      setSyncDialogError(formatCloudSyncErrorMessage(err));
    } finally {
      setSyncDialogSubmitting(false);
    }
  };

  const handleConfirmSyncUnlock = async (passphrase: string) => {
    if (!cloudUser) return;
    setSyncDialogSubmitting(true);
    setSyncDialogError(null);
    try {
      const res = await unlockCloudSyncWithPassphrase(
        cloudUser.uid,
        passphrase,
        cachedSyncMetaRef.current
      );
      if (!res.unlocked) {
        setSyncUnlockRetryAfterMs(res.retryAfterMs);
        setSyncDialogError(res.error || 'Incorrect sync passphrase.');
        return;
      }
      setSyncChatsEnabled(true);
      setIsSyncUnlocked(true);
      setSyncUnlockOpen(false);
      await runFullCloudSync(cloudUser.uid, false, true);
    } catch (err) {
      setSyncDialogError(formatCloudSyncErrorMessage(err));
    } finally {
      setSyncDialogSubmitting(false);
    }
  };

  const handleToggleSyncKeys = async (enabled: boolean) => {
    if (!cloudUser) return;
    setSyncPreferences(cloudUser.uid, { syncKeysEnabled: enabled });
    setSyncKeysEnabled(enabled);

    if (!enabled) {
      try {
        await deleteEncryptedProfilesFromCloud(cloudUser.uid);
        showToast(
          'Deleted synced API keys from cloud. Your local vault keys remain on this device.'
        );
      } catch (err) {
        setCloudSyncError(formatCloudSyncErrorMessage(err));
      }
    } else if (isSyncUnlocked) {
      await runFullCloudSync(cloudUser.uid, false, false);
    }
  };

  const handleLockCloudSync = useCallback(() => {
    wipeSyncCryptoKeyFromMemory();
    setIsSyncUnlocked(false);
    setCloudSyncState((prev) => (syncChatsEnabled ? 'locked' : prev));
    showToast('Cloud sync locked · Sync encryption key wiped from memory.');
  }, [syncChatsEnabled, showToast, setIsSyncUnlocked, setCloudSyncState]);

  // Lock Vault action: wipes passphrase-encrypted & session-only keys, workspace encryption key, and cloud sync key from volatile memory
  const handleLockVault = useCallback(() => {
    const remainingUnprotected: Record<string, DecryptedSecretBundle> = {};
    for (const prof of profilesRef.current) {
      if (prof.storageMode === 'local_unencrypted' && prof.localSecretBundle) {
        remainingUnprotected[prof.id] = prof.localSecretBundle;
      }
    }
    unlockedSecretsRef.current = remainingUnprotected;
    setUnlockedSecretsMap(remainingUnprotected);
    setProfiles((prev) => prev.filter((p) => p.storageMode !== 'memory_only'));
    lockWorkspaceEncryptionInMemory();
    wipeSyncCryptoKeyFromMemory();
    setIsSyncUnlocked(false);
    setCloudSyncState((prev) => (syncChatsEnabled ? 'locked' : prev));
    globalVideoJobStore.pauseAllJobsOnLock();
    showToast(
      'Vault locked · Protected vault & session keys wiped from memory.'
    );
  }, [syncChatsEnabled, showToast, setIsSyncUnlocked, setCloudSyncState]);

  // Reset all live React state, refs, and in-flight streams when local device storage is wiped
  const handleResetAllLiveLocalState = useCallback(() => {
    isWipingLocalDataRef.current = true;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    streamStore.resetStream();
    setIsGenerating(false);
    setStreamingPreviewText('');

    cancelPendingIndexedDbWrites();
    lockWorkspaceEncryptionInMemory();
    wipeSyncCryptoKeyFromMemory();
    executeVaultLock();
    globalVideoJobStore.pauseAllJobsOnLock();

    unlockedSecretsRef.current = {};
    profilesRef.current = [];
    activeModelIdRef.current = null;
    threadsRef.current = [];

    setUnlockedSecretsMap({});
    setProfiles([]);
    setActiveModelId(null);
    setThreads([]);
    setCurrentThreadId(null);
    setRenamingThreadId(null);
    setVideoJobNotification(null);
    setIsSyncUnlocked(false);

    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(STORAGE_KEYS.MODEL_PROFILES);
      window.localStorage.removeItem(STORAGE_KEYS.ACTIVE_MODEL_ID);
      window.localStorage.removeItem(STORAGE_KEYS.CHAT_THREADS);
    }

    setTimeout(() => {
      isWipingLocalDataRef.current = false;
    }, 0);
  }, []);

  // 15-Minute Inactivity Auto-Lock Watchdog (via exported lib/inactivity-watchdog.ts)
  useEffect(() => {
    const stopWatchdog = startInactivityWatchdog({
      timeoutMs: INACTIVITY_LOCK_DEFAULT_MS,
      onLock: () => {
        const hadUnlockedVaultOrSync =
          Object.keys(unlockedSecretsRef.current).length > 0 ||
          isSyncUnlockedInMemory();
        wipeSyncCryptoKeyFromMemory();
        setIsSyncUnlocked(false);
        if (hadUnlockedVaultOrSync) {
          handleLockVault();
          showToast(
            'Vault and cloud sync auto-locked after 15 minutes of inactivity.'
          );
        } else {
          lockWorkspaceEncryptionInMemory();
        }
      },
    });
    return () => {
      stopWatchdog();
    };
  }, [handleLockVault, showToast]);

  const workspaceThreads = threads.filter(
    (t) =>
      t.workspaceId === activeWorkspaceId &&
      Array.isArray(t.messages) &&
      t.messages.length > 0
  );

  const currentThread =
    (currentThreadId
      ? workspaceThreads.find((t) => t.id === currentThreadId)
      : null) || getStaticFallbackThread(activeWorkspaceId);

  const handleSwitchWorkspace = (targetWorkspaceId: WorkspaceId) => {
    setActiveWorkspaceId(targetWorkspaceId);
    setMainView('chat');

    const existingForWorkspace = threads.filter(
      (t) =>
        t.workspaceId === targetWorkspaceId &&
        Array.isArray(t.messages) &&
        t.messages.length > 0
    );
    setCurrentThreadId(existingForWorkspace[0]?.id ?? null);
  };

  const handleStartNewChat = () => {
    setCurrentThreadId(null);
    setRenamingThreadId(null);
    setMainView('chat');
  };

  const handleDeleteThread = (threadId: string) => {
    void deleteThreadFromIndexedDb(threadId).catch(() => {});
    if (cloudUser?.uid) {
      void deleteThreadFromCloud(cloudUser.uid, threadId).catch(() => {});
    }
    setThreads((prev) => {
      const remaining = prev.filter((t) => t.id !== threadId);
      if (currentThreadId === threadId) {
        const sameWs = remaining.find(
          (t) =>
            t.workspaceId === activeWorkspaceId &&
            Array.isArray(t.messages) &&
            t.messages.length > 0
        );
        setCurrentThreadId(sameWs ? sameWs.id : null);
      }
      return remaining;
    });
  };

  const handleSaveRenameThread = (threadId: string) => {
    if (!renameTitleInput.trim()) {
      setRenamingThreadId(null);
      return;
    }
    setThreads((prev) =>
      prev.map((t) =>
        t.id === threadId
          ? { ...t, title: renameTitleInput.trim(), updatedAt: Date.now() }
          : t
      )
    );
    setRenamingThreadId(null);
  };

  // Save or Update Model Profile
  const handleSaveModelProfile = (
    profile: UserModelProfile,
    secretBundleForSession: DecryptedSecretBundle
  ) => {
    setProfiles((prev) => {
      const exists = prev.some((p) => p.id === profile.id);
      if (exists) {
        return prev.map((p) => (p.id === profile.id ? profile : p));
      }
      return [profile, ...prev];
    });
    setUnlockedSecretsMap((prev) => {
      const next = {
        ...prev,
        [profile.id]: secretBundleForSession,
      };
      unlockedSecretsRef.current = next;
      return next;
    });
    setActiveModelId(profile.id);
    setTimeout(() => {
      globalVideoJobStore.resumePausedJobsAfterUnlock();
    }, 50);
    showToast(`Saved "${profile.customName}" and set as active model.`);
  };

  const handleDeleteModelProfile = (id: string) => {
    const target = profiles.find((p) => p.id === id);
    if (target?.storageMode === 'server_vault' && target.connectionId) {
      void deleteServerVaultConnection(target.connectionId, cloudUser?.uid);
      if (cloudUser?.uid) {
        void deleteVirtualConnectionFromCloud(
          cloudUser.uid,
          target.connectionId
        ).catch(() => {});
      }
    }
    setProfiles((prev) => {
      const next = prev.filter((p) => p.id !== id);
      if (activeModelId === id) {
        setActiveModelId(next[0]?.id || null);
      }
      return next;
    });
    setUnlockedSecretsMap((prev) => {
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
  };

  const handleUnlockSecretInMemory = (
    id: string,
    secretBundle: DecryptedSecretBundle
  ) => {
    setUnlockedSecretsMap((prev) => {
      const next = {
        ...prev,
        [id]: secretBundle,
      };
      unlockedSecretsRef.current = next;
      return next;
    });
    setTimeout(() => {
      globalVideoJobStore.resumePausedJobsAfterUnlock();
    }, 50);
    showToast(
      'API key & custom headers decrypted into volatile RAM for this session.'
    );
  };

  const handlePurgeAllKeys = () => {
    for (const p of profiles) {
      if (p.storageMode === 'server_vault' && p.connectionId) {
        void deleteServerVaultConnection(p.connectionId, cloudUser?.uid);
        if (cloudUser?.uid) {
          void deleteVirtualConnectionFromCloud(
            cloudUser.uid,
            p.connectionId
          ).catch(() => {});
        }
      }
    }
    setProfiles([]);
    setActiveModelId(null);
    setUnlockedSecretsMap({});
    executeVaultLock();
    window.localStorage.removeItem(STORAGE_KEYS.MODEL_PROFILES);
    window.localStorage.removeItem(STORAGE_KEYS.ACTIVE_MODEL_ID);
    showToast('Purged all saved model profiles and wiped memory.');
  };

  // Execute Chat Completion using active user-named model with real SSE streaming
  const executeConversationTurn = async (
    threadToRun: ChatThread,
    messagesHistory: ChatMessage[]
  ) => {
    const activeProfile =
      profiles.find((p) => p.id === activeModelId) || profiles[0];

    if (!activeProfile) {
      const noKeyErrorMsg: ChatMessage = {
        id: `msg_err_${Date.now()}`,
        role: 'assistant',
        content:
          'No API key model is connected. Please click "Inspect API Key / Endpoint" or open "API Keys & Models" to connect and name your model.',
        timestamp: Date.now(),
        modelCustomName: 'System Security Gate',
        isError: true,
        excludeFromHistory: true,
      };
      setThreads((prev) =>
        prev.map((t) =>
          t.id === threadToRun.id
            ? {
                ...t,
                messages: [...messagesHistory, noKeyErrorMsg],
                updatedAt: Date.now(),
              }
            : t
        )
      );
      return;
    }

    const isServerVault =
      activeProfile.storageMode === 'server_vault' &&
      Boolean(activeProfile.connectionId);
    const secretBundle =
      unlockedSecretsMap[activeProfile.id] ||
      (activeProfile.storageMode === 'local_unencrypted'
        ? activeProfile.localSecretBundle
        : undefined);
    const isLocalEndpoint = isLocalhostEndpointUrl(activeProfile.endpointUrl);
    if (
      !isServerVault &&
      (!secretBundle || !secretBundle.rawApiKey) &&
      !isLocalEndpoint
    ) {
      const lockedErrorMsg: ChatMessage = {
        id: `msg_err_${Date.now()}`,
        role: 'assistant',
        content: `Model "${activeProfile.customName}" is currently locked in your AES-256-GCM Vault. Please unlock it with your Vault Passphrase before sending messages.`,
        timestamp: Date.now(),
        modelCustomName: activeProfile.customName,
        provider: activeProfile.provider,
        isError: true,
        excludeFromHistory: true,
      };
      setThreads((prev) =>
        prev.map((t) =>
          t.id === threadToRun.id
            ? {
                ...t,
                messages: [...messagesHistory, lockedErrorMsg],
                updatedAt: Date.now(),
              }
            : t
        )
      );
      return;
    }

    const wsDefinition = PLAYGROUND_WORKSPACES.find(
      (w) => w.id === threadToRun.workspaceId
    );

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsGenerating(true);
    setStreamingPreviewText('');
    streamStore.startStream();

    try {
      const principalId = getOrCreateClientPrincipalId(cloudUser?.uid);
      const res = await executeByokChatCompletion({
        provider: activeProfile.provider,
        apiFormat: activeProfile.apiFormat,
        modelId: activeProfile.modelId,
        endpointUrl: activeProfile.endpointUrl,
        rawApiKey: isServerVault ? '' : secretBundle?.rawApiKey || '',
        connectionId: isServerVault ? activeProfile.connectionId : undefined,
        userId: isServerVault ? principalId : undefined,
        messages: messagesHistory,
        systemInstruction: wsDefinition?.systemInstruction,
        workspaceId: threadToRun.workspaceId,
        workspaceName: wsDefinition?.title,
        creativity: 0.7,
        replyLength: 4096,
        thinkingLevel,
        customHeadersJson: secretBundle?.customHeadersJson,
        optionalParamsJson: activeProfile.optionalParamsJson,
        signal: controller.signal,
        onPartialUpdate: (partial) => {
          streamStore.appendChunk(partial);
        },
        onReasoningUpdate: (reasoning) => {
          streamStore.appendReasoning(reasoning);
        },
        onStatusUpdate: (status) => {
          streamStore.setStatus(status);
        },
      });

      const finalSnapshot = streamStore.finishStream();
      const resolvedFirstTokenMs =
        res.firstTokenMs ?? finalSnapshot.firstTokenMs ?? undefined;

      if (res.wasAborted) {
        // If user clicked Stop, preserve any streamed partial text AND mark `excludeFromHistory: true`
        // so stopped/incomplete replies are never sent to the model on subsequent turns.
        const stoppedContent = res.content.trim()
          ? res.content
          : '_Generation stopped by user before tokens arrived._';

        const stoppedMsg: ChatMessage = {
          id: `msg_stop_${Date.now()}`,
          role: 'assistant',
          content: stoppedContent,
          timestamp: Date.now(),
          modelCustomName: activeProfile.customName,
          provider: activeProfile.provider,
          firstTokenMs: resolvedFirstTokenMs,
          responseTimeMs: res.responseTimeMs,
          excludeFromHistory: true,
          isPartialStopped: true,
        };

        setThreads((prev) =>
          prev.map((t) =>
            t.id === threadToRun.id
              ? {
                  ...t,
                  messages: [...messagesHistory, stoppedMsg],
                  updatedAt: Date.now(),
                }
              : t
          )
        );
        return;
      }

      const assistantMsg: ChatMessage = {
        id: `msg_${Date.now()}`,
        role: 'assistant',
        content: res.content,
        timestamp: Date.now(),
        modelCustomName: activeProfile.customName,
        provider: activeProfile.provider,
        firstTokenMs: resolvedFirstTokenMs,
        responseTimeMs: res.responseTimeMs,
        groundingCitations: res.groundingCitations,
      };

      setThreads((prev) =>
        prev.map((t) =>
          t.id === threadToRun.id
            ? {
                ...t,
                messages: [...messagesHistory, assistantMsg],
                updatedAt: Date.now(),
              }
            : t
        )
      );

      if (activeProfile.status !== 'connected') {
        setProfiles((prev) =>
          prev.map((p) =>
            p.id === activeProfile.id ? { ...p, status: 'connected' } : p
          )
        );
      }
    } catch (err) {
      streamStore.finishStream();
      const httpStatus = (err as any)?.httpStatus;
      const errMessage =
        err instanceof Error
          ? err.message
          : 'Failed to complete request with upstream model endpoint.';
      const errorBubble: ChatMessage = {
        id: `msg_err_${Date.now()}`,
        role: 'assistant',
        content: errMessage,
        timestamp: Date.now(),
        modelCustomName: activeProfile.customName,
        provider: activeProfile.provider,
        isError: true,
        httpStatus,
        excludeFromHistory: true,
      };
      setThreads((prev) =>
        prev.map((t) =>
          t.id === threadToRun.id
            ? {
                ...t,
                messages: [...messagesHistory, errorBubble],
                updatedAt: Date.now(),
              }
            : t
        )
      );
    } finally {
      streamStore.resetStream();
      setIsGenerating(false);
      setStreamingPreviewText('');
      abortControllerRef.current = null;
    }
  };

  const handleSendMessage = async (
    text: string,
    attachments?: ChatAttachment[],
    attachmentName?: string,
    attachmentTruncated?: boolean,
    llmPromptOverride?: string
  ) => {
    const activeProfile =
      profiles.find((p) => p.id === activeModelId) || profiles[0];

    const userMsg: ChatMessage = {
      id: `msg_user_${Date.now()}`,
      role: 'user',
      content: text,
      llmPromptOverride,
      timestamp: Date.now(),
      modelCustomName: activeProfile?.customName || 'Unassigned',
      attachmentName: attachmentName || attachments?.[0]?.name,
      attachmentTruncated,
      attachments,
    };

    const isDraftThread =
      !currentThreadId || !threads.some((t) => t.id === currentThread.id);
    const resolvedThreadId = isDraftThread
      ? createFreshThread(activeWorkspaceId).id
      : currentThread.id;

    const updatedMessages = [...currentThread.messages, userMsg];
    const autoTitle =
      currentThread.messages.length === 0
        ? text.replace(/\n/g, ' ').slice(0, 42) +
          (text.length > 42 ? '...' : '')
        : currentThread.title;

    const updatedThread: ChatThread = {
      ...currentThread,
      id: resolvedThreadId,
      workspaceId: activeWorkspaceId,
      title: autoTitle,
      messages: updatedMessages,
      updatedAt: Date.now(),
    };

    setThreads((prev) => {
      const exists = prev.some((t) => t.id === updatedThread.id);
      if (exists) {
        return prev.map((t) => (t.id === updatedThread.id ? updatedThread : t));
      }
      return [updatedThread, ...prev];
    });
    setCurrentThreadId(updatedThread.id);

    await executeConversationTurn(updatedThread, updatedMessages);
  };

  const handleStopGenerating = () => {
    abortControllerRef.current?.abort();
  };

  const handleAppendCompletedTurn = (
    userMsg: ChatMessage,
    assistantMsg: ChatMessage
  ) => {
    const isDraftThread =
      !currentThreadId || !threads.some((t) => t.id === currentThread.id);
    const resolvedThreadId = isDraftThread
      ? createFreshThread(activeWorkspaceId).id
      : currentThread.id;
    const updatedMessages = [
      ...currentThread.messages,
      userMsg,
      assistantMsg,
    ];
    const autoTitle =
      currentThread.messages.length === 0
        ? userMsg.content.replace(/\n/g, ' ').slice(0, 42) +
          (userMsg.content.length > 42 ? '...' : '')
        : currentThread.title;
    const updatedThread: ChatThread = {
      ...currentThread,
      id: resolvedThreadId,
      workspaceId: activeWorkspaceId,
      title: autoTitle,
      messages: updatedMessages,
      updatedAt: Date.now(),
    };
    setThreads((prev) => {
      const exists = prev.some((t) => t.id === updatedThread.id);
      if (exists) {
        return prev.map((t) =>
          t.id === updatedThread.id ? updatedThread : t
        );
      }
      return [updatedThread, ...prev];
    });
    setCurrentThreadId(updatedThread.id);
  };

  const handleHideAssistantMessage = (msgId: string) => {
    setThreads((prev) =>
      prev.map((t) => {
        if (t.id !== currentThread.id) return t;
        return {
          ...t,
          messages: t.messages.map((m) =>
            m.id === msgId
              ? {
                  ...m,
                  excludeFromHistory: true,
                  isReportedHidden: true,
                }
              : m
          ),
          updatedAt: Date.now(),
        };
      })
    );
    showToast('Reply hidden and excluded from future conversation history.');
  };

  const handleRetryLastTurn = async () => {
    const cleanHistory = currentThread.messages.filter(
      (m) => !m.isError && !m.excludeFromHistory
    );
    if (cleanHistory.length === 0) return;

    const updatedThread: ChatThread = {
      ...currentThread,
      messages: cleanHistory,
      updatedAt: Date.now(),
    };

    setThreads((prev) =>
      prev.map((t) => (t.id === updatedThread.id ? updatedThread : t))
    );

    await executeConversationTurn(updatedThread, cleanHistory);
  };

  const activeWorkspaceMeta =
    activeWorkspaceId === 'default'
      ? null
      : PLAYGROUND_WORKSPACES.find((w) => w.id === activeWorkspaceId) || null;

  // Render full AppShellSkeleton in SSR HTML and first client render until IndexedDB hydration finishes
  // (Skips the 350ms minimum display time so the real app appears immediately once hydration completes)
  if (!isHydrated) {
    return <AppShellSkeleton />;
  }

  return (
    <MotionConfig reducedMotion="user">
    <div className="h-screen w-screen overflow-hidden flex bg-[#FFF8F3] text-[#30251F] relative">
      {/* Mobile Backdrop when Side Panel is open on small screens */}
      <AnimatePresence>
        {sidePanelOpen && (
          <motion.div
            key="mobile-sidebar-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={M3_SPRINGS.expressiveFastEffects}
            onClick={() => setSidePanelOpen(false)}
            className="fixed inset-0 z-20 bg-[#30251F]/35 backdrop-blur-[2px] lg:hidden"
            aria-hidden="true"
          />
        )}
      </AnimatePresence>

      {/* Material 3 Expressive Collapsible Navigation Drawer (surface-container-low #FFF2E9) */}
      <aside
        className={`${
          sidePanelOpen
            ? 'translate-x-0 w-[284px] rounded-r-[28px] lg:rounded-none shadow-[0_20px_50px_rgba(48,37,31,0.16)] lg:shadow-none'
            : '-translate-x-full w-[284px]'
        } ${
          desktopSidebarCollapsed
            ? 'lg:-translate-x-full lg:w-0'
            : 'lg:translate-x-0 lg:w-[284px]'
        } fixed lg:static inset-y-0 left-0 z-30 bg-[#FFF2E9] border-r border-[#EBD6C8] flex flex-col justify-between transition-all duration-300 ease-[cubic-bezier(0.34,1.3,0.64,1)] overflow-hidden shrink-0`}
      >
        <div className="p-4 space-y-5 flex-1 overflow-y-auto min-w-[284px]">
          {/* Top Header: Expressive Pebble Brand & Morphing Extended FAB */}
          <div className="space-y-4">
            <div className="flex items-center justify-between px-1.5">
              <div className="flex items-center gap-2.5">
                <motion.div
                  whileHover={{ rotate: -8, scale: 1.08 }}
                  transition={M3_SPRINGS.expressiveFastSpatial}
                >
                  <PebbleBrandLogo size={34} />
                </motion.div>
                <div>
                  <span className="font-heading font-extrabold text-[20px] text-[#30251F] tracking-tight block leading-none">
                    Pebble
                  </span>
                  <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#783D28]">
                    BYOK Studio
                  </span>
                </div>
              </div>

              <M3RippleButton
                tone="warm"
                onClick={() => setSidePanelOpen(false)}
                className="lg:hidden min-w-[44px] min-h-[44px] w-11 h-11 rounded-[12px] flex items-center justify-center text-[#783D28] hover:bg-[#FFE1D0]"
                ariaLabel="Close sidebar"
              >
                <X className="w-4 h-4" />
              </M3RippleButton>
            </div>

            {/* Material 3 Expressive Extended FAB (concentric 16px inside sidebar p-4) */}
            <M3RippleButton
              morph="fab"
              tone="dark"
              onClick={() => {
                handleStartNewChat();
                setSidePanelOpen(false);
              }}
              className="w-full min-h-[52px] px-5 py-3 rounded-[16px] bg-[#F47F55] hover:bg-[#EA7348] text-[#30251F] font-heading font-bold text-[15px] flex items-center justify-center gap-2.5 shadow-[0_4px_14px_rgba(244,127,85,0.28)] hover:shadow-[0_6px_20px_rgba(223,104,66,0.34)]"
            >
              <Plus className="w-5 h-5 shrink-0 stroke-[2.5]" />
              <span>New Chat</span>
            </M3RippleButton>
          </div>

          {/* Main Navigation Items with Spring Sliding M3 Active Indicator Pill */}
          <nav className="space-y-1.5" aria-label="Primary Workspace Navigation">
            {(() => {
              const activeNavKey =
                mainView === 'chat' && activeWorkspaceId === 'default'
                  ? 'chat'
                  : mainView === 'playground' ||
                    (mainView === 'chat' && activeWorkspaceId !== 'default')
                  ? 'playground'
                  : 'models';

              const navItems = [
                {
                  key: 'chat' as const,
                  label: 'Chat',
                  icon: MessageSquare,
                  onClick: () => {
                    setActiveWorkspaceId('default');
                    setMainView('chat');
                    setSidePanelOpen(false);
                    const defaultThreads = threads.filter(
                      (t) =>
                        t.workspaceId === 'default' &&
                        Array.isArray(t.messages) &&
                        t.messages.length > 0
                    );
                    setCurrentThreadId(defaultThreads[0]?.id ?? null);
                  },
                },
                {
                  key: 'playground' as const,
                  label: 'Playground',
                  icon: Layers,
                  prefetch: () => prefetchWorkspaceChunk('playground'),
                  onClick: () => {
                    setMainView('playground');
                    setSidePanelOpen(false);
                  },
                },
                {
                  key: 'models' as const,
                  label: 'API Keys & Models',
                  icon: KeyRound,
                  prefetch: () => prefetchWorkspaceChunk('models'),
                  onClick: () => {
                    setMainView('models');
                    setSidePanelOpen(false);
                  },
                },
              ];

              return navItems.map((item) => {
                const IconComp = item.icon;
                const isActive = activeNavKey === item.key;
                return (
                  <M3RippleButton
                    key={item.key}
                    morph="pill"
                    tone="warm"
                    onMouseEnter={item.prefetch}
                    onFocus={item.prefetch}
                    onTouchStart={item.prefetch}
                    onClick={item.onClick}
                    className={`w-full min-h-[48px] px-4 py-2.5 rounded-[12px] flex items-center justify-between text-[14px] transition-colors ${
                      isActive
                        ? 'text-[#30251F] font-bold'
                        : 'text-[#6E584E] hover:bg-[#FCECE1] hover:text-[#30251F] font-medium'
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="m3-active-nav-pill"
                        transition={M3_SPRINGS.expressiveFastSpatial}
                        className="absolute inset-0 rounded-[12px] bg-[#FFE1D0] border border-[#DF6842]/30"
                        aria-hidden="true"
                      />
                    )}
                    <div className="relative z-10 flex items-center gap-3">
                      <IconComp
                        className={`w-[18px] h-[18px] transition-transform duration-200 ${
                          isActive ? 'text-[#A9532F] scale-110' : ''
                        }`}
                      />
                      <span>{item.label}</span>
                    </div>
                    {item.key === 'playground' && (
                      <span className="relative z-10 font-mono text-[11px] font-semibold text-[#783D28] tabular-nums">
                        11
                      </span>
                    )}
                  </M3RippleButton>
                );
              });
            })()}

            <PWAInstallButton />
          </nav>

          {/* Active Specialized Workspace Indicator if inside a Playground Workspace (outer 22px - 12px = 10px inner) */}
          {activeWorkspaceMeta && (
            <motion.div
              initial={{ opacity: 0, y: 8, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={M3_SPRINGS.expressiveDefaultSpatial}
              className="p-3 rounded-[22px] bg-[#FCECE1] border border-[#EBD6C8] space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[#783D28]">
                  Active Studio
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setMainView('playground');
                    setSidePanelOpen(false);
                  }}
                  className="min-h-[34px] px-2.5 rounded-[10px] text-[12px] font-semibold text-[#B8431A] hover:bg-[#FFE1D0] flex items-center cursor-pointer"
                >
                  Switch
                </button>
              </div>
              <div className="flex items-center gap-2.5">
                <M3ExpressiveShapeBadge
                  isActive
                  className="w-9 h-9 rounded-[10px] bg-[#FFFFFF] border border-[#EBD6C8]"
                >
                  <WorkspaceGeometricIcon
                    iconType={activeWorkspaceMeta.iconType}
                    isActive
                  />
                </M3ExpressiveShapeBadge>
                <div className="min-w-0">
                  <div className="font-heading font-bold text-[13px] text-[#30251F] truncate">
                    {activeWorkspaceMeta.title}
                  </div>
                  <div className="text-[11px] text-[#6E584E] truncate">
                    {activeWorkspaceMeta.specialtyBadge}
                  </div>
                </div>
              </div>
            </motion.div>
          )}

          {/* Recent Conversation Threads List with Rename & Delete (shown only once at least 1 message is sent) */}
          {(workspaceThreads.length > 0 || cloudSyncState === 'syncing') && (
            <div className="pt-2 border-t border-[#F0DED2] space-y-2">
              <div className="px-2 flex items-center justify-between text-[12px] font-semibold text-[#7A6459]">
                <span>
                  {activeWorkspaceMeta
                    ? `${activeWorkspaceMeta.title} Chats`
                    : 'Recent Conversations'}
                </span>
              </div>

              {cloudSyncState === 'syncing' && <SidebarThreadRowsSkeleton />}

              <div className="space-y-1">
                {workspaceThreads.map((thread, idx) => {
                  const isSelected =
                    mainView === 'chat' &&
                    currentThreadId !== null &&
                    thread.id === currentThreadId;
                  const isRenaming = renamingThreadId === thread.id;

                  return (
                    <motion.div
                      key={thread.id}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{
                        duration: 0.18,
                        delay: Math.min(idx * 0.025, 0.15),
                        ease: [0.16, 1, 0.3, 1],
                      }}
                      className={`group rounded-[12px] px-2.5 py-1 flex items-center justify-between gap-1 text-[13px] transition-all duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                        isSelected
                          ? 'bg-[#FFF0E5] text-[#30251F] font-semibold shadow-[inset_2px_0_0_#DF6842]'
                          : 'text-[#7A6459] hover:bg-[#FFF8F3] hover:text-[#30251F] hover:translate-x-[1.5px]'
                      }`}
                    >
                      {isRenaming ? (
                        <div className="flex items-center gap-1 w-full">
                          <input
                            type="text"
                            value={renameTitleInput}
                            onChange={(e) =>
                              setRenameTitleInput(e.target.value)
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                handleSaveRenameThread(thread.id);
                              } else if (e.key === 'Escape') {
                                setRenamingThreadId(null);
                              }
                            }}
                            autoFocus
                            className="flex-1 min-w-0 min-h-[44px] px-2 py-1 rounded-[8px] bg-[#FFFFFF] border border-[#DF6842] text-[13px] text-[#30251F] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveRenameThread(thread.id)}
                            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#2E6F4E] hover:bg-[#E6F4EC] rounded-[8px] cursor-pointer"
                            aria-label="Save thread title"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingThreadId(null)}
                            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#7A6459] hover:bg-[#F3E6DE] rounded-[8px] cursor-pointer"
                            aria-label="Cancel rename"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setCurrentThreadId(thread.id);
                              setMainView('chat');
                              setSidePanelOpen(false);
                            }}
                            className="flex-1 min-h-[44px] text-left truncate py-1 flex items-center cursor-pointer"
                          >
                            <span className="truncate">{thread.title}</span>
                          </button>

                          <div className="flex items-center gap-0.5 opacity-80 group-hover:opacity-100 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingThreadId(thread.id);
                                setRenameTitleInput(thread.title);
                              }}
                              className="min-w-[44px] min-h-[44px] rounded-[8px] flex items-center justify-center text-[#7A6459] hover:text-[#30251F] hover:bg-[#FFFFFF] cursor-pointer"
                              title="Rename conversation"
                              aria-label={`Rename ${thread.title}`}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteThread(thread.id)}
                              className="min-w-[44px] min-h-[44px] rounded-[8px] flex items-center justify-center text-[#A84436] hover:bg-[#FBEAE5] cursor-pointer"
                              title="Delete conversation"
                              aria-label={`Delete ${thread.title}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </>
                      )}
                    </motion.div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Sidebar Cloud Sync & Optional Google Sign-In Footer */}
        <CloudSyncSidebarCard
          isHydrated={isHydrated}
          user={cloudUser}
          authReady={authReady}
          syncState={cloudSyncState}
          syncChatsEnabled={syncChatsEnabled}
          syncKeysEnabled={syncKeysEnabled}
          isSyncUnlocked={isSyncUnlocked}
          undecryptableCount={undecryptableCount}
          lastSyncedAt={lastSyncedAt}
          syncError={cloudSyncError}
          encryptedProfileCount={
            profiles.filter((p) => p.storageMode === 'encrypted_local').length
          }
          threadCount={
            threads.filter(
              (t) => Array.isArray(t.messages) && t.messages.length > 0
            ).length
          }
          onSignIn={handleGoogleSignIn}
          onSignOut={handleGoogleSignOut}
          onSyncNow={() => {
            if (cloudUser?.uid) {
              void runFullCloudSync(cloudUser.uid, false, true);
            }
          }}
          onLockSync={handleLockCloudSync}
          onUnlockSync={handleOpenUnlockSyncDialog}
          onToggleSyncChats={handleToggleSyncChats}
          onToggleSyncKeys={handleToggleSyncKeys}
          onOpenDeleteCloudData={() => setDeleteDialogMode('cloud_data')}
          onOpenDeleteAccount={() => setDeleteDialogMode('account')}
        />
      </aside>

      {/* Main Viewport Content Area */}
      <main className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={`${mainView}:${activeWorkspaceId}`}
            initial={{ opacity: 0, y: 10, scale: 0.992 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.995 }}
            transition={M3_SPRINGS.expressiveDefaultSpatial}
            className="flex-1 flex flex-col min-w-0 h-full overflow-hidden"
          >
            {mainView === 'chat' && activeWorkspaceId === 'default' && (
          <ChatWorkspaceView
            activeWorkspaceId={activeWorkspaceId}
            currentThread={currentThread}
            workspaceThreads={workspaceThreads}
            profiles={profiles}
            activeModelId={activeModelId}
            unlockedSecretsMap={unlockedSecretsMap}
            isGenerating={isGenerating}
            streamingPreviewText={streamingPreviewText}
            thinkingLevel={thinkingLevel}
            onChangeThinkingLevel={setThinkingLevel}
            onSendMessage={handleSendMessage}
            onStopGenerating={handleStopGenerating}
            onRetryLastTurn={handleRetryLastTurn}
            onSelectActiveModel={(id) => {
              setActiveModelId(id);
              const prof = profiles.find((p) => p.id === id);
              if (prof) {
                showToast(`Switched active model to "${prof.customName}"`);
              }
            }}
            onUnlockSecretInMemory={handleUnlockSecretInMemory}
            onOpenModelsManager={() => setMainView('models')}
            onOpenPlayground={() => setMainView('playground')}
            onToggleSidePanel={handleToggleSidePanel}
            onSelectThread={(tId) => setCurrentThreadId(tId)}
            onStartNewThread={handleStartNewChat}
            onHideAssistantMessage={handleHideAssistantMessage}
          />
        )}

        {mainView === 'chat' && activeWorkspaceId !== 'default' && (
          <div className="flex-1 flex flex-col h-full overflow-hidden">
            {activeWorkspaceId !== 'code-chat' && (
              <header className="px-4 sm:px-6 py-3 bg-[#FFF8F3]/95 border-b border-[#EBD6C8] flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3">
                  <M3RippleButton
                    tone="warm"
                    onClick={handleToggleSidePanel}
                    className="min-w-[44px] min-h-[44px] w-11 h-11 bg-[#FCECE1] hover:bg-[#FFE1D0] flex items-center justify-center text-[#30251F] shrink-0"
                    ariaLabel="Toggle side navigation panel"
                    title="Toggle side navigation panel"
                  >
                    <PanelLeft className="w-5 h-5" />
                  </M3RippleButton>
                  {activeWorkspaceMeta && (
                    <div className="flex items-center gap-2.5">
                      <M3ExpressiveShapeBadge
                        isActive
                        className="w-9 h-9 bg-[#FFE1D0]"
                      >
                        <WorkspaceGeometricIcon
                          iconType={activeWorkspaceMeta.iconType}
                          isActive
                        />
                      </M3ExpressiveShapeBadge>
                      <div>
                        <div className="font-heading font-extrabold text-[16px] text-[#30251F] leading-tight">
                          {activeWorkspaceMeta.title}
                        </div>
                        <div className="text-[11px] font-medium text-[#6E584E] leading-tight">
                          {activeWorkspaceMeta.specialtyBadge}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {profiles.length > 0 ? (
                    <M3Select
                      value={activeModelId || ''}
                      align="right"
                      ariaLabel="Select active model"
                      className="min-w-[210px] max-w-[300px]"
                      options={profiles.map((p) => ({
                        value: p.id,
                        label: p.customName,
                        description: p.modelId,
                      }))}
                      onChange={(id) => {
                        setActiveModelId(id);
                        const prof = profiles.find((p) => p.id === id);
                        if (prof) {
                          showToast(`Switched active model to "${prof.customName}"`);
                        }
                      }}
                    />
                  ) : (
                    <M3RippleButton
                      tone="dark"
                      onClick={() => setMainView('models')}
                      className="min-h-[44px] bg-[#F47F55] px-4 py-2 text-[12px] font-bold text-[#30251F] hover:bg-[#DF6842]"
                    >
                      + Connect API Key
                    </M3RippleButton>
                  )}

                  <M3RippleButton
                    tone="warm"
                    onClick={() => setMainView('playground')}
                    className="min-h-[44px] border border-[#EBD6C8] bg-[#FFFFFF] px-4 py-2 text-[12px] font-semibold text-[#783D28] hover:bg-[#FFE1D0]"
                  >
                    All Workspaces
                  </M3RippleButton>
                </div>
              </header>
            )}

            <div className="flex-1 min-h-0 overflow-hidden">
              {activeWorkspaceId === 'code-chat' && (
                <CodeChatIdeStudio
                  currentThread={currentThread}
                  workspaceThreads={workspaceThreads}
                  onSelectThread={(tId) => setCurrentThreadId(tId)}
                  onStartNewChat={handleStartNewChat}
                  profiles={profiles}
                  activeModelId={activeModelId}
                  onSelectModelId={(id) => {
                    setActiveModelId(id);
                    const prof = profiles.find((p) => p.id === id);
                    if (prof) {
                      showToast(`Switched active model to "${prof.customName}"`);
                    }
                  }}
                  activeProfile={
                    profiles.find((p) => p.id === activeModelId) || null
                  }
                  unlockedSecretsMap={unlockedSecretsMap}
                  isGenerating={isGenerating}
                  streamingPreviewText={streamingPreviewText}
                  initialPromptHandoff={promptHandoff}
                  onClearPromptHandoff={() => setPromptHandoff(null)}
                  onSendMessage={(text, attachments, llmPromptOverride) =>
                    handleSendMessage(
                      text,
                      attachments,
                      undefined,
                      undefined,
                      llmPromptOverride
                    )
                  }
                  onStopGenerating={handleStopGenerating}
                  onOpenModelsManager={() => setMainView('models')}
                  onBackToPlayground={() => setMainView('playground')}
                  onHideAssistantMessage={handleHideAssistantMessage}
                  onAppendCompletedTurn={handleAppendCompletedTurn}
                  onToggleSidePanel={handleToggleSidePanel}
                  thinkingLevel={thinkingLevel}
                  onChangeThinkingLevel={setThinkingLevel}
                />
              )}

              {activeWorkspaceId === 'image-gen' && (
                <ImageGenWorkspace
                  profiles={profiles}
                  activeProfile={
                    profiles.find((p) => p.id === activeModelId) || null
                  }
                  unlockedSecretsMap={unlockedSecretsMap}
                  initialPromptHandoff={promptHandoff}
                  onClearPromptHandoff={() => setPromptHandoff(null)}
                  onSelectActiveModel={(id) => setActiveModelId(id)}
                  onOpenModelsManager={() => setMainView('models')}
                  onOpenModelsManagerWithModality={(modality) => {
                    setPresetModality(modality);
                    setMainView('models');
                  }}
                />
              )}

              {activeWorkspaceId === 'video-gen' && (
                <VideoGenWorkspace
                  profiles={profiles}
                  activeProfile={
                    profiles.find((p) => p.id === activeModelId) || null
                  }
                  unlockedSecretsMap={unlockedSecretsMap}
                  initialPromptHandoff={promptHandoff}
                  onClearPromptHandoff={() => setPromptHandoff(null)}
                  onSelectActiveModel={(id) => setActiveModelId(id)}
                  onOpenModelsManager={() => setMainView('models')}
                  onOpenModelsManagerWithModality={(modality) => {
                    setPresetModality(modality);
                    setMainView('models');
                  }}
                  initialSelectedJobId={selectedVideoJobId}
                  onClearSelectedJobId={() => setSelectedVideoJobId(null)}
                />
              )}

              {activeWorkspaceId === 'prompt-engineer' && (
                <PromptEngineerWorkspace
                  profiles={profiles}
                  activeProfile={
                    profiles.find((p) => p.id === activeModelId) || null
                  }
                  unlockedSecretsMap={unlockedSecretsMap}
                  onSelectActiveModel={(id) => setActiveModelId(id)}
                  onHandoffToWorkspace={(targetWsId, engineeredPrompt) => {
                    setPromptHandoff(engineeredPrompt);
                    handleSwitchWorkspace(targetWsId);
                    showToast(
                      `Sent optimized prompt to ${
                        PLAYGROUND_WORKSPACES.find((w) => w.id === targetWsId)
                          ?.title || targetWsId
                      }`
                    );
                  }}
                  onOpenModelsManager={() => setMainView('models')}
                />
              )}

              {activeWorkspaceId === 'voice-gen' && (
                <VoiceGenWorkspace
                  profiles={profiles}
                  activeProfile={
                    profiles.find((p) => p.id === activeModelId) || null
                  }
                  unlockedSecretsMap={unlockedSecretsMap}
                  initialPromptHandoff={promptHandoff}
                  onClearPromptHandoff={() => setPromptHandoff(null)}
                  onSelectActiveModel={(id) => setActiveModelId(id)}
                  onOpenModelsManager={() => setMainView('models')}
                  onOpenModelsManagerWithModality={(modality) => {
                    setPresetModality(modality);
                    setMainView('models');
                  }}
                />
              )}

              {activeWorkspaceId === 'data-analyst' && (
                <DataAnalystWorkspace
                  activeProfile={
                    profiles.find((p) => p.id === activeModelId) || null
                  }
                  unlockedSecretsMap={unlockedSecretsMap}
                  initialPromptHandoff={promptHandoff}
                  onClearPromptHandoff={() => setPromptHandoff(null)}
                  onOpenModelsManager={() => setMainView('models')}
                />
              )}

              {activeWorkspaceId === 'documentation' && (
                <DocumentsStudioWorkspace
                  activeProfile={
                    profiles.find((p) => p.id === activeModelId) || null
                  }
                  unlockedSecretsMap={unlockedSecretsMap}
                  initialPromptHandoff={promptHandoff}
                  onClearPromptHandoff={() => setPromptHandoff(null)}
                  onOpenModelsManager={() => setMainView('models')}
                />
              )}

              {(activeWorkspaceId === 'tutor-learning' ||
                activeWorkspaceId === 'business-manager' ||
                activeWorkspaceId === 'web-research' ||
                activeWorkspaceId === 'multi-agent') && (
                <SpecializedStrategicWorkspaces
                  workspaceId={activeWorkspaceId}
                  profiles={profiles}
                  activeProfile={
                    profiles.find((p) => p.id === activeModelId) || null
                  }
                  unlockedSecretsMap={unlockedSecretsMap}
                  initialPromptHandoff={promptHandoff}
                  onClearPromptHandoff={() => setPromptHandoff(null)}
                  onSelectActiveModel={(id) => setActiveModelId(id)}
                  onOpenModelsManager={() => setMainView('models')}
                  onOpenModelsManagerWithModality={(modality) => {
                    setPresetModality(modality);
                    setMainView('models');
                  }}
                />
              )}
            </div>
          </div>
        )}

        {mainView === 'playground' && (
          <div className="flex-1 flex flex-col h-full overflow-hidden">
            <header className="px-4 sm:px-6 py-3 bg-[#FFF8F3]/95 border-b border-[#EBD6C8] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3">
                <M3RippleButton
                  tone="warm"
                  onClick={handleToggleSidePanel}
                  className="min-w-[44px] min-h-[44px] w-11 h-11 bg-[#FCECE1] hover:bg-[#FFE1D0] flex items-center justify-center text-[#30251F] shrink-0"
                  ariaLabel="Toggle side navigation panel"
                  title="Toggle side navigation panel"
                >
                  <PanelLeft className="w-5 h-5" />
                </M3RippleButton>
                <span className="font-heading font-extrabold text-[17px] text-[#30251F]">
                  Playground Directory
                </span>
              </div>
              <M3RippleButton
                tone="warm"
                onClick={() => setMainView('chat')}
                className="min-h-[44px] px-4 py-2 bg-[#FFFFFF] border border-[#EBD6C8] hover:bg-[#FFE1D0] text-[13px] font-semibold text-[#30251F]"
              >
                Return to Chat
              </M3RippleButton>
            </header>

            <PlaygroundDirectory
              activeWorkspaceId={activeWorkspaceId}
              threads={threads}
              onSelectWorkspace={(wsId) => handleSwitchWorkspace(wsId)}
            />
          </div>
        )}

        {mainView === 'models' && (
          <div className="flex-1 flex flex-col h-full overflow-hidden">
            <header className="px-4 sm:px-6 py-3 bg-[#FFF8F3]/95 border-b border-[#EBD6C8] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3">
                <M3RippleButton
                  tone="warm"
                  onClick={handleToggleSidePanel}
                  className="min-w-[44px] min-h-[44px] w-11 h-11 bg-[#FCECE1] hover:bg-[#FFE1D0] flex items-center justify-center text-[#30251F] shrink-0"
                  ariaLabel="Toggle side navigation panel"
                  title="Toggle side navigation panel"
                >
                  <PanelLeft className="w-5 h-5" />
                </M3RippleButton>
                <span className="font-heading font-extrabold text-[17px] text-[#30251F]">
                  Connect &amp; Manage API Key Models
                </span>
              </div>
            </header>

            <ModelsManagerView
              profiles={profiles}
              activeModelId={activeModelId}
              unlockedSecretsMap={unlockedSecretsMap}
              currentUserId={cloudUser?.uid}
              presetModality={presetModality}
              onClearPresetModality={() => setPresetModality(null)}
              onSaveProfile={handleSaveModelProfile}
              onDeleteProfile={handleDeleteModelProfile}
              onSelectActiveModel={(id) => {
                setActiveModelId(id);
                setMainView('chat');
              }}
              onUnlockSecretInMemory={handleUnlockSecretInMemory}
              onPurgeAllKeys={handlePurgeAllKeys}
              onReturnToChat={() => setMainView('chat')}
              onLockVault={handleLockVault}
              onOpenDataBackup={() => setDataBackupModalOpen(true)}
              onOpenPrivacyGuarantee={() => setZeroTrustModalOpen(true)}
            />
          </div>
        )}
          </motion.div>
        </AnimatePresence>
      </main>

            {/* Floating Warm Apricot Background Video Job Toast (outer 22px - 12px = 10px inner) */}
      <AnimatePresence>
        {videoJobNotification && (
          <motion.div
            key="video-job-notification"
            initial={{ opacity: 0, y: -10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.96 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            role="status"
            aria-live="polite"
            className="fixed top-4 right-4 z-50 flex items-center gap-3 p-3 rounded-[22px] bg-[#FFF0E5] border border-[#DF6842] text-[#783D28] shadow-[0_8px_24px_rgba(244,127,85,0.2)]"
          >
            <button
              type="button"
              onClick={() => {
                setSelectedVideoJobId(videoJobNotification.job.id);
                handleSwitchWorkspace('video-gen');
                setVideoJobNotification(null);
              }}
              className="flex items-center gap-3 text-left focus:outline-none focus:ring-2 focus:ring-[#DF6842] rounded-[10px] cursor-pointer"
            >
              <div className="w-8 h-8 rounded-[10px] bg-[#F47F55] text-[#30251F] flex items-center justify-center shrink-0">
                {videoJobNotification.type === 'paused_locked' ? (
                  <Lock className="w-4 h-4" />
                ) : (
                  <Film className="w-4 h-4" />
                )}
              </div>
              <div className="text-[13px] min-w-0 max-w-[260px]">
                <div className="font-heading font-bold text-[#30251F] truncate">
                  {videoJobNotification.type === 'paused_locked'
                    ? 'Locked: unlock to resume'
                    : videoJobNotification.type === 'completed'
                    ? 'Video Render Complete!'
                    : videoJobNotification.type === 'timed_out_recoverable'
                    ? 'Video Polling Timed Out (Recoverable)'
                    : 'Video Render Failed'}
                </div>
                <div className="text-[12px] text-[#7A6459] truncate">
                  {videoJobNotification.message}
                </div>
              </div>
              <span className="min-h-[40px] px-3 py-1.5 rounded-[10px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[12px] font-semibold flex items-center transition-colors shrink-0">
                Open Job
              </span>
            </button>
            <button
              type="button"
              onClick={() => setVideoJobNotification(null)}
              className="min-w-[40px] min-h-[40px] rounded-[10px] flex items-center justify-center text-[#7A6459] hover:text-[#30251F] hover:bg-[#FFE1D0] cursor-pointer"
              aria-label="Dismiss video job notification"
            >
              <X className="w-4 h-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Subtle M3 Expressive Floating Snackbar Toast */}
      <AnimatePresence>
        {vaultToast && (
          <motion.div
            key={vaultToast}
            initial={{ opacity: 0, y: 18, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.94 }}
            transition={M3_SPRINGS.expressiveDefaultSpatial}
            role="status"
            aria-live="polite"
            className="fixed bottom-5 right-5 z-50 px-4 py-3 rounded-[16px] bg-[#30251F] text-[#FFF4EC] text-[13px] font-semibold shadow-[0_12px_32px_rgba(48,37,31,0.28)] border border-[#7A6459]/30 flex items-center gap-2.5"
          >
            <ShieldCheck className="w-4 h-4 text-[#F47F55] shrink-0" />
            <span>{vaultToast}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Security Check Modal (Lazy-loaded on open) */}
      {securityModalOpen && (
        <SecurityAuditModal
          isOpen={securityModalOpen}
          onClose={() => setSecurityModalOpen(false)}
          liveDecryptedKeys={Object.values(unlockedSecretsMap)
            .map((b) => b.rawApiKey)
            .filter(Boolean)}
        />
      )}

      {/* Workspace Data & Backup Modal (IndexedDB, Lazy-loaded on open) */}
      {dataBackupModalOpen && (
        <WorkspaceDataBackupModal
          isOpen={dataBackupModalOpen}
          onClose={() => setDataBackupModalOpen(false)}
          onClearLocalStorageThreads={() => {
            window.localStorage.removeItem(STORAGE_KEYS.CHAT_THREADS);
            setThreads([]);
            setCurrentThreadId(null);
          }}
          onImportComplete={() => {
            void loadThreadsFromIndexedDb().then((loaded) => {
              const valid = loaded.filter(
                (t) => t && Array.isArray(t.messages) && t.messages.length > 0
              );
              setThreads(valid);
              setCurrentThreadId(valid[0]?.id ?? null);
            });
          }}
        />
      )}

      {/* Phase 4 Zero-Trust BYOK Privacy & Security Guarantee Modal (Lazy-loaded on open) */}
      {zeroTrustModalOpen && (
        <ZeroTrustPrivacyModal
          isOpen={zeroTrustModalOpen}
          onClose={() => setZeroTrustModalOpen(false)}
          onOpenSecurityAudit={() => {
            setZeroTrustModalOpen(false);
            setSecurityModalOpen(true);
          }}
        />
      )}

      {/* Zero-Knowledge Sync Setup Dialog */}
      <SyncSetupDialog
        isOpen={syncSetupOpen}
        userEmail={cloudUser?.email || null}
        isSubmitting={syncDialogSubmitting}
        error={syncDialogError}
        onClose={() => {
          setSyncSetupOpen(false);
          setSyncChatsEnabled(false);
          setCloudSyncState('syncOff');
        }}
        onConfirmSetup={handleConfirmSyncSetup}
      />

      {/* Zero-Knowledge Sync Unlock Dialog */}
      <SyncUnlockDialog
        isOpen={syncUnlockOpen}
        userEmail={cloudUser?.email || null}
        isSubmitting={syncDialogSubmitting}
        error={syncDialogError}
        retryAfterMs={syncUnlockRetryAfterMs}
        onClose={() => {
          setSyncUnlockOpen(false);
          setCloudSyncState(syncChatsEnabled ? 'locked' : 'syncOff');
        }}
        onUnlock={handleConfirmSyncUnlock}
      />

      {/* Cloud Data & Account Deletion Dialog */}
      {deleteDialogMode && (
        <DeleteAccountDialog
          isOpen={deleteDialogMode !== null}
          mode={deleteDialogMode}
          onClose={() => setDeleteDialogMode(null)}
          onLocalDataWiped={handleResetAllLiveLocalState}
          onSuccess={(mode, localWiped) => {
            wipeSyncCryptoKeyFromMemory();
            setSyncChatsEnabled(false);
            setSyncKeysEnabled(false);
            setIsSyncUnlocked(false);
            setUndecryptableCount(0);
            if (localWiped) {
              handleResetAllLiveLocalState();
            }
            if (mode === 'cloud_data') {
              showToast('Cloud data was deleted from Firestore');
              setCloudSyncState('syncOff');
            } else {
              showToast('Your account was deleted');
              setCloudUser(null);
              setCloudSyncState('idle');
            }
          }}
          onTriggerExport={() => setDataBackupModalOpen(true)}
        />
      )}

      {/* ?perf=1 Performance Diagnostic HUD */}
      <PerfDiagnosticHud />
    </div>
    </MotionConfig>
  );
}
