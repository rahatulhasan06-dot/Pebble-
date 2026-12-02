'use client';

import React, { useState, useRef, useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3RippleButton,
  M3SegmentedGroup,
  M3Select,
  M3Switch,
} from '@/components/m3/M3ExpressivePrimitives';
import {
  Shuffle,
  RefreshCw,
  Users,
  Settings,
  X,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Check,
  Upload,
  RotateCcw,
  Download,
  Flag,
  Search,
  Link2,
  Info,
  Eye,
  EyeOff,
  Copy,
  Trash2,
  Plus,
  Sparkles,
  Lock,
  Globe,
  FolderGit2,
  LogOut,
  ExternalLink,
  KeyRound,
  AlertCircle,
} from 'lucide-react';
import { UserModelProfile } from '@/lib/types';
import { ProjectFileItem } from '@/lib/coding-agent/project-files';
import { ModelGeometricAvatar } from '@/components/PebbleBrand';
import {
  STUDIO_SETTINGS_TABS,
  StudioSettingsTabId,
  STUDIO_INTEGRATIONS_CATALOG,
  STUDIO_PREVIEW_TIPS,
  StudioTipCardItem,
} from './CodeChatStudioData';
import {
  GitHubUserProfile,
  GitHubRepoSummary,
  verifyGitHubToken,
  listUserGitHubRepos,
  createAndPushGitHubRepo,
  pushFilesToGitHubRepo,
  pullFilesFromGitHubRepo,
} from '@/lib/github-sync';

export interface AppVersionHistoryItem {
  id: string;
  promptTitle: string;
  timestamp: number;
  fileCount: number;
  isCurrent?: boolean;
  snapshotFiles?: ProjectFileItem[];
}

interface SecretRowItem {
  id: string;
  badge: string;
  name: string;
  value: string;
  revealed: boolean;
}

export function CodeChatStudioSheetAndTray({
  activeSection,
  previewTipsOpen = false,
  onClosePreviewTips,
  onSelectPreviewTip,
  moreTrayOpen,
  onCloseMoreTray,
  settingsSheetOpen,
  activeSettingsTab,
  onOpenSettingsTab,
  onCloseSettingsSheet,
  onRemixApp,
  onReloadApp,
  profiles,
  activeModelId,
  onSelectModelId,
  activeProfile,
  onOpenModelsManager,
  customSystemInstruction,
  defaultSystemInstruction,
  onSaveSystemInstruction,
  selectedStack,
  stackOptions,
  onSelectStack,
  agentAutonomyMode,
  onSwitchAgentAutonomyMode,
  files = [],
  filesCount,
  isExportingZip,
  onDownloadZip,
  onTriggerImportZip,
  onImportGitHubFiles,
  versionHistory,
  onRestoreVersion,
  onShowNotice,
}: {
  activeSection?: string;
  previewTipsOpen?: boolean;
  onClosePreviewTips?: () => void;
  onSelectPreviewTip?: (tip: StudioTipCardItem) => void;
  moreTrayOpen: boolean;
  onCloseMoreTray: () => void;
  settingsSheetOpen: boolean;
  activeSettingsTab: StudioSettingsTabId;
  onOpenSettingsTab: (tab: StudioSettingsTabId) => void;
  onCloseSettingsSheet: () => void;
  onRemixApp: () => void;
  onReloadApp: () => void;
  profiles: UserModelProfile[];
  activeModelId: string | null;
  onSelectModelId?: (id: string) => void;
  activeProfile: UserModelProfile | null;
  onOpenModelsManager: () => void;
  customSystemInstruction: string;
  defaultSystemInstruction: string;
  onSaveSystemInstruction: (nextText: string) => void;
  selectedStack: string;
  stackOptions: readonly { id: string; label: string; desc: string }[];
  onSelectStack: (stackId: string) => void;
  agentAutonomyMode: 'full_auto' | 'supervised';
  onSwitchAgentAutonomyMode: (mode: 'full_auto' | 'supervised') => void;
  files?: ProjectFileItem[];
  filesCount: number;
  isExportingZip: boolean;
  onDownloadZip: () => void;
  onTriggerImportZip: () => void;
  onImportGitHubFiles?: (
    importedFiles: ProjectFileItem[],
    commitLabel: string
  ) => void;
  versionHistory: AppVersionHistoryItem[];
  onRestoreVersion: (versionId: string) => void;
  onShowNotice: (msg: string) => void;
}) {
  const tabsScrollRef = useRef<HTMLDivElement | null>(null);
  const instructionFileInputRef = useRef<HTMLInputElement | null>(null);

  // Chat tab states
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
  const [builtInModelLabel, setBuiltInModelLabel] = useState(
    'Default (Gemini 3.1 Pro Preview)'
  );
  const [instructionsModalOpen, setInstructionsModalOpen] = useState(false);
  const [draftInstructions, setDraftInstructions] = useState(
    customSystemInstruction
  );
  const [goFurtherModalOpen, setGoFurtherModalOpen] = useState(false);
  const [goFurtherTab, setGoFurtherTab] = useState<'plan' | 'apikey'>('plan');

  // Share tab states
  const [generalAccess, setGeneralAccess] = useState<'restricted' | 'anyone'>(
    'restricted'
  );
  const [shareAccessDropdownOpen, setShareAccessDropdownOpen] = useState(false);
  const [inviteEmailInput, setInviteEmailInput] = useState('');
  const [sharedPeople, setSharedPeople] = useState<
    { email: string; role: string }[]
  >([{ email: 'you@pebblestudio.dev', role: 'Owner' }]);
  const [defaultFullscreen, setDefaultFullscreen] = useState(false);
  const [includeChatHistory, setIncludeChatHistory] = useState(true);
  const [copiedShareLink, setCopiedShareLink] = useState(false);

  // Publish tab states
  const [isPublished, setIsPublished] = useState(false);
  const [publishedAt, setPublishedAt] = useState<string | null>(null);

  // Versions tab states
  const [versionSearchQuery, setVersionSearchQuery] = useState('');
  const [selectedVersionId, setSelectedVersionId] = useState<string>(
    versionHistory[0]?.id || 'v-current'
  );

  // GitHub tab states (Real OAuth + PAT Login & Repo Sync)
  const [githubToken, setGithubToken] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return window.localStorage.getItem('pebble_github_token') || '';
  });
  const [githubUser, setGithubUser] = useState<GitHubUserProfile | null>(null);
  const [githubRepos, setGithubRepos] = useState<GitHubRepoSummary[]>([]);
  const [githubPatInput, setGithubPatInput] = useState('');
  const [githubShowPatInput, setGithubShowPatInput] = useState(false);
  const [githubAuthLoading, setGithubAuthLoading] = useState(false);
  const [githubSyncLoading, setGithubSyncLoading] = useState(false);
  const [githubError, setGithubError] = useState<string | null>(null);
  const [githubStatusMessage, setGithubStatusMessage] = useState<string | null>(
    null
  );
  const [githubPrivateRepo, setGithubPrivateRepo] = useState(true);
  const [githubImportTarget, setGithubImportTarget] = useState('');
  const [repoNameInput, setRepoNameInput] = useState('pebble-studio-app');
  const [syncedRepoUrl, setSyncedRepoUrl] = useState<string | null>(null);
  const [syncedRepoFullName, setSyncedRepoFullName] = useState<string | null>(
    null
  );

  const completeGitHubSignIn = async (token: string) => {
    const trimmed = token.trim();
    if (!trimmed) {
      setGithubError('Please enter a valid GitHub access token.');
      return;
    }
    setGithubAuthLoading(true);
    setGithubError(null);
    setGithubStatusMessage(null);
    try {
      const profile = await verifyGitHubToken(trimmed);
      setGithubToken(trimmed);
      setGithubUser(profile);
      setGithubPatInput('');
      setGithubShowPatInput(false);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('pebble_github_token', trimmed);
      }
      const repos = await listUserGitHubRepos(trimmed);
      setGithubRepos(repos);
      if (repos.length > 0 && !githubImportTarget) {
        setGithubImportTarget(repos[0].full_name);
      }
      setGithubStatusMessage(`Signed in as @${profile.login}`);
      onShowNotice(`Connected to GitHub as @${profile.login}`);
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'GitHub sign-in failed.';
      setGithubError(msg);
      if (typeof window !== 'undefined') {
        window.localStorage.removeItem('pebble_github_token');
      }
      setGithubToken('');
      setGithubUser(null);
    } finally {
      setGithubAuthLoading(false);
    }
  };

  useEffect(() => {
    if (githubToken && !githubUser) {
      completeGitHubSignIn(githubToken);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const handleOAuthMessage = (event: MessageEvent) => {
      const origin = event.origin || '';
      if (
        origin &&
        !origin.endsWith('.run.app') &&
        !origin.includes('localhost') &&
        origin !== window.location.origin
      ) {
        return;
      }
      if (
        event.data?.type === 'OAUTH_AUTH_SUCCESS' &&
        event.data?.provider === 'github' &&
        typeof event.data?.accessToken === 'string'
      ) {
        completeGitHubSignIn(event.data.accessToken);
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        setGithubAuthLoading(false);
        setGithubError(
          typeof event.data?.error === 'string'
            ? event.data.error
            : 'GitHub OAuth authorization was cancelled.'
        );
      }
    };
    window.addEventListener('message', handleOAuthMessage);
    return () => window.removeEventListener('message', handleOAuthMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleGitHubOAuthPopup = async () => {
    setGithubAuthLoading(true);
    setGithubError(null);
    setGithubStatusMessage(null);
    try {
      const res = await fetch(
        `/api/github/auth/url?origin=${encodeURIComponent(
          window.location.origin
        )}`
      );
      const data = (await res.json()) as {
        configured?: boolean;
        url?: string;
        redirectUri?: string;
        message?: string;
      };

      if (!data.configured || !data.url) {
        setGithubAuthLoading(false);
        setGithubShowPatInput(true);
        setGithubError(
          data.message ||
            'GitHub OAuth App is not configured yet. Sign in instantly below with a GitHub Personal Access Token.'
        );
        return;
      }

      const popup = window.open(
        data.url,
        'github_oauth_popup',
        'width=600,height=720'
      );
      if (!popup) {
        setGithubAuthLoading(false);
        setGithubError(
          'Popup was blocked by the browser. Allow popups or sign in below with a GitHub token.'
        );
      }
    } catch {
      setGithubAuthLoading(false);
      setGithubShowPatInput(true);
      setGithubError(
        'Could not reach /api/github/auth/url. You can sign in directly below using a GitHub Personal Access Token.'
      );
    }
  };

  const handleGitHubSignOut = () => {
    setGithubToken('');
    setGithubUser(null);
    setGithubRepos([]);
    setSyncedRepoUrl(null);
    setSyncedRepoFullName(null);
    setGithubError(null);
    setGithubStatusMessage(null);
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem('pebble_github_token');
    }
    onShowNotice('Signed out of GitHub');
  };

  const handleCreateAndSyncGitHubRepo = async () => {
    if (!githubToken || !githubUser) {
      setGithubError('Please sign in to GitHub first.');
      return;
    }
    setGithubSyncLoading(true);
    setGithubError(null);
    setGithubStatusMessage(null);
    try {
      const result = await createAndPushGitHubRepo({
        token: githubToken,
        ownerLogin: githubUser.login,
        repoName: repoNameInput.trim() || 'pebble-studio-app',
        isPrivate: githubPrivateRepo,
        files,
      });
      setSyncedRepoUrl(result.htmlUrl);
      setSyncedRepoFullName(result.fullName);
      setGithubImportTarget(result.fullName);
      setGithubStatusMessage(
        `Pushed ${result.pushedCount} file${
          result.pushedCount === 1 ? '' : 's'
        } to ${result.fullName} (${result.defaultBranch})`
      );
      onShowNotice(`Synced ${result.pushedCount} files to ${result.fullName}`);
      const updatedRepos = await listUserGitHubRepos(githubToken);
      setGithubRepos(updatedRepos);
    } catch (err: unknown) {
      setGithubError(
        err instanceof Error ? err.message : 'Failed to sync repository.'
      );
    } finally {
      setGithubSyncLoading(false);
    }
  };

  const handlePushToExistingRepo = async () => {
    if (!githubToken || !githubUser) {
      setGithubError('Please sign in to GitHub first.');
      return;
    }
    const targetFullName = (
      githubImportTarget ||
      syncedRepoFullName ||
      ''
    ).trim();
    if (!targetFullName.includes('/')) {
      setGithubError('Select or enter a repository as "owner/repo".');
      return;
    }
    setGithubSyncLoading(true);
    setGithubError(null);
    setGithubStatusMessage(null);
    try {
      const matched = githubRepos.find((r) => r.full_name === targetFullName);
      const res = await pushFilesToGitHubRepo({
        token: githubToken,
        fullName: targetFullName,
        branch: matched?.default_branch || 'main',
        files,
      });
      setSyncedRepoUrl(res.htmlUrl);
      setSyncedRepoFullName(targetFullName);
      setGithubStatusMessage(
        `Pushed ${res.pushedCount} file${
          res.pushedCount === 1 ? '' : 's'
        } to ${targetFullName}@${res.branch}`
      );
      onShowNotice(`Pushed ${res.pushedCount} files to ${targetFullName}`);
    } catch (err: unknown) {
      setGithubError(
        err instanceof Error ? err.message : 'Failed to push files to GitHub.'
      );
    } finally {
      setGithubSyncLoading(false);
    }
  };

  const handlePullFromGitHubRepo = async () => {
    const targetFullName = (
      githubImportTarget ||
      syncedRepoFullName ||
      ''
    ).trim();
    if (!targetFullName) {
      setGithubError('Enter a repository like "owner/repo" to import.');
      return;
    }
    setGithubSyncLoading(true);
    setGithubError(null);
    setGithubStatusMessage(null);
    try {
      const result = await pullFilesFromGitHubRepo({
        token: githubToken || undefined,
        fullName: targetFullName,
      });
      onImportGitHubFiles?.(
        result.files,
        `GitHub Pull: ${result.fullName}@${result.branch}`
      );
      setSyncedRepoFullName(result.fullName);
      setSyncedRepoUrl(`https://github.com/${result.fullName}`);
      setGithubStatusMessage(
        `Imported ${result.files.length} files from ${result.fullName}@${result.branch}`
      );
      onShowNotice(
        `Imported ${result.files.length} files from ${result.fullName}`
      );
      onCloseSettingsSheet();
    } catch (err: unknown) {
      setGithubError(
        err instanceof Error
          ? err.message
          : 'Failed to import files from GitHub.'
      );
    } finally {
      setGithubSyncLoading(false);
    }
  };

  // Integrations tab states
  const [integrationSearchQuery, setIntegrationSearchQuery] = useState('');
  const [enabledIntegrations, setEnabledIntegrations] = useState<
    Record<string, boolean>
  >({});

  // Secrets tab states
  const [secretsList, setSecretsList] = useState<SecretRowItem[]>([
    {
      id: 'sec-gemini',
      badge: 'GE',
      name: 'GEMINI_API_KEY',
      value: activeProfile
        ? `Connected (${activeProfile.customName})`
        : 'AIzaSy••••••••••••••••••••••••',
      revealed: false,
    },
  ]);

  const scrollTabsBar = (dir: 'left' | 'right') => {
    if (!tabsScrollRef.current) return;
    tabsScrollRef.current.scrollBy({
      left: dir === 'left' ? -160 : 160,
      behavior: 'smooth',
    });
  };

  const handleUploadInstructionFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const txt = await file.text();
      if (txt.trim()) {
        setDraftInstructions((prev) =>
          prev.trim() ? `${prev.trim()}\n\n${txt.trim()}` : txt.trim()
        );
        onShowNotice(`Imported instructions from ${file.name}`);
      }
    } catch {
      // ignore
    } finally {
      e.target.value = '';
    }
  };

  const filteredVersions = versionHistory.filter((v) =>
    v.promptTitle
      .toLowerCase()
      .includes(versionSearchQuery.trim().toLowerCase())
  );

  const filteredIntegrations = STUDIO_INTEGRATIONS_CATALOG.filter(
    (item) =>
      item.name
        .toLowerCase()
        .includes(integrationSearchQuery.trim().toLowerCase()) ||
      item.description
        .toLowerCase()
        .includes(integrationSearchQuery.trim().toLowerCase())
  );

  return (
    <>
      {/* 1. BOTTOM 4-TILE MORE (`•••`) ACTION OVERLAY */}
      <AnimatePresence>
        {moreTrayOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex flex-col justify-end"
          >
            <div
              onClick={onCloseMoreTray}
              className="fixed inset-0 bg-[#30251F]/35 backdrop-blur-[3px]"
              aria-hidden="true"
            />

            <motion.div
              initial={{ opacity: 0, y: 24, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 16, scale: 0.96 }}
              transition={M3_SPRINGS.expressiveDefaultSpatial}
              role="dialog"
              aria-label="More studio actions"
              className="relative z-10 max-w-md w-full mx-auto px-4 pb-20 pt-4"
            >
              <div className="grid grid-cols-4 gap-2.5 p-3 rounded-[28px] bg-[#FFF8F3]/95 border border-[#EBD6C8] shadow-[0_24px_64px_rgba(48,37,31,0.22)]">
                {/* Tile 1: Remix */}
                <M3RippleButton
                  type="button"
                  tone="warm"
                  morph="none"
                  onClick={() => {
                    onCloseMoreTray();
                    onRemixApp();
                  }}
                  className="min-h-[84px] rounded-[20px] bg-[#FFFFFF] hover:bg-[#FCECE1] border border-[#EBD6C8] p-2.5 flex flex-col items-center justify-center gap-2 text-[#30251F] group"
                >
                  <div className="w-10 h-10 rounded-[14px] bg-[#FFF2E9] group-hover:bg-[#FFE1D0] text-[#783D28] flex items-center justify-center transition-colors">
                    <Shuffle className="w-5 h-5" />
                  </div>
                  <span className="text-[12px] font-semibold leading-tight">
                    Remix
                  </span>
                </M3RippleButton>

                {/* Tile 2: Reload app */}
                <M3RippleButton
                  type="button"
                  tone="warm"
                  morph="none"
                  onClick={() => {
                    onCloseMoreTray();
                    onReloadApp();
                  }}
                  className="min-h-[84px] rounded-[20px] bg-[#FFFFFF] hover:bg-[#FCECE1] border border-[#EBD6C8] p-2.5 flex flex-col items-center justify-center gap-2 text-[#30251F] group"
                >
                  <div className="w-10 h-10 rounded-[14px] bg-[#FFF2E9] group-hover:bg-[#FFE1D0] text-[#783D28] flex items-center justify-center transition-colors">
                    <RefreshCw className="w-5 h-5" />
                  </div>
                  <span className="text-[12px] font-semibold leading-tight whitespace-nowrap">
                    Reload app
                  </span>
                </M3RippleButton>

                {/* Tile 3: Sharing */}
                <M3RippleButton
                  type="button"
                  tone="warm"
                  morph="none"
                  onClick={() => {
                    onCloseMoreTray();
                    onOpenSettingsTab('share');
                  }}
                  className="min-h-[84px] rounded-[20px] bg-[#FFFFFF] hover:bg-[#FCECE1] border border-[#EBD6C8] p-2.5 flex flex-col items-center justify-center gap-2 text-[#30251F] group"
                >
                  <div className="w-10 h-10 rounded-[14px] bg-[#FFF2E9] group-hover:bg-[#FFE1D0] text-[#783D28] flex items-center justify-center transition-colors">
                    <Users className="w-5 h-5" />
                  </div>
                  <span className="text-[12px] font-semibold leading-tight">
                    Sharing
                  </span>
                </M3RippleButton>

                {/* Tile 4: Settings */}
                <M3RippleButton
                  type="button"
                  tone="warm"
                  morph="none"
                  onClick={() => {
                    onCloseMoreTray();
                    onOpenSettingsTab('chat');
                  }}
                  className="min-h-[84px] rounded-[20px] bg-[#FFFFFF] hover:bg-[#FCECE1] border border-[#EBD6C8] p-2.5 flex flex-col items-center justify-center gap-2 text-[#30251F] group"
                >
                  <div className="w-10 h-10 rounded-[14px] bg-[#FFF2E9] group-hover:bg-[#FFE1D0] text-[#783D28] flex items-center justify-center transition-colors">
                    <Settings className="w-5 h-5" />
                  </div>
                  <span className="text-[12px] font-semibold leading-tight">
                    Settings
                  </span>
                </M3RippleButton>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 2. 7-TAB STUDIO SHEET */}
      <AnimatePresence>
        {settingsSheetOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-50 flex justify-end"
          >
            <div
              onClick={onCloseSettingsSheet}
              className="fixed inset-0 bg-[#30251F]/35 backdrop-blur-[3px]"
              aria-hidden="true"
            />

            <motion.aside
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={M3_SPRINGS.expressiveDefaultSpatial}
              role="dialog"
              aria-modal="true"
              aria-label="Studio settings and integrations"
              className="relative z-10 w-full max-w-[460px] h-full bg-[#FFF8F3] border-l border-[#EBD6C8] rounded-l-[28px] shadow-[0_24px_64px_rgba(48,37,31,0.24)] flex flex-col overflow-hidden"
            >
              {/* Top Horizontal Scrollable 7-Tab Header Bar with M3 Spring Pill */}
              <div className="px-2.5 py-3 bg-[#FFF2E9] border-b border-[#EBD6C8] flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => scrollTabsBar('left')}
                  aria-label="Scroll tabs left"
                  className="w-8 h-8 rounded-[10px] hover:bg-[#FCECE1] text-[#7A6459] hover:text-[#30251F] flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <div
                  ref={tabsScrollRef}
                  className="flex-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5"
                >
                  {STUDIO_SETTINGS_TABS.map((tab) => {
                    const isActive = activeSettingsTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => onOpenSettingsTab(tab.id)}
                        className={`relative h-9 px-3.5 text-[13px] font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-[border-radius,color] duration-200 cursor-pointer shrink-0 ${
                          isActive
                            ? 'rounded-[12px] text-[#30251F]'
                            : 'rounded-[12px] bg-[#FFFFFF]/70 hover:bg-[#FCECE1] text-[#7A6459] hover:text-[#30251F] border border-[#EBD6C8]'
                        }`}
                      >
                        {isActive && (
                          <motion.span
                            layoutId="studio-sheet-active-tab"
                            transition={M3_SPRINGS.expressiveFastSpatial}
                            className="absolute inset-0 rounded-[12px] bg-[#FFE1D0] border border-[#DF6842]/45 shadow-2xs"
                            aria-hidden="true"
                          />
                        )}
                        <span className="relative z-10 inline-flex items-center gap-1.5">
                          {isActive && (
                            <span className="w-1.5 h-1.5 rounded-full bg-[#DF6842]" />
                          )}
                          <span>{tab.label}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => scrollTabsBar('right')}
                  aria-label="Scroll tabs right"
                  className="w-8 h-8 rounded-[10px] hover:bg-[#FCECE1] text-[#7A6459] hover:text-[#30251F] flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>

                <M3RippleButton
                  type="button"
                  tone="warm"
                  onClick={onCloseSettingsSheet}
                  ariaLabel="Close settings"
                  className="w-10 h-10 rounded-[12px] bg-[#FFFFFF] hover:bg-[#FCECE1] border border-[#EBD6C8] text-[#30251F] flex items-center justify-center shrink-0 ml-0.5"
                >
                  <X className="w-4 h-4" />
                </M3RippleButton>
              </div>

            {/* Sheet Body */}
            <div className="flex-1 overflow-y-auto p-5">
              <AnimatePresence mode="wait">
                <motion.div
                  key={activeSettingsTab}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={M3_SPRINGS.expressiveFastSpatial}
                  className="space-y-6"
                >
              {/* --------------------------------------------------------- */}
              {/* TAB 1: CHAT SETTINGS (00:25 - 00:29, 00:51 - 01:02)       */}
              {/* --------------------------------------------------------- */}
              {activeSettingsTab === 'chat' && (
                <div className="space-y-6">
                  <h2 className="font-heading font-bold text-[20px] text-[#30251F]">
                    Chat settings
                  </h2>

                  {/* 1. Select model to use in Chat */}
                  <div className="space-y-2">
                    <label className="block text-[13px] font-semibold text-[#7A6459]">
                      Select model to use in Chat
                    </label>
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setModelDropdownOpen((v) => !v)}
                        className="w-full px-4 py-3.5 rounded-[16px] bg-[#FFFFFF] hover:bg-[#FFF0E5]/50 border border-[#F0DED2] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer shadow-2xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {activeProfile ? (
                            <ModelGeometricAvatar
                              provider={activeProfile.provider}
                              size={26}
                            />
                          ) : (
                            <Sparkles className="w-4 h-4 text-[#DF6842] shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="text-[14px] font-semibold text-[#30251F] truncate">
                              {activeProfile
                                ? `${activeProfile.customName} (${activeProfile.modelId})`
                                : builtInModelLabel}
                            </div>
                          </div>
                        </div>
                        <ChevronDown
                          className={`w-4 h-4 text-[#7A6459] shrink-0 transition-transform ${
                            modelDropdownOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>

                      {modelDropdownOpen && (
                        <div className="mt-1.5 rounded-[18px] bg-[#FFFFFF] border border-[#F0DED2] shadow-xl p-1.5 space-y-1 z-20">
                          {[
                            'Default (Gemini 3.1 Pro Preview)',
                            'Gemini 3 Flash Preview',
                            'Gemini 2.5 Pro',
                          ].map((presetLabel) => {
                            const isSelected =
                              !activeProfile &&
                              builtInModelLabel === presetLabel;
                            return (
                              <button
                                key={presetLabel}
                                type="button"
                                onClick={() => {
                                  setBuiltInModelLabel(presetLabel);
                                  setModelDropdownOpen(false);
                                }}
                                className={`w-full px-3.5 py-2.5 rounded-[12px] flex items-center justify-between text-left text-[13px] font-medium transition-colors cursor-pointer ${
                                  isSelected
                                    ? 'bg-[#FFF0E5] text-[#30251F] font-semibold'
                                    : 'hover:bg-[#FFF8F3] text-[#30251F]'
                                }`}
                              >
                                <span>{presetLabel}</span>
                                {isSelected && (
                                  <Check className="w-4 h-4 text-[#DF6842]" />
                                )}
                              </button>
                            );
                          })}

                          {profiles.length > 0 && (
                            <div className="pt-1 mt-1 border-t border-[#F0DED2] space-y-1">
                              <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#7A6459]">
                                Connected BYOK Profiles
                              </div>
                              {profiles.map((prof) => {
                                const isCurrent = prof.id === activeModelId;
                                return (
                                  <button
                                    key={prof.id}
                                    type="button"
                                    onClick={() => {
                                      onSelectModelId?.(prof.id);
                                      setModelDropdownOpen(false);
                                    }}
                                    className={`w-full px-3 py-2 rounded-[12px] flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                                      isCurrent
                                        ? 'bg-[#FFF0E5] text-[#30251F]'
                                        : 'hover:bg-[#FFF8F3] text-[#30251F]'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <ModelGeometricAvatar
                                        provider={prof.provider}
                                        size={22}
                                      />
                                      <div className="min-w-0">
                                        <div className="text-[13px] font-semibold truncate">
                                          {prof.customName}
                                        </div>
                                        <div className="text-[11px] font-mono text-[#7A6459] truncate">
                                          {prof.modelId}
                                        </div>
                                      </div>
                                    </div>
                                    {isCurrent && (
                                      <Check className="w-4 h-4 text-[#DF6842] shrink-0" />
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          <div className="pt-1 border-t border-[#F0DED2]">
                            <button
                              type="button"
                              onClick={() => {
                                setModelDropdownOpen(false);
                                onCloseSettingsSheet();
                                onOpenModelsManager();
                              }}
                              className="w-full px-3 py-2 rounded-[10px] text-[12px] font-semibold text-[#A9532F] hover:bg-[#FFF0E5] text-left cursor-pointer"
                            >
                              + Connect or Manage API Keys
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 2. System Instructions -> Opens Full Instructions Modal (00:55 - 00:59) */}
                  <div className="space-y-2">
                    <label className="block text-[13px] font-semibold text-[#7A6459]">
                      System Instructions
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftInstructions(customSystemInstruction);
                        setInstructionsModalOpen(true);
                      }}
                      className="w-full p-4 rounded-[16px] bg-[#FFFFFF] hover:bg-[#FFF0E5]/50 border border-[#F0DED2] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer shadow-2xs"
                    >
                      <div className="min-w-0">
                        <div className="text-[14px] font-semibold text-[#30251F]">
                          Custom instructions
                        </div>
                        <div className="text-[12px] text-[#7A6459] truncate mt-0.5">
                          {customSystemInstruction === defaultSystemInstruction
                            ? 'Add custom instructions to guide the coding assistant...'
                            : customSystemInstruction}
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#7A6459] shrink-0" />
                    </button>
                  </div>

                  {/* 3. Usage Card -> Gear Button opens "Go further with Studio" Modal (01:00 - 01:01) */}
                  <div className="space-y-2">
                    <label className="block text-[13px] font-semibold text-[#7A6459]">
                      Usage
                    </label>
                    <div className="p-4 rounded-[16px] bg-[#FFFFFF] border border-[#F0DED2] flex items-center justify-between gap-3 shadow-2xs">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded-[6px] bg-[#FFE1D0] text-[#783D28] font-mono text-[11px] font-bold uppercase">
                            PRO
                          </span>
                          <span className="text-[14px] font-semibold text-[#30251F]">
                            {activeProfile
                              ? `BYOK Active (${activeProfile.customName})`
                              : 'Pebble Studio Tier'}
                          </span>
                        </div>
                        <p className="text-[12px] text-[#7A6459] leading-relaxed">
                          Higher rate limits and sticky fallback to Gemini 3.1
                          Pro
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setGoFurtherModalOpen(true)}
                        aria-label="Configure usage and billing plan"
                        className="w-9 h-9 rounded-[10px] bg-[#FFF8F3] hover:bg-[#FFF0E5] border border-[#F0DED2] text-[#30251F] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                      >
                        <Settings className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* 4. Stack & Execution Mode */}
                  <div className="space-y-2 pt-2 border-t border-[#F0DED2]">
                    <label className="block text-[13px] font-semibold text-[#7A6459]">
                      Execution Autonomy &amp; Stack
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => onSwitchAgentAutonomyMode('full_auto')}
                        className={`p-3 rounded-[14px] border text-left transition-colors cursor-pointer ${
                          agentAutonomyMode === 'full_auto'
                            ? 'bg-[#FFF0E5] border-[#F47F55] text-[#30251F]'
                            : 'bg-[#FFFFFF] border-[#F0DED2] text-[#7A6459]'
                        }`}
                      >
                        <div className="text-[13px] font-semibold text-[#30251F]">
                          Full Auto
                        </div>
                        <div className="text-[11px] text-[#7A6459] mt-0.5">
                          Apply changes immediately with checkpoint restore
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onSwitchAgentAutonomyMode('supervised')}
                        className={`p-3 rounded-[14px] border text-left transition-colors cursor-pointer ${
                          agentAutonomyMode === 'supervised'
                            ? 'bg-[#FFF0E5] border-[#F47F55] text-[#30251F]'
                            : 'bg-[#FFFFFF] border-[#F0DED2] text-[#7A6459]'
                        }`}
                      >
                        <div className="text-[13px] font-semibold text-[#30251F]">
                          Supervised
                        </div>
                        <div className="text-[11px] text-[#7A6459] mt-0.5">
                          Stage diffs for manual approval before merge
                        </div>
                      </button>
                    </div>

                    <div className="pt-2 space-y-1.5">
                      {stackOptions.map((st) => {
                        const isSel = selectedStack === st.id;
                        return (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => onSelectStack(st.id)}
                            className={`w-full px-3.5 py-2.5 rounded-[12px] border flex items-center justify-between text-left transition-colors cursor-pointer ${
                              isSel
                                ? 'bg-[#FFF0E5] border-[#F47F55] text-[#30251F]'
                                : 'bg-[#FFFFFF] hover:bg-[#FFF8F3] border-[#F0DED2] text-[#30251F]'
                            }`}
                          >
                            <div>
                              <div className="text-[13px] font-semibold">
                                {st.label}
                              </div>
                              <div className="text-[11px] text-[#7A6459]">
                                {st.desc}
                              </div>
                            </div>
                            {isSel && (
                              <Check className="w-4 h-4 text-[#DF6842] shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* --------------------------------------------------------- */}
              {/* TAB 2: SHARE YOUR APP (00:49 - 00:50)                     */}
              {/* --------------------------------------------------------- */}
              {activeSettingsTab === 'share' && (
                <div className="space-y-6">
                  <div className="flex items-center justify-between">
                    <h2 className="font-heading font-bold text-[20px] text-[#30251F]">
                      Share your app
                    </h2>
                    <span
                      title="Control who can view or remix your Studio app"
                      className="text-[#7A6459]"
                    >
                      <Info className="w-4 h-4" />
                    </span>
                  </div>

                  {/* General access */}
                  <div className="space-y-2">
                    <label className="block text-[13px] font-semibold text-[#7A6459]">
                      General access
                    </label>
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setShareAccessDropdownOpen((v) => !v)}
                        className="w-full p-3.5 rounded-[16px] bg-[#FFFFFF] border border-[#F0DED2] flex items-center justify-between gap-3 text-left cursor-pointer shadow-2xs"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-[10px] bg-[#FFF0E5] text-[#783D28] flex items-center justify-center shrink-0">
                            {generalAccess === 'restricted' ? (
                              <Lock className="w-4 h-4" />
                            ) : (
                              <Globe className="w-4 h-4" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="text-[13px] font-semibold text-[#30251F] truncate">
                              {generalAccess === 'restricted'
                                ? 'Restricted: Only people you specify can access'
                                : 'Anyone with the link: Anyone can view and remix'}
                            </div>
                          </div>
                        </div>
                        <ChevronDown className="w-4 h-4 text-[#7A6459] shrink-0" />
                      </button>

                      {shareAccessDropdownOpen && (
                        <div className="mt-1.5 rounded-[16px] bg-[#FFFFFF] border border-[#F0DED2] shadow-lg p-1.5 space-y-1">
                          <button
                            type="button"
                            onClick={() => {
                              setGeneralAccess('restricted');
                              setShareAccessDropdownOpen(false);
                            }}
                            className="w-full px-3 py-2.5 rounded-[12px] hover:bg-[#FFF0E5] flex items-center justify-between text-left text-[13px] text-[#30251F] cursor-pointer"
                          >
                            <span>
                              Restricted: Only people you specify can access
                            </span>
                            {generalAccess === 'restricted' && (
                              <Check className="w-4 h-4 text-[#DF6842]" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setGeneralAccess('anyone');
                              setShareAccessDropdownOpen(false);
                            }}
                            className="w-full px-3 py-2.5 rounded-[12px] hover:bg-[#FFF0E5] flex items-center justify-between text-left text-[13px] text-[#30251F] cursor-pointer"
                          >
                            <span>
                              Anyone with the link: Anyone can view and remix
                            </span>
                            {generalAccess === 'anyone' && (
                              <Check className="w-4 h-4 text-[#DF6842]" />
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* People and groups with access */}
                  <div className="space-y-3">
                    <label className="block text-[13px] font-semibold text-[#7A6459]">
                      People and groups with access
                    </label>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const clean = inviteEmailInput.trim();
                        if (!clean) return;
                        setSharedPeople((prev) => [
                          ...prev,
                          { email: clean, role: 'Viewer' },
                        ]);
                        setInviteEmailInput('');
                      }}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        value={inviteEmailInput}
                        onChange={(e) => setInviteEmailInput(e.target.value)}
                        placeholder="Add people or groups"
                        className="flex-1 px-3.5 py-2.5 rounded-[14px] bg-[#FFFFFF] border border-[#F0DED2] text-[13px] text-[#30251F] placeholder:text-[#9C897E] focus:outline-none focus:border-[#F47F55]"
                      />
                      <button
                        type="submit"
                        disabled={!inviteEmailInput.trim()}
                        className="px-4 py-2.5 rounded-[14px] bg-[#F47F55] hover:bg-[#DF6842] disabled:opacity-40 text-[#30251F] text-[13px] font-semibold cursor-pointer transition-colors"
                      >
                        Add
                      </button>
                    </form>

                    <div className="space-y-2 pt-1">
                      {sharedPeople.map((person, idx) => (
                        <div
                          key={idx}
                          className="p-3 rounded-[14px] bg-[#FFFFFF] border border-[#F0DED2] flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-[8px] bg-[#FFE1D0] text-[#783D28] font-bold text-[12px] flex items-center justify-center shrink-0 uppercase">
                              {person.email.slice(0, 2)}
                            </div>
                            <span className="text-[13px] font-medium text-[#30251F] truncate">
                              {person.email}
                            </span>
                          </div>
                          <span className="text-[12px] text-[#7A6459] font-medium shrink-0">
                            {person.role}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Settings Toggles */}
                  <div className="space-y-3 pt-2 border-t border-[#F0DED2]">
                    <div className="text-[13px] font-semibold text-[#7A6459]">
                      Settings
                    </div>

                    <div className="flex items-center justify-between gap-3 p-3.5 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8]">
                      <span className="text-[14px] font-medium text-[#30251F]">
                        Default to fullscreen
                      </span>
                      <M3Switch
                        checked={defaultFullscreen}
                        onChange={setDefaultFullscreen}
                        ariaLabel="Default to fullscreen"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3 p-3.5 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8]">
                      <span className="text-[14px] font-medium text-[#30251F]">
                        Include your chat history
                      </span>
                      <M3Switch
                        checked={includeChatHistory}
                        onChange={setIncludeChatHistory}
                        ariaLabel="Include your chat history"
                      />
                    </div>
                  </div>

                  {/* Copy Link Button */}
                  <div className="pt-2">
                    <M3RippleButton
                      type="button"
                      tone="dark"
                      morph="pill"
                      onClick={() => {
                        const url =
                          typeof window !== 'undefined'
                            ? window.location.href
                            : 'https://pebblestudio.app';
                        navigator.clipboard?.writeText(url).catch(() => {});
                        setCopiedShareLink(true);
                        onShowNotice('Copied share link to clipboard');
                        setTimeout(() => setCopiedShareLink(false), 2000);
                      }}
                      className="w-full min-h-[44px] py-3 px-4 rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] font-semibold text-[14px] inline-flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-xs"
                    >
                      <Link2 className="w-4 h-4" />
                      <span>
                        {copiedShareLink ? 'Link copied!' : 'Copy link'}
                      </span>
                    </M3RippleButton>
                  </div>
                </div>
              )}

              {/* --------------------------------------------------------- */}
              {/* TAB 3: PUBLISH YOUR APP (00:46 - 00:48)                   */}
              {/* --------------------------------------------------------- */}
              {activeSettingsTab === 'publish' && (
                <div className="space-y-6">
                  <h2 className="font-heading font-bold text-[20px] text-[#30251F]">
                    Publish your app
                  </h2>

                  <div className="p-6 rounded-[24px] bg-[#FFFFFF] border border-[#F0DED2] text-center space-y-4 shadow-2xs">
                    <div className="w-12 h-12 rounded-[14px] bg-[#FFF0E5] text-[#DF6842] mx-auto flex items-center justify-center">
                      <Globe className="w-6 h-6" />
                    </div>
                    <div className="space-y-1.5">
                      <h3 className="font-heading font-bold text-[16px] text-[#30251F]">
                        {isPublished
                          ? 'App snapshot published'
                          : 'Ready to publish or export'}
                      </h3>
                      <p className="text-[13px] text-[#7A6459] leading-relaxed">
                        {isPublished
                          ? `Published snapshot active (${publishedAt}). You can update your snapshot or download the complete .zip bundle below.`
                          : 'Publish a snapshot of your current app state or download the complete project .zip archive to deploy anywhere.'}
                      </p>
                    </div>

                    <div className="flex flex-col gap-2.5 pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setIsPublished(true);
                          setPublishedAt(new Date().toLocaleTimeString());
                          onShowNotice('Published current app snapshot!');
                        }}
                        className="w-full py-3 px-4 rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] font-semibold text-[14px] inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                      >
                        <Globe className="w-4 h-4" />
                        <span>
                          {isPublished
                            ? 'Update published snapshot'
                            : 'Publish app'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={onDownloadZip}
                        disabled={filesCount === 0 || isExportingZip}
                        className="w-full py-3 px-4 rounded-[12px] bg-[#FFF8F3] hover:bg-[#FFF0E5] disabled:opacity-50 border border-[#F0DED2] text-[#30251F] font-semibold text-[14px] inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                      >
                        <Download className="w-4 h-4 text-[#783D28]" />
                        <span>
                          {isExportingZip
                            ? 'Bundling .zip...'
                            : `Download project .zip (${filesCount} files)`}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* --------------------------------------------------------- */}
              {/* TAB 4: APP VERSIONS (00:30 - 00:34)                       */}
              {/* --------------------------------------------------------- */}
              {activeSettingsTab === 'versions' && (
                <div className="space-y-5 flex flex-col h-full">
                  <h2 className="font-heading font-bold text-[20px] text-[#30251F]">
                    App versions
                  </h2>

                  <div className="relative">
                    <Search className="w-4 h-4 text-[#7A6459] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={versionSearchQuery}
                      onChange={(e) => setVersionSearchQuery(e.target.value)}
                      placeholder="Search for your prompt"
                      className="w-full pl-10 pr-4 py-2.5 rounded-[12px] bg-[#FFFFFF] border border-[#F0DED2] text-[13px] text-[#30251F] placeholder:text-[#9C897E] focus:outline-none focus:border-[#F47F55]"
                    />
                  </div>

                  <div className="space-y-2.5">
                    {filteredVersions.map((ver) => {
                      const isSel = selectedVersionId === ver.id;
                      return (
                        <div
                          key={ver.id}
                          onClick={() => setSelectedVersionId(ver.id)}
                          className={`p-4 rounded-[18px] border flex items-start justify-between gap-3 cursor-pointer transition-colors ${
                            isSel
                              ? 'bg-[#FFF0E5] border-[#F47F55] shadow-2xs'
                              : 'bg-[#FFFFFF] hover:bg-[#FFF8F3] border-[#F0DED2]'
                          }`}
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <input
                              type="radio"
                              name="app_version_radio"
                              checked={isSel}
                              onChange={() => setSelectedVersionId(ver.id)}
                              className="mt-1 w-4 h-4 accent-[#DF6842] cursor-pointer"
                            />
                            <div className="space-y-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[14px] font-semibold text-[#30251F] truncate">
                                  {ver.promptTitle}
                                </span>
                                <span className="px-2 py-0.5 rounded-[6px] bg-[#FFE1D0] text-[#783D28] text-[11px] font-semibold inline-flex items-center gap-1">
                                  <Sparkles className="w-2.5 h-2.5" />
                                  <span>Agent</span>
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#7A6459]">
                                <span>
                                  {new Date(ver.timestamp).toLocaleString([], {
                                    month: 'short',
                                    day: 'numeric',
                                    hour: 'numeric',
                                    minute: '2-digit',
                                  })}
                                </span>
                                {ver.isCurrent && (
                                  <span className="inline-flex items-center gap-1 text-[#2E6F4E] font-semibold">
                                    <span className="w-2 h-2 rounded-full bg-[#2E6F4E]" />
                                    <span>Current</span>
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDownloadZip();
                            }}
                            title="Download version as .zip"
                            className="w-9 h-9 rounded-[10px] hover:bg-[#FFE1D0] text-[#783D28] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                          >
                            <Download className="w-4 h-4" />
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <div className="pt-3">
                    <button
                      type="button"
                      onClick={() => {
                        onRestoreVersion(selectedVersionId);
                        onShowNotice('Restored selected app version');
                      }}
                      className="w-full py-3 px-4 rounded-[12px] bg-[#FFF0E5] hover:bg-[#FFE1D0] border border-[#F47F55]/50 text-[#30251F] font-semibold text-[14px] inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                    >
                      <Flag className="w-4 h-4 text-[#DF6842]" />
                      <span>Restore version</span>
                    </button>
                  </div>
                </div>
              )}

              {/* --------------------------------------------------------- */}
              {/* TAB 5: GITHUB SYNC (Real Login, Create, Push & Pull)      */}
              {/* --------------------------------------------------------- */}
              {activeSettingsTab === 'github' && (
                <div className="space-y-5">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="font-heading font-bold text-[20px] text-[#30251F]">
                      GitHub sync
                    </h2>
                    {githubUser && (
                      <button
                        type="button"
                        onClick={handleGitHubSignOut}
                        className="px-3 py-1.5 rounded-[10px] bg-[#FFFFFF] hover:bg-[#FFF0E5] border border-[#F0DED2] text-[#7A6459] hover:text-[#30251F] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Sign out</span>
                      </button>
                    )}
                  </div>

                  {githubError && (
                    <div
                      role="alert"
                      className="p-3.5 rounded-[16px] bg-[#FBEAE5] border border-[#A84436]/25 text-[#A84436] text-[12px] leading-relaxed flex items-start gap-2.5"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{githubError}</span>
                    </div>
                  )}

                  {githubStatusMessage && !githubError && (
                    <div className="p-3.5 rounded-[16px] bg-[#E6F4EC] border border-[#2E6F4E]/20 text-[#2E6F4E] text-[12px] font-medium flex items-center justify-between gap-2">
                      <span className="truncate">{githubStatusMessage}</span>
                      {syncedRepoUrl && (
                        <a
                          href={syncedRepoUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0 inline-flex items-center gap-1 font-semibold underline hover:opacity-80"
                        >
                          <span>Open</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  )}

                  {!githubUser ? (
                    <div className="p-5 sm:p-6 rounded-[24px] bg-[#FFFFFF] border border-[#F0DED2] text-center space-y-5 shadow-2xs">
                      <div className="relative w-18 h-18 mx-auto flex items-center justify-center">
                        <div
                          aria-hidden="true"
                          className="absolute inset-0 rounded-[18px] bg-gradient-to-tr from-[#F47F55] via-[#FFE1D0] to-[#DF6842] opacity-45 blur-md"
                        />
                        <div className="relative w-14 h-14 rounded-[16px] bg-[#FFF0E5] border-2 border-[#F47F55] text-[#30251F] flex items-center justify-center shadow-sm">
                          <FolderGit2 className="w-6 h-6 text-[#DF6842]" />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <h3 className="font-heading font-bold text-[18px] text-[#30251F]">
                          Sign in to GitHub
                        </h3>
                        <p className="text-[13px] text-[#7A6459]">
                          Connect your GitHub account to create repositories,
                          push code changes, and import existing repos
                        </p>
                      </div>

                      <div className="space-y-2.5">
                        <button
                          type="button"
                          onClick={handleGitHubOAuthPopup}
                          disabled={githubAuthLoading}
                          className="w-full py-3 px-4 rounded-[12px] bg-[#241B17] hover:bg-[#362923] disabled:opacity-60 text-[#FFF4EC] font-semibold text-[14px] inline-flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-xs"
                        >
                          <FolderGit2 className="w-4 h-4 text-[#F47F55]" />
                          <span>
                            {githubAuthLoading
                              ? 'Connecting to GitHub...'
                              : 'Sign in with GitHub OAuth'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setGithubShowPatInput((v) => !v)}
                          className="w-full py-2.5 px-4 rounded-[12px] bg-[#FFF8F3] hover:bg-[#FFF0E5] border border-[#F0DED2] text-[#30251F] font-semibold text-[13px] inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                        >
                          <KeyRound className="w-4 h-4 text-[#DF6842]" />
                          <span>
                            {githubShowPatInput
                              ? 'Hide Personal Access Token sign-in'
                              : 'Sign in with Personal Access Token'}
                          </span>
                        </button>
                      </div>

                      {githubShowPatInput && (
                        <div className="pt-2 border-t border-[#F0DED2] text-left space-y-2.5">
                          <label className="block text-[12px] font-semibold text-[#7A6459]">
                            GitHub Personal Access Token (requires{' '}
                            <code className="font-mono text-[#30251F]">
                              repo
                            </code>{' '}
                            scope)
                          </label>
                          <div className="flex gap-2">
                            <input
                              type="password"
                              value={githubPatInput}
                              onChange={(e) => setGithubPatInput(e.target.value)}
                              placeholder="ghp_... or github_pat_..."
                              className="flex-1 px-3.5 py-2.5 rounded-[12px] bg-[#FFF8F3] border border-[#F0DED2] text-[13px] text-[#30251F] font-mono focus:outline-none focus:border-[#F47F55]"
                            />
                            <button
                              type="button"
                              disabled={
                                githubAuthLoading || !githubPatInput.trim()
                              }
                              onClick={() =>
                                completeGitHubSignIn(githubPatInput)
                              }
                              className="px-4 py-2.5 rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] disabled:opacity-50 text-[#30251F] font-semibold text-[13px] cursor-pointer transition-colors"
                            >
                              Connect
                            </button>
                          </div>
                          <p className="text-[11px] text-[#7A6459] leading-relaxed">
                            Stored locally in your browser session for direct
                            GitHub API calls. Never hardcoded or shared.
                          </p>
                        </div>
                      )}

                      <div className="pt-2 border-t border-[#F0DED2] space-y-2.5 text-left">
                        <label className="block text-[12px] font-semibold text-[#7A6459]">
                          Or pull a public GitHub repo into Studio
                        </label>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={githubImportTarget}
                            onChange={(e) =>
                              setGithubImportTarget(e.target.value)
                            }
                            placeholder="owner/repository"
                            className="flex-1 px-3.5 py-2 rounded-[12px] bg-[#FFF8F3] border border-[#F0DED2] text-[13px] text-[#30251F] font-mono focus:outline-none focus:border-[#F47F55]"
                          />
                          <button
                            type="button"
                            disabled={
                              githubSyncLoading || !githubImportTarget.trim()
                            }
                            onClick={handlePullFromGitHubRepo}
                            className="px-3.5 py-2 rounded-[12px] bg-[#FFF0E5] hover:bg-[#FFE1D0] disabled:opacity-50 border border-[#E5CFC0] text-[#30251F] font-semibold text-[12px] cursor-pointer transition-colors"
                          >
                            Import
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {/* Signed-in GitHub Account Card */}
                      <div className="p-4 rounded-[20px] bg-[#FFFFFF] border border-[#F0DED2] flex items-center justify-between gap-3 shadow-2xs">
                        <div className="flex items-center gap-3 min-w-0">
                          <img
                            src={githubUser.avatar_url}
                            alt={githubUser.login}
                            className="w-10 h-10 rounded-[10px] border border-[#E5CFC0] shrink-0 object-cover"
                          />
                          <div className="min-w-0">
                            <div className="text-[14px] font-bold text-[#30251F] truncate">
                              {githubUser.name || githubUser.login}
                            </div>
                            <a
                              href={githubUser.html_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[12px] font-mono text-[#7A6459] hover:text-[#DF6842] inline-flex items-center gap-1"
                            >
                              <span>@{githubUser.login}</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                        </div>
                        <span className="px-2.5 py-1 rounded-[8px] bg-[#E6F4EC] text-[#2E6F4E] text-[11px] font-semibold shrink-0">
                          Connected
                        </span>
                      </div>

                      {/* Create New Repository & Push Workspace Files */}
                      <div className="p-5 rounded-[22px] bg-[#FFFFFF] border border-[#F0DED2] space-y-4 shadow-2xs">
                        <div className="space-y-1">
                          <h3 className="font-heading font-bold text-[16px] text-[#30251F]">
                            Create &amp; push new repository
                          </h3>
                          <p className="text-[12px] text-[#7A6459]">
                            Creates a repository on @{githubUser.login} and
                            commits your current {filesCount} studio file
                            {filesCount === 1 ? '' : 's'}.
                          </p>
                        </div>

                        <div className="space-y-2">
                          <label className="block text-[12px] font-semibold text-[#7A6459]">
                            Repository name
                          </label>
                          <input
                            type="text"
                            value={repoNameInput}
                            onChange={(e) => setRepoNameInput(e.target.value)}
                            placeholder="pebble-studio-app"
                            className="w-full px-3.5 py-2.5 rounded-[12px] bg-[#FFF8F3] border border-[#F0DED2] text-[13px] text-[#30251F] font-mono focus:outline-none focus:border-[#F47F55]"
                          />
                        </div>

                        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-[12px] bg-[#FFF8F3] border border-[#F0DED2]">
                          <div className="flex items-center gap-2 text-[12px] font-medium text-[#30251F]">
                            {githubPrivateRepo ? (
                              <Lock className="w-3.5 h-3.5 text-[#DF6842]" />
                            ) : (
                              <Globe className="w-3.5 h-3.5 text-[#2E6F4E]" />
                            )}
                            <span>
                              {githubPrivateRepo
                                ? 'Private repository'
                                : 'Public repository'}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setGithubPrivateRepo((v) => !v)}
                            className="px-2.5 py-1 rounded-[8px] bg-[#FFFFFF] border border-[#E5CFC0] text-[11px] font-semibold text-[#30251F] hover:bg-[#FFF0E5] cursor-pointer"
                          >
                            Switch to {githubPrivateRepo ? 'Public' : 'Private'}
                          </button>
                        </div>

                        <button
                          type="button"
                          disabled={githubSyncLoading}
                          onClick={handleCreateAndSyncGitHubRepo}
                          className="w-full py-3 px-4 rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] disabled:opacity-50 text-[#30251F] font-semibold text-[14px] cursor-pointer transition-colors shadow-xs"
                        >
                          {githubSyncLoading
                            ? 'Syncing with GitHub...'
                            : `Create & push (${filesCount} files)`}
                        </button>
                      </div>

                      {/* Push to or Pull from Existing GitHub Repository */}
                      <div className="p-5 rounded-[22px] bg-[#FFFFFF] border border-[#F0DED2] space-y-3.5 shadow-2xs">
                        <div className="space-y-1">
                          <h3 className="font-heading font-bold text-[15px] text-[#30251F]">
                            Sync existing repository
                          </h3>
                          <p className="text-[12px] text-[#7A6459]">
                            Push workspace edits to an existing repo or pull
                            files into Studio
                          </p>
                        </div>

                        {githubRepos.length > 0 && (
                          <M3Select
                            value={githubImportTarget}
                            onChange={setGithubImportTarget}
                            ariaLabel="Select existing GitHub repository"
                            placeholder="Select a GitHub repository…"
                            options={githubRepos.map((repo) => ({
                              value: repo.full_name,
                              label: `${repo.full_name} (${repo.private ? 'private' : 'public'})`,
                            }))}
                            className="w-full"
                          />
                        )}

                        <input
                          type="text"
                          value={githubImportTarget}
                          onChange={(e) =>
                            setGithubImportTarget(e.target.value)
                          }
                          placeholder={`${githubUser.login}/my-repo`}
                          className="w-full px-3.5 py-2 rounded-[12px] bg-[#FFF8F3] border border-[#F0DED2] text-[13px] text-[#30251F] font-mono focus:outline-none focus:border-[#F47F55]"
                        />

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={
                              githubSyncLoading || !githubImportTarget.trim()
                            }
                            onClick={handlePushToExistingRepo}
                            className="py-2.5 px-3 rounded-[10px] bg-[#30251F] hover:bg-[#46372F] disabled:opacity-50 text-[#FFF4EC] font-semibold text-[12px] cursor-pointer transition-colors"
                          >
                            Push files
                          </button>
                          <button
                            type="button"
                            disabled={
                              githubSyncLoading || !githubImportTarget.trim()
                            }
                            onClick={handlePullFromGitHubRepo}
                            className="py-2.5 px-3 rounded-[10px] bg-[#FFF8F3] hover:bg-[#FFF0E5] disabled:opacity-50 border border-[#F0DED2] text-[#30251F] font-semibold text-[12px] cursor-pointer transition-colors"
                          >
                            Pull into Studio
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      onCloseSettingsSheet();
                      onTriggerImportZip();
                    }}
                    className="w-full py-2.5 px-4 rounded-[12px] bg-[#FFFFFF] hover:bg-[#FFF0E5] border border-[#F0DED2] text-[#30251F] font-semibold text-[13px] inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                  >
                    <Upload className="w-4 h-4 text-[#783D28]" />
                    <span>Import existing .ZIP repository</span>
                  </button>
                </div>
              )}

              {/* --------------------------------------------------------- */}
              {/* TAB 6: INTEGRATIONS (00:37 - 00:40)                       */}
              {/* --------------------------------------------------------- */}
              {activeSettingsTab === 'integrations' && (
                <div className="space-y-5">
                  <h2 className="font-heading font-bold text-[20px] text-[#30251F]">
                    Integrations
                  </h2>

                  <div className="relative">
                    <Search className="w-4 h-4 text-[#7A6459] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={integrationSearchQuery}
                      onChange={(e) =>
                        setIntegrationSearchQuery(e.target.value)
                      }
                      placeholder="Search integrations"
                      className="w-full pl-10 pr-4 py-2.5 rounded-[12px] bg-[#FFFFFF] border border-[#F0DED2] text-[13px] text-[#30251F] placeholder:text-[#9C897E] focus:outline-none focus:border-[#F47F55]"
                    />
                  </div>

                  <div className="space-y-2.5">
                    {filteredIntegrations.map((item) => {
                      const isConnected = Boolean(enabledIntegrations[item.id]);
                      return (
                        <div
                          key={item.id}
                          className="p-4 rounded-[18px] bg-[#FFFFFF] border border-[#F0DED2] flex items-start justify-between gap-3 shadow-2xs"
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <div
                              style={{
                                backgroundColor: item.badgeBg,
                                color: item.badgeColor,
                              }}
                              className="w-10 h-10 rounded-[10px] font-mono font-bold text-[12px] flex items-center justify-center shrink-0"
                            >
                              {item.badgeText}
                            </div>
                            <div className="space-y-1 min-w-0">
                              <div className="text-[14px] font-semibold text-[#30251F]">
                                {item.name}
                              </div>
                              <p className="text-[12px] text-[#7A6459] leading-relaxed">
                                {item.description}
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setEnabledIntegrations((prev) => {
                                const next = !prev[item.id];
                                onShowNotice(
                                  next
                                    ? `Enabled ${item.name} integration`
                                    : `Disabled ${item.name} integration`
                                );
                                return { ...prev, [item.id]: next };
                              });
                            }}
                            className={`px-3 py-1.5 rounded-[10px] text-[12px] font-semibold shrink-0 cursor-pointer transition-colors ${
                              isConnected
                                ? 'bg-[#E6F4EC] text-[#2E6F4E] border border-[#2E6F4E]/30'
                                : 'bg-[#FFF0E5] hover:bg-[#FFE1D0] text-[#783D28]'
                            }`}
                          >
                            {isConnected ? 'Connected' : 'Add'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* --------------------------------------------------------- */}
              {/* TAB 7: SECRETS (00:41 - 00:43)                            */}
              {/* --------------------------------------------------------- */}
              {activeSettingsTab === 'secrets' && (
                <div className="space-y-5">
                  <h2 className="font-heading font-bold text-[20px] text-[#30251F]">
                    Secrets
                  </h2>

                  <div className="rounded-[18px] bg-[#FFFFFF] border border-[#F0DED2] overflow-hidden shadow-2xs">
                    <div className="grid grid-cols-12 px-4 py-2.5 bg-[#FFF0E5]/70 border-b border-[#F0DED2] text-[12px] font-semibold text-[#7A6459]">
                      <div className="col-span-5">Name</div>
                      <div className="col-span-7">Value</div>
                    </div>

                    <div className="divide-y divide-[#F0DED2]">
                      {secretsList.map((sec) => (
                        <div
                          key={sec.id}
                          className="p-3.5 flex flex-col gap-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="w-7 h-7 rounded-[8px] bg-[#FFE1D0] text-[#783D28] font-mono text-[11px] font-bold flex items-center justify-center shrink-0">
                                {sec.badge}
                              </span>
                              <input
                                type="text"
                                value={sec.name}
                                onChange={(e) =>
                                  setSecretsList((prev) =>
                                    prev.map((s) =>
                                      s.id === sec.id
                                        ? { ...s, name: e.target.value }
                                        : s
                                    )
                                  )
                                }
                                className="min-w-0 flex-1 px-2.5 py-1.5 rounded-[10px] bg-[#FFF8F3] border border-[#F0DED2] font-mono text-[12px] text-[#30251F]"
                              />
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  setSecretsList((prev) =>
                                    prev.map((s) =>
                                      s.id === sec.id
                                        ? { ...s, revealed: !s.revealed }
                                        : s
                                    )
                                  )
                                }
                                aria-label="Toggle secret visibility"
                                className="w-8 h-8 rounded-lg hover:bg-[#FFF0E5] text-[#7A6459] hover:text-[#30251F] flex items-center justify-center cursor-pointer"
                              >
                                {sec.revealed ? (
                                  <EyeOff className="w-4 h-4" />
                                ) : (
                                  <Eye className="w-4 h-4" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard
                                    ?.writeText(sec.value)
                                    .catch(() => {});
                                  onShowNotice(`Copied ${sec.name}`);
                                }}
                                aria-label="Copy secret"
                                className="w-8 h-8 rounded-lg hover:bg-[#FFF0E5] text-[#7A6459] hover:text-[#30251F] flex items-center justify-center cursor-pointer"
                              >
                                <Copy className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setSecretsList((prev) =>
                                    prev.filter((s) => s.id !== sec.id)
                                  )
                                }
                                aria-label="Delete secret"
                                className="w-8 h-8 rounded-lg hover:bg-[#FBEAE5] text-[#A84436] flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>

                          <input
                            type={sec.revealed ? 'text' : 'password'}
                            value={sec.value}
                            onChange={(e) =>
                              setSecretsList((prev) =>
                                prev.map((s) =>
                                  s.id === sec.id
                                    ? { ...s, value: e.target.value }
                                    : s
                                )
                              )
                            }
                            placeholder="Enter secret value..."
                            className="w-full px-3 py-2 rounded-[10px] bg-[#FFF8F3] border border-[#F0DED2] font-mono text-[12px] text-[#30251F]"
                          />
                        </div>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setSecretsList((prev) => [
                        ...prev,
                        {
                          id: `sec-${Date.now()}`,
                          badge: 'KV',
                          name: `CUSTOM_SECRET_${prev.length + 1}`,
                          value: '',
                          revealed: true,
                        },
                      ])
                    }
                    className="px-4 py-2 rounded-[10px] bg-[#FFFFFF] hover:bg-[#FFF0E5] border border-[#F0DED2] text-[#30251F] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Plus className="w-4 h-4 text-[#DF6842]" />
                    <span>Add secret</span>
                  </button>

                  <div className="p-3.5 rounded-[14px] bg-[#FFF0E5]/70 border border-[#F0DED2] flex items-center gap-2.5 text-[12px] text-[#783D28]">
                    <Info className="w-4 h-4 text-[#DF6842] shrink-0" />
                    <span>
                      How are secrets handled when sharing? Secrets stay
                      encrypted in your local vault and are never exposed in
                      shared links.
                    </span>
                  </div>

                  <M3RippleButton
                    type="button"
                    tone="dark"
                    morph="pill"
                    onClick={() =>
                      onShowNotice('Applied secret environment changes')
                    }
                    className="w-full min-h-[44px] py-3 px-4 rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] font-semibold text-[14px] cursor-pointer transition-colors shadow-xs"
                  >
                    Apply changes
                  </M3RippleButton>
                </div>
              )}
                </motion.div>
              </AnimatePresence>
            </div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 3. FULL SYSTEM INSTRUCTIONS MODAL */}
      <AnimatePresence>
        {instructionsModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-[60] flex items-center justify-center p-4"
          >
            <div
              onClick={() => setInstructionsModalOpen(false)}
              className="fixed inset-0 bg-[#30251F]/45 backdrop-blur-[3px]"
              aria-hidden="true"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={M3_SPRINGS.expressiveDefaultSpatial}
              role="dialog"
              aria-modal="true"
              aria-label="System Instructions"
              className="relative z-10 w-full max-w-lg rounded-[28px] bg-[#FFF8F3] border border-[#EBD6C8] shadow-[0_24px_64px_rgba(48,37,31,0.24)] overflow-hidden p-6 space-y-4"
            >
              <input
                ref={instructionFileInputRef}
                type="file"
                accept=".txt,.md,.json"
                onChange={handleUploadInstructionFile}
                className="hidden"
              />

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <h3 className="font-heading font-extrabold text-[18px] text-[#30251F]">
                    Instructions
                  </h3>
                  <M3RippleButton
                    type="button"
                    tone="warm"
                    onClick={() => instructionFileInputRef.current?.click()}
                    className="min-h-[38px] px-3.5 py-1.5 bg-[#FFFFFF] hover:bg-[#FCECE1] border border-[#EBD6C8] text-[#30251F] text-[12px] font-semibold inline-flex items-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#DF6842]" />
                    <span>Upload file</span>
                  </M3RippleButton>
                </div>

                <M3RippleButton
                  type="button"
                  tone="warm"
                  onClick={() => setInstructionsModalOpen(false)}
                  ariaLabel="Close instructions modal"
                  className="min-w-[44px] min-h-[44px] bg-[#FFFFFF] hover:bg-[#FCECE1] border border-[#EBD6C8] text-[#30251F] flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </M3RippleButton>
              </div>

              <p className="text-[13px] text-[#7A6459] leading-relaxed">
                Add custom instructions to guide the coding assistant: coding
                style, design system rules, preferred libraries, or architectural
                constraints.
              </p>

              <textarea
                rows={8}
                value={draftInstructions}
                onChange={(e) => setDraftInstructions(e.target.value)}
                placeholder="Write custom instructions for your app..."
                className="w-full p-4 rounded-[20px] bg-[#FFFFFF] border border-[#EBD6C8] text-[13px] text-[#30251F] leading-relaxed focus:outline-none focus:border-[#DF6842] resize-none"
              />

              <div className="flex items-center justify-between gap-2 pt-1">
                <M3RippleButton
                  type="button"
                  tone="warm"
                  onClick={() => setDraftInstructions(defaultSystemInstruction)}
                  className="min-h-[44px] px-4 py-2 bg-[#FFFFFF] hover:bg-[#FCECE1] border border-[#EBD6C8] text-[#783D28] text-[13px] font-semibold inline-flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </M3RippleButton>

                <div className="flex items-center gap-2">
                  <M3RippleButton
                    type="button"
                    tone="warm"
                    onClick={() => setInstructionsModalOpen(false)}
                    className="min-h-[44px] px-4 py-2 bg-[#FFFFFF] hover:bg-[#FCECE1] border border-[#EBD6C8] text-[#30251F] text-[13px] font-semibold"
                  >
                    Cancel
                  </M3RippleButton>
                  <M3RippleButton
                    type="button"
                    tone="dark"
                    onClick={() => {
                      onSaveSystemInstruction(draftInstructions);
                      setInstructionsModalOpen(false);
                      onShowNotice('Saved custom system instructions');
                    }}
                    className="min-h-[44px] px-5 py-2 bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[13px] font-semibold shadow-xs"
                  >
                    Save changes
                  </M3RippleButton>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 4. "GO FURTHER WITH STUDIO" USAGE MODAL */}
      <AnimatePresence>
        {goFurtherModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-[60] flex items-center justify-center p-4"
          >
            <div
              onClick={() => setGoFurtherModalOpen(false)}
              className="fixed inset-0 bg-[#30251F]/45 backdrop-blur-[3px]"
              aria-hidden="true"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={M3_SPRINGS.expressiveDefaultSpatial}
              role="dialog"
              aria-modal="true"
              aria-label="Go further with Studio"
              className="relative z-10 w-full max-w-md rounded-[28px] bg-[#FFF8F3] border border-[#EBD6C8] shadow-[0_24px_64px_rgba(48,37,31,0.24)] overflow-hidden p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-[14px] bg-[#FFE1D0] text-[#783D28] flex items-center justify-center">
                    <Sparkles className="w-4.5 h-4.5" />
                  </div>
                  <h3 className="font-heading font-extrabold text-[18px] text-[#30251F]">
                    Go further with Studio
                  </h3>
                </div>
                <M3RippleButton
                  type="button"
                  tone="warm"
                  onClick={() => setGoFurtherModalOpen(false)}
                  ariaLabel="Close usage modal"
                  className="min-w-[44px] min-h-[44px] bg-[#FFFFFF] hover:bg-[#FCECE1] border border-[#EBD6C8] text-[#30251F] flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </M3RippleButton>
              </div>

              <M3SegmentedGroup<'plan' | 'apikey'>
                size="sm"
                options={[
                  { id: 'plan', label: 'Studio AI Plan' },
                  { id: 'apikey', label: 'API Key (BYOK)' },
                ]}
                value={goFurtherTab}
                onChange={setGoFurtherTab}
                layoutGroupId="go-further-mode-tabs"
                ariaLabel="Studio billing mode"
                className="w-full justify-center"
              />

              {goFurtherTab === 'plan' ? (
                <div className="p-4 rounded-[22px] bg-[#FFFFFF] border border-[#EBD6C8] space-y-3 text-[13px] text-[#30251F]">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#783D28]">
                      PRO ·
                    </span>
                    <span className="font-semibold">
                      Included with your Studio Plan
                    </span>
                  </div>
                  <div className="space-y-2 text-[#7A6459]">
                    <div className="flex items-start gap-2">
                      <Check className="w-4 h-4 text-[#2E6F4E] shrink-0 mt-0.5" />
                      <span>
                        Higher rate limits and priority access to Gemini 3.1 Pro
                        Preview
                      </span>
                    </div>
                    <div className="flex items-start gap-2">
                      <Check className="w-4 h-4 text-[#2E6F4E] shrink-0 mt-0.5" />
                      <span>
                        Autonomous multi-file coding, live preview, and 1-click
                        checkpoint restore
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-[22px] bg-[#FFFFFF] border border-[#EBD6C8] space-y-3 text-[13px] text-[#30251F]">
                  <div className="font-semibold">
                    Bring Your Own API Key (BYOK)
                  </div>
                  <p className="text-[12px] text-[#7A6459] leading-relaxed">
                    Connect your own Gemini, OpenAI, Anthropic, or custom API keys
                    with zero-knowledge local vault encryption.
                  </p>
                  <M3RippleButton
                    type="button"
                    tone="dark"
                    onClick={() => {
                      setGoFurtherModalOpen(false);
                      onCloseSettingsSheet();
                      onOpenModelsManager();
                    }}
                    className="w-full min-h-[44px] py-2.5 px-4 bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] font-semibold text-[13px] shadow-xs"
                  >
                    Manage API Keys in Vault
                  </M3RippleButton>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
