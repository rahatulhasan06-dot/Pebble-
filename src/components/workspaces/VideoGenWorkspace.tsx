'use client';

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Video,
  Play,
  Upload,
  Download,
  RefreshCw,
  Square,
  AlertCircle,
  CheckCircle2,
  Clock,
  Sliders,
  FastForward,
  FileText,
  ShieldAlert,
  X,
  Lock,
} from 'lucide-react';
import {
  UserModelProfile,
  DecryptedSecretBundle,
  PROXY_ALLOWED_HOSTS,
  ModelModality,
} from '@/lib/types';
import {
  createSafeMediaBlobUrl,
  validateAsyncJobRecordHasZeroKeys,
  VIDEO_JOBS_STORAGE_KEY,
} from '@/lib/phase2-security';
import { SanitizedMarkdownRenderer } from '@/lib/markdown-sanitizer';
import {
  WorkspaceCompatibilityGuard,
  doesModelSupportWorkspace,
} from './WorkspaceCompatibilityGuard';
import {
  globalVideoJobStore,
  GlobalVideoJobItem,
} from '@/lib/global-video-job-store';
import {
  guardedFetch,
  sanitizeErrorMessage,
} from '@/lib/phase3-error-interceptor';
import { loadMediaBlobAssetsFromIndexedDb } from '@/lib/indexeddb-manager';
import {
  Skeleton,
  SkeletonRegion,
} from '@/components/skeletons/SkeletonPrimitives';
import { ensureAiConsent } from '@/lib/ai-consent';
import { ReportFlagButton } from '@/components/ReportContentDialog';
import { AnimatePresence, motion } from 'motion/react';
import {
  M3RippleButton,
  M3SegmentedGroup,
  M3WavyProgress,
  M3Select,
  M3WavySpinner,
} from '@/components/m3/M3ExpressivePrimitives';
import { M3_SPRINGS } from '@/lib/m3-motion';

export type VideoWorkflowMode =
  | 'text-to-video'
  | 'image-to-video'
  | 'reference-guided'
  | 'video-extension';

export interface VideoRunSettings {
  aspectRatio: '16:9' | '9:16';
  durationSeconds: number;
  resolution?: '720p' | '1080p';
  negativePrompt: string;
}

export interface VeoCapabilitySpec {
  family: 'veo-2' | 'veo-3' | 'custom-veo' | 'non-veo';
  allowedDurations: number[];
  supportsResolution: boolean;
  requires8sFor1080p: boolean;
}

/**
 * Capability map per model ID aligned with Google Veo 2 & Veo 3 specifications:
 * - veo-2*: durations 5–8s, no resolution parameter.
 * - veo-3*: durations 4, 6, or 8s; resolution 720p/1080p (1080p requires 8s duration).
 * - custom/unknown veo IDs: free-form 4–8s fallback.
 * - non-veo models: cannot run video pipeline (storyboard only).
 */
export function getVeoCapabilitiesForModel(
  provider?: string,
  modelId?: string
): VeoCapabilitySpec {
  const lower = (modelId || '').trim().toLowerCase();
  if (!lower.includes('veo')) {
    return {
      family: 'non-veo',
      allowedDurations: [4, 6, 8],
      supportsResolution: false,
      requires8sFor1080p: false,
    };
  }

  if (lower.startsWith('veo-2') || lower.includes('veo-2')) {
    return {
      family: 'veo-2',
      allowedDurations: [5, 6, 7, 8],
      supportsResolution: false,
      requires8sFor1080p: false,
    };
  }

  if (lower.startsWith('veo-3') || lower.includes('veo-3')) {
    return {
      family: 'veo-3',
      allowedDurations: [4, 6, 8],
      supportsResolution: true,
      requires8sFor1080p: true,
    };
  }

  return {
    family: 'custom-veo',
    allowedDurations: [4, 5, 6, 7, 8],
    supportsResolution: true,
    requires8sFor1080p: false,
  };
}

/**
 * Notice: AsyncVideoJobRecord stores ONLY modelProfileId, modelCustomName, operationName,
 * prompt, and settings. It NEVER stores rawApiKey or customHeadersJson (verified by Check #7).
 */
export type VideoJobStatus =
  | 'stage1_polling'
  | 'paused_locked'
  | 'paused_after_reload'
  | 'timed_out_locally'
  | 'stage2_completed'
  | 'storyboard_only'
  | 'failed'
  | 'cancelled';

export interface AsyncVideoJobRecord {
  jobId: string;
  operationName: string;
  workflow: VideoWorkflowMode;
  prompt: string;
  settings: VideoRunSettings;
  modelProfileId: string;
  modelCustomName: string;
  modelId: string;
  endpointUrl: string;
  status: VideoJobStatus;
  startedAt: number;
  elapsedSeconds: number;
  pollCount: number;
  videoObjectUrl?: string;
  storyboardMarkdown?: string;
  errorMessage?: string;
}

function mapGlobalJobToWorkspaceRecord(
  g: GlobalVideoJobItem,
  hydratedBlobUrls: Record<string, string>
): AsyncVideoJobRecord {
  let mappedStatus: VideoJobStatus = 'stage1_polling';
  const st = String(g.status);
  if (st === 'stage1_polling' || st === 'polling') mappedStatus = 'stage1_polling';
  else if (st === 'paused_locked') mappedStatus = 'paused_locked';
  else if (st === 'paused_after_reload') mappedStatus = 'paused_after_reload';
  else if (st === 'timed_out_locally' || st === 'timed_out_recoverable' || st === 'timeout_resumable')
    mappedStatus = 'timed_out_locally';
  else if (st === 'stage2_completed' || st === 'completed') mappedStatus = 'stage2_completed';
  else if (st === 'cancelled') mappedStatus = 'cancelled';
  else if (st === 'failed') mappedStatus = 'failed';
  else if (st === 'storyboard_only') mappedStatus = 'storyboard_only';

  const elapsedSeconds = Math.max(
    1,
    Math.round(
      (((g as any).completedAt || Date.now()) - (g.startedAt || Date.now())) / 1000
    )
  );

  return {
    jobId: g.jobId || g.id,
    operationName: g.operationName,
    workflow: 'text-to-video',
    prompt: g.prompt,
    settings: {
      aspectRatio:
        g.settings?.aspectRatio ||
        ((g as any).aspectRatio as '16:9' | '9:16') ||
        '16:9',
      durationSeconds:
        g.settings?.durationSeconds || (g as any).durationSeconds || 6,
      resolution:
        g.settings?.resolution ||
        ((g as any).resolution as '720p' | '1080p' | undefined),
      negativePrompt:
        g.settings?.negativePrompt || (g as any).negativePrompt || '',
    },
    modelProfileId: g.modelProfileId,
    modelCustomName: g.modelCustomName,
    modelId: g.modelId,
    endpointUrl: g.endpointUrl,
    status: mappedStatus,
    startedAt: g.startedAt,
    elapsedSeconds,
    pollCount: g.pollCount || (g as any).pollAttempts || 0,
    videoObjectUrl:
      g.videoObjectUrl ||
      (g as any).videoBlobUrl ||
      hydratedBlobUrls[g.jobId || g.id],
    errorMessage: g.errorMessage,
  };
}

export function VideoGenWorkspace({
  profiles,
  allProfiles,
  activeProfile,
  unlockedSecretsMap,
  initialPromptHandoff,
  onClearPromptHandoff,
  initialSelectedJobId,
  onClearSelectedJobId,
  onSelectActiveModel,
  onSelectModel,
  onOpenModelsManager,
  onOpenModelsManagerWithModality,
}: {
  profiles?: UserModelProfile[];
  allProfiles?: UserModelProfile[];
  activeProfile: UserModelProfile | null;
  unlockedSecretsMap: Record<string, DecryptedSecretBundle>;
  initialPromptHandoff?: string | null;
  onClearPromptHandoff?: () => void;
  initialSelectedJobId?: string | null;
  onClearSelectedJobId?: () => void;
  onSelectActiveModel?: (id: string) => void;
  onSelectModel?: (id: string) => void;
  onOpenModelsManager: (presetModality?: ModelModality) => void;
  onOpenModelsManagerWithModality?: (modality: ModelModality) => void;
}) {
  const effectiveProfiles = allProfiles || profiles || [];
  const handleSelectModel = (id: string) => {
    onSelectActiveModel?.(id);
    onSelectModel?.(id);
  };
  const handleOpenModels = (presetModality?: ModelModality) => {
    if (presetModality && onOpenModelsManagerWithModality) {
      onOpenModelsManagerWithModality(presetModality);
    } else {
      onOpenModelsManager(presetModality);
    }
  };
  const [workflow, setWorkflow] = useState<VideoWorkflowMode>('text-to-video');
  const [prompt, setPrompt] = useState(
    'A warm sunlit architectural courtyard with terracotta arches and soft morning shadows moving across stone tiles'
  );
  const [settings, setSettings] = useState<VideoRunSettings>({
    aspectRatio: '16:9',
    durationSeconds: 6,
    resolution: '720p',
    negativePrompt: 'blurry, low quality, jitter, watermark, distorted geometry',
  });

  const [referenceFrame, setReferenceFrame] = useState<{
    name: string;
    mimeType: string;
    base64Data: string;
    previewUrl: string;
  } | null>(null);

  const [globalStoreJobs, setGlobalStoreJobs] = useState<GlobalVideoJobItem[]>(
    () => globalVideoJobStore.getJobs()
  );
  const [storyboardJobs, setStoryboardJobs] = useState<AsyncVideoJobRecord[]>(
    []
  );
  const [hydratedBlobUrls, setHydratedBlobUrls] = useState<
    Record<string, string>
  >({});
  const [highlightedJobId, setHighlightedJobId] = useState<string | null>(null);
  const [isGeneratingStoryboard, setIsGeneratingStoryboard] = useState(false);

  // Assisted Studio Mode state (local preview only: never enters jobsQueue or IndexedDB)
  const [assistedStudioMode, setAssistedStudioMode] = useState(false);
  const [assistedVideoPreview, setAssistedVideoPreview] = useState<{
    prompt: string;
    aspectRatio: '16:9' | '9:16';
    durationSeconds: number;
    svgMarkup: string;
    createdAt: number;
  } | null>(null);

  // Cost confirmation gate modal state
  const [pendingCostConfirm, setPendingCostConfirm] = useState<{
    promptText: string;
    runSettings: VideoRunSettings;
  } | null>(null);

  const objectUrlsRef = useRef<string[]>([]);

  const capability = useMemo(
    () =>
      getVeoCapabilitiesForModel(
        activeProfile?.provider,
        activeProfile?.modelId
      ),
    [activeProfile?.provider, activeProfile?.modelId]
  );

  const isVeoSupported =
    capability.family !== 'non-veo' ||
    doesModelSupportWorkspace(activeProfile, 'video_gen');

  useEffect(() => {
    if (isVeoSupported) {
      setAssistedStudioMode(false);
    }
  }, [isVeoSupported, activeProfile?.id]);

  // Clamp invalid duration / resolution whenever active model capability changes
  useEffect(() => {
    setSettings((prev) => {
      let nextDuration = prev.durationSeconds;
      if (!capability.allowedDurations.includes(nextDuration)) {
        nextDuration = capability.allowedDurations[0] || 6;
      }

      let nextRes: '720p' | '1080p' | undefined = prev.resolution;
      if (!capability.supportsResolution) {
        nextRes = undefined;
      } else {
        if (!nextRes) nextRes = '720p';
        if (
          capability.requires8sFor1080p &&
          nextRes === '1080p' &&
          nextDuration !== 8
        ) {
          nextRes = '720p';
        }
      }

      if (
        nextDuration === prev.durationSeconds &&
        nextRes === prev.resolution
      ) {
        return prev;
      }
      return {
        ...prev,
        durationSeconds: nextDuration,
        resolution: nextRes,
      };
    });
  }, [capability]);

  // Consume cross-workspace prompt handoff
  useEffect(() => {
    if (initialPromptHandoff && initialPromptHandoff.trim()) {
      setPrompt(initialPromptHandoff.trim());
      onClearPromptHandoff?.();
    }
  }, [initialPromptHandoff, onClearPromptHandoff]);

  // Highlight job when user clicks floating Warm Apricot pill in page.tsx
  useEffect(() => {
    if (initialSelectedJobId) {
      setHighlightedJobId(initialSelectedJobId);
      onClearSelectedJobId?.();
    }
  }, [initialSelectedJobId, onClearSelectedJobId]);

  // Subscribe to globalVideoJobStore so polling continues across workspaces
  useEffect(() => {
    const unsub = globalVideoJobStore.subscribe((jobs) => {
      setGlobalStoreJobs([...jobs]);
    });
    // Tick UI every second while any job is polling so elapsedSeconds updates smoothly
    const uiTick = setInterval(() => {
      const current = globalVideoJobStore.getJobs();
      if (
        current.some(
          (j) =>
            j.status === 'stage1_polling' ||
            (j.status as string) === 'polling'
        )
      ) {
        setGlobalStoreJobs([...current]);
      }
    }, 1000);
    return () => {
      unsub();
      clearInterval(uiTick);
    };
  }, []);

  // Keep globalVideoJobStore vault key getter synchronized and auto-resume paused_locked jobs on unlock
  useEffect(() => {
    globalVideoJobStore.setVaultKeyGetter((modelProfileId: string) => {
      const bundle = unlockedSecretsMap[modelProfileId];
      if (!bundle?.rawApiKey) return null;
      return {
        rawApiKey: bundle.rawApiKey,
        customHeadersJson: bundle.customHeadersJson,
      };
    });
    globalVideoJobStore.resumePausedLockedJobs();
  }, [unlockedSecretsMap]);

  // Hydrate persisted video MP4 Blobs from IndexedDB assets store on workspace open
  useEffect(() => {
    let mounted = true;
    loadMediaBlobAssetsFromIndexedDb('video_gen')
      .then((records) => {
        if (!mounted || records.length === 0) return;
        const map: Record<string, string> = {};
        for (const rec of records) {
          const effectiveBlob = rec.blob || rec.blobData;
          if (effectiveBlob instanceof Blob) {
            const url = URL.createObjectURL(effectiveBlob);
            objectUrlsRef.current.push(url);
            const rawJobId = rec.id.replace(/^asset_/, '');
            map[rawJobId] = url;
          }
        }
        setHydratedBlobUrls((prev) => ({ ...prev, ...map }));
      })
      .catch(() => {
        // Non-fatal IndexedDB hydration error
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Cleanup temporary Blob URLs on unmount (Note: globalVideoJobStore timers keep running!)
  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  const jobsQueue: AsyncVideoJobRecord[] = useMemo(() => {
    const mappedGlobal = globalStoreJobs.map((g) =>
      mapGlobalJobToWorkspaceRecord(g, hydratedBlobUrls)
    );
    return [...mappedGlobal, ...storyboardJobs].sort(
      (a, b) => b.startedAt - a.startedAt
    );
  }, [globalStoreJobs, storyboardJobs, hydratedBlobUrls]);

  const handleUploadReferenceFrame = (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const resultStr = String(reader.result || '');
      const base64 = resultStr.replace(/^data:[^;]+;base64,/, '');
      const safe = createSafeMediaBlobUrl(base64, file.type || 'image/png');
      if (!safe.ok || !safe.url) return;
      objectUrlsRef.current.push(safe.url);
      setReferenceFrame({
        name: file.name,
        mimeType: safe.normalizedMime || 'image/png',
        base64Data: base64,
        previewUrl: safe.url,
      });
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  /**
   * Generates a local Assisted Studio preview card (never enters jobsQueue, globalVideoJobStore, or IndexedDB).
   */
  const handleGenerateAssistedVideoPreview = () => {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) return;
    const safeTitle = cleanPrompt.replace(/[<>&"']/g, '').slice(0, 68);
    const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450" width="100%" height="100%">
      <rect width="800" height="450" rx="22" fill="#2A201B" />
      <rect x="44" y="44" width="712" height="362" rx="16" fill="#382B24" stroke="#F47F55" stroke-opacity="0.45" stroke-width="2" />
      <text x="76" y="102" font-family="JetBrains Mono, monospace" font-size="12" fill="#F47F55" letter-spacing="1.4">ASSISTED STUDIO STORYBOARD PREVIEW · ${settings.aspectRatio} · ${settings.durationSeconds}S @ 24FPS</text>
      <text x="76" y="156" font-family="Instrument Serif, Georgia, serif" font-size="26" fill="#FFF8F3">${safeTitle}</text>
      <rect x="76" y="192" width="648" height="120" rx="12" fill="#2A201B" stroke="#5C473C" />
      <text x="98" y="232" font-family="Plus Jakarta Sans, sans-serif" font-size="13" fill="#E8D7CD">Keyframe 1 (0.0s): Establishing camera push-in · Keyframe 2 (${(settings.durationSeconds / 2).toFixed(1)}s): Primary subject motion arc</text>
      <text x="98" y="266" font-family="Plus Jakarta Sans, sans-serif" font-size="13" fill="#E8D7CD">Keyframe 3 (${settings.durationSeconds}.0s): Settling dolly frame · Negative filter: ${settings.negativePrompt.replace(/[<>&"']/g, '').slice(0, 46)}</text>
      <text x="76" y="362" font-family="JetBrains Mono, monospace" font-size="12" fill="#F4A27E">Preview: not generated by the model (No Veo operation submitted)</text>
    </svg>`;
    setAssistedVideoPreview({
      prompt: cleanPrompt,
      aspectRatio: settings.aspectRatio,
      durationSeconds: settings.durationSeconds,
      svgMarkup,
      createdAt: Date.now(),
    });
  };

  /**
   * Launches a real Veo video generation job after the user confirms the paid-request cost gate,
   * registering the job in globalVideoJobStore so polling persists across workspaces.
   */
  const executeConfirmedVeoJob = async (
    targetPrompt: string,
    targetSettings: VideoRunSettings
  ) => {
    setPendingCostConfirm(null);
    if (!activeProfile || !isVeoSupported) return;

    const secret = unlockedSecretsMap[activeProfile.id];
    const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    if (!secret?.rawApiKey) {
      globalVideoJobStore.registerAndPollJob({
        jobId,
        operationName: 'operations/locked-vault',
        prompt: targetPrompt,
        modelProfileId: activeProfile.id,
        modelCustomName: activeProfile.customName,
        modelId: activeProfile.modelId,
        endpointUrl: activeProfile.endpointUrl,
        aspectRatio: targetSettings.aspectRatio,
        durationSeconds: targetSettings.durationSeconds,
        resolution: targetSettings.resolution,
      });
      return;
    }

    try {
      await ensureAiConsent(activeProfile.provider, activeProfile.endpointUrl);
    } catch {
      return;
    }

    try {
      const cleanKey = secret.rawApiKey.trim();
      let extraHeaders: Record<string, string> = {};
      if (secret.customHeadersJson) {
        try {
          extraHeaders = JSON.parse(secret.customHeadersJson);
        } catch {
          // ignore
        }
      }

      const base = activeProfile.endpointUrl.replace(/\/+$/, '');
      const opSubmitUrl = base.includes(':predictLongRunning')
        ? base
        : `${base}/${encodeURIComponent(
            activeProfile.modelId
          )}:predictLongRunning`;

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-goog-api-key': cleanKey,
        ...extraHeaders,
      };

      const veoParameters: Record<string, unknown> = {
        aspectRatio: targetSettings.aspectRatio,
        durationSeconds: targetSettings.durationSeconds,
      };

      if (targetSettings.negativePrompt.trim()) {
        veoParameters.negativePrompt = targetSettings.negativePrompt.trim();
      }

      if (capability.supportsResolution && targetSettings.resolution) {
        veoParameters.resolution =
          capability.requires8sFor1080p && targetSettings.durationSeconds !== 8
            ? '720p'
            : targetSettings.resolution;
      }

      const submitPayload = {
        instances: [
          {
            prompt: targetPrompt,
            ...(referenceFrame
              ? {
                  image: {
                    bytesBase64Encoded: referenceFrame.base64Data,
                    mimeType: referenceFrame.mimeType,
                  },
                }
              : {}),
          },
        ],
        parameters: veoParameters,
      };

      const proxyRes = await guardedFetch('video_gen_submit', () =>
        fetch('/api/byok-proxy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetUrl: opSubmitUrl,
            method: 'POST',
            headers,
            payload: submitPayload,
          }),
        })
      );
      const proxyEnv = await proxyRes.json();
      const submitStatus = proxyEnv.status || proxyRes.status;
      const submitData = proxyEnv.data;

      if (submitStatus >= 400 || submitData?.error) {
        throw new Error(
          submitData?.error?.message ||
            `Veo operation submit failed with HTTP ${submitStatus}`
        );
      }

      const opName: string | undefined = submitData?.name;
      if (!opName) {
        throw new Error(
          `Veo endpoint did not return an operation name. Raw keys: [${Object.keys(
            submitData || {}
          ).join(', ')}]`
        );
      }

      // Register in globalVideoJobStore so polling continues across workspace switches!
      globalVideoJobStore.registerAndPollJob({
        jobId,
        operationName: opName,
        prompt: targetPrompt,
        modelProfileId: activeProfile.id,
        modelCustomName: activeProfile.customName,
        modelId: activeProfile.modelId,
        endpointUrl: activeProfile.endpointUrl,
        aspectRatio: targetSettings.aspectRatio,
        durationSeconds: targetSettings.durationSeconds,
        resolution: targetSettings.resolution,
      });
    } catch (err) {
      const rawMsg =
        err instanceof Error
          ? err.message
          : 'Failed to submit Veo video generation job.';
      const safeErr = sanitizeErrorMessage(rawMsg, [secret.rawApiKey]);
      const failedCard: AsyncVideoJobRecord = {
        jobId,
        operationName: 'operations/submit-error',
        workflow,
        prompt: targetPrompt,
        settings: { ...targetSettings },
        modelProfileId: activeProfile.id,
        modelCustomName: activeProfile.customName,
        modelId: activeProfile.modelId,
        endpointUrl: activeProfile.endpointUrl,
        status: 'failed',
        startedAt: Date.now(),
        elapsedSeconds: 1,
        pollCount: 0,
        errorMessage: safeErr.sanitizedMessage,
      };
      if (
        validateAsyncJobRecordHasZeroKeys(
          failedCard as unknown as Record<string, unknown>
        )
      ) {
        setStoryboardJobs((prev) => [failedCard, ...prev]);
      }
    }
  };

  /**
   * Resumes polling via globalVideoJobStore for a job that timed out locally, was paused by a lock, or reloaded.
   */
  const handleResumePollingJob = async (job: AsyncVideoJobRecord) => {
    const profile =
      effectiveProfiles.find((p) => p.id === job.modelProfileId) || activeProfile;
    const secret = profile ? unlockedSecretsMap[profile.id] : undefined;

    if (!profile || !secret?.rawApiKey) {
      onOpenModelsManager('video');
      return;
    }

    try {
      await ensureAiConsent(profile.provider, profile.endpointUrl);
    } catch {
      return;
    }

    globalVideoJobStore.resumeJob(job.jobId);
  };

  /**
   * Cancel stops local polling via globalVideoJobStore.
   */
  const handleCancelLocalPolling = (jobId: string) => {
    globalVideoJobStore.cancelJobLocalPolling(jobId);
  };

  /**
   * Separate text-only Storyboard generator for any model (badged "Storyboard: no video", never "Completed").
   */
  const handleGenerateStoryboardTextOnly = async () => {
    if (!prompt.trim()) return;
    if (!activeProfile) {
      onOpenModelsManager();
      return;
    }
    const secret = unlockedSecretsMap[activeProfile.id];
    if (!secret?.rawApiKey) {
      onOpenModelsManager();
      return;
    }

    try {
      await ensureAiConsent(activeProfile.provider, activeProfile.endpointUrl);
    } catch {
      return;
    }

    setIsGeneratingStoryboard(true);
    const jobId = `sb_${Date.now()}`;
    const cleanKey = secret.rawApiKey.trim();
    let extraHeaders: Record<string, string> = {};
    if (secret.customHeadersJson) {
      try {
        extraHeaders = JSON.parse(secret.customHeadersJson);
      } catch {
        // ignore
      }
    }

    try {
      const base = activeProfile.endpointUrl.replace(/\/+$/, '');
      const chatUrl =
        activeProfile.provider === 'gemini'
          ? base.includes(':generateContent')
            ? base
            : `${base}/${encodeURIComponent(activeProfile.modelId)}:generateContent`
          : activeProfile.endpointUrl.trim();

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...extraHeaders,
      };
      const directorPrompt = `Generate a frame-by-frame Director Storyboard & Camera Trajectory (Text Only: No Video) for:
Prompt: "${prompt.trim()}"
Aspect Ratio: ${settings.aspectRatio} | Duration: ${settings.durationSeconds}s
Negative Prompt: ${settings.negativePrompt}`;

      let bodyPayload: Record<string, unknown> = {};
      if (activeProfile.provider === 'gemini') {
        headers['x-goog-api-key'] = cleanKey;
        bodyPayload = {
          contents: [{ role: 'user', parts: [{ text: directorPrompt }] }],
        };
      } else if (activeProfile.provider === 'anthropic') {
        headers['x-api-key'] = cleanKey;
        headers['anthropic-version'] = '2023-06-01';
        headers['anthropic-dangerous-direct-browser-access'] = 'true';
        bodyPayload = {
          model: activeProfile.modelId,
          max_tokens: 1200,
          messages: [{ role: 'user', content: directorPrompt }],
        };
      } else {
        headers['Authorization'] = `Bearer ${cleanKey}`;
        bodyPayload = {
          model: activeProfile.modelId,
          messages: [{ role: 'user', content: directorPrompt }],
        };
      }

      let res: Response;
      const isGeminiStoryboard =
        activeProfile.provider === 'gemini' ||
        chatUrl.toLowerCase().includes('generativelanguage.googleapis.com');

      if (isGeminiStoryboard) {
        res = await guardedFetch('video_storyboard_submit', () =>
          fetch('/api/byok-proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              targetUrl: chatUrl,
              method: 'POST',
              headers,
              payload: bodyPayload,
            }),
          })
        );
      } else {
        try {
          res = await guardedFetch('video_storyboard_submit', () =>
            fetch(chatUrl, {
              method: 'POST',
              headers,
              body: JSON.stringify(bodyPayload),
            })
          );
        } catch (err) {
          const host = new URL(chatUrl).hostname.toLowerCase();
          if (!PROXY_ALLOWED_HOSTS.has(host)) throw err;
          res = await guardedFetch('video_storyboard_submit', () =>
            fetch('/api/byok-proxy', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                targetUrl: chatUrl,
                method: 'POST',
                headers,
                payload: bodyPayload,
              }),
            })
          );
        }
      }

      const rawJson = await res.json();
      const data = rawJson.data !== undefined ? rawJson.data : rawJson;
      const textOut =
        data?.candidates?.[0]?.content?.parts?.[0]?.text ||
        data?.content?.[0]?.text ||
        data?.choices?.[0]?.message?.content ||
        JSON.stringify(data, null, 2);

      const storyboardCard: AsyncVideoJobRecord = {
        jobId,
        operationName: 'storyboard/text-only',
        workflow,
        prompt: prompt.trim(),
        settings: { ...settings },
        modelProfileId: activeProfile.id,
        modelCustomName: activeProfile.customName,
        modelId: activeProfile.modelId,
        endpointUrl: activeProfile.endpointUrl,
        status: 'storyboard_only',
        startedAt: Date.now(),
        elapsedSeconds: 1,
        pollCount: 0,
        storyboardMarkdown: textOut,
      };

      setStoryboardJobs((prev) => [storyboardCard, ...prev]);
    } catch (err) {
      const rawErr =
        err instanceof Error ? err.message : 'Storyboard generation failed.';
      const failedCard: AsyncVideoJobRecord = {
        jobId,
        operationName: 'storyboard/failed',
        workflow,
        prompt: prompt.trim(),
        settings: { ...settings },
        modelProfileId: activeProfile.id,
        modelCustomName: activeProfile.customName,
        modelId: activeProfile.modelId,
        endpointUrl: activeProfile.endpointUrl,
        status: 'failed',
        startedAt: Date.now(),
        elapsedSeconds: 1,
        pollCount: 0,
        errorMessage:
          sanitizeErrorMessage(rawErr, [cleanKey]).sanitizedMessage,
      };
      setStoryboardJobs((prev) => [failedCard, ...prev]);
    } finally {
      setIsGeneratingStoryboard(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-[#FFF8F3] overflow-y-auto p-4 sm:p-6">
      {/* Paid Request Confirmation Modal (Cost Gate) */}
      <AnimatePresence>
        {pendingCostConfirm && activeProfile && (
          <motion.div
            key="veo-paid-confirm-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={M3_SPRINGS.expressiveFastEffects}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#30251F]/40 p-4 backdrop-blur-[2px]"
            role="dialog"
            aria-modal="true"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={M3_SPRINGS.expressiveDefaultSpatial}
              className="pebble-modal-surface w-full max-w-md rounded-[28px] border border-[#E6CFC2] bg-[#FFFFFF] p-6 shadow-[0_20px_56px_rgba(48,37,31,0.18)]"
            >
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-[14px] bg-[#FFE1D0] text-[#783D28]">
                    <ShieldAlert className="h-5 w-5" />
                  </div>
                  <h3 className="font-heading text-[17px] font-bold text-[#30251F]">
                    Confirm Paid Video Generation Request
                  </h3>
                </div>
                <M3RippleButton
                  type="button"
                  morph="pill"
                  onClick={() => setPendingCostConfirm(null)}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full p-1.5 text-[#7A6459] hover:bg-[#FCECE1]"
                >
                  <X className="h-4 w-4" />
                </M3RippleButton>
              </div>

              <p className="text-[14px] leading-relaxed text-[#30251F]">
                This sends a paid request using your key (
                <strong className="font-mono">{activeProfile.modelId}</strong>,{' '}
                <strong className="font-mono">
                  {pendingCostConfirm.runSettings.durationSeconds}s
                </strong>
                {capability.supportsResolution &&
                pendingCostConfirm.runSettings.resolution
                  ? `, ${pendingCostConfirm.runSettings.resolution}`
                  : ', standard resolution'}
                ).
              </p>
              <p className="mt-2 text-[12px] text-[#7A6459]">
                Once submitted to Google&apos;s Veo API, the remote operation runs
                asynchronously and cannot be refunded by stopping local browser
                polling.
              </p>

              <div className="mt-5 flex items-center justify-end gap-2.5">
                <M3RippleButton
                  type="button"
                  onClick={() => setPendingCostConfirm(null)}
                  className="min-h-[44px] rounded-full border border-[#E6CFC2] bg-[#FFF8F3] px-4 py-2 text-[13px] font-semibold text-[#30251F] hover:bg-[#FCECE1]"
                >
                  Cancel
                </M3RippleButton>
                <M3RippleButton
                  type="button"
                  onClick={() =>
                    executeConfirmedVeoJob(
                      pendingCostConfirm.promptText,
                      pendingCostConfirm.runSettings
                    )
                  }
                  className="min-h-[44px] rounded-full bg-[#F47F55] px-5 py-2 text-[13px] font-semibold text-[#30251F] hover:bg-[#DF6842]"
                >
                  Confirm &amp; Send Paid Request
                </M3RippleButton>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="max-w-7xl mx-auto w-full space-y-5">
        {/* Compatibility Guard rendered directly above the composer */}
        <WorkspaceCompatibilityGuard
          workspaceId="video_gen"
          activeProfile={activeProfile}
          allProfiles={effectiveProfiles}
          onSelectModel={(id) => {
            handleSelectModel(id);
            setAssistedStudioMode(false);
          }}
          onOpenConnectKey={(presetModality) =>
            handleOpenModels(presetModality)
          }
          onEnableAssistedStudioMode={() => setAssistedStudioMode(true)}
          isAssistedStudioActive={assistedStudioMode}
        />

        {/* Assisted Studio Preview Output Card (Separate from real gallery, never saved to IndexedDB, no download button) */}
        <AnimatePresence>
          {assistedVideoPreview && (
            <motion.div
              key="assisted-video-preview"
              initial={{ opacity: 0, y: 10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.98 }}
              transition={M3_SPRINGS.expressiveDefaultSpatial}
              className="p-5 rounded-[28px] bg-[#FFF2E9] border-2 border-dashed border-[#DF6842]/55 space-y-3"
            >
              <div className="flex items-center justify-between flex-wrap gap-2">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-[#A84436]">
                  Preview: not generated by the model
                </span>
                <M3RippleButton
                  type="button"
                  morph="pill"
                  onClick={() => setAssistedVideoPreview(null)}
                  className="min-h-[36px] px-3 py-1 rounded-full border border-[#E6CFC2] bg-[#FFFFFF] text-[12px] font-semibold text-[#30251F] hover:bg-[#FCECE1]"
                >
                  Dismiss Preview
                </M3RippleButton>
              </div>
              <div
                className="w-full max-w-[640px] mx-auto rounded-[20px] overflow-hidden border border-[#F0DED2] bg-[#2A201B]"
                dangerouslySetInnerHTML={{
                  __html: assistedVideoPreview.svgMarkup,
                }}
              />
              <p className="text-[12px] text-[#7A6459]">
                This Assisted Studio video storyboard preview is rendered locally. It has no download action and is excluded from the real asset gallery and IndexedDB storage.
              </p>
            </motion.div>
          )}
        </AnimatePresence>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* LEFT COLUMN (5 cols): Run Settings Panel & Capabilities */}
        <div className="lg:col-span-5 space-y-5">
          {/* Workflow Selector */}
          <div className="p-5 rounded-[28px] bg-[#FFFFFF] border border-[#E6CFC2] shadow-[0_8px_28px_rgba(48,37,31,0.05)] space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-[12px] bg-[#FFE1D0] text-[#783D28] flex items-center justify-center">
                  <Video className="w-4 h-4" />
                </span>
                <h2 className="font-heading font-extrabold text-[17px] tracking-[-0.02em] text-[#30251F]">
                  Video Generation Studio
                </h2>
              </div>
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#783D28]">
                {capability.family === 'non-veo'
                  ? 'Select a Veo Model'
                  : `${capability.family.toUpperCase()} Pipeline`}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {[
                { id: 'text-to-video', label: 'Text → Video' },
                { id: 'image-to-video', label: 'Image → Video' },
                { id: 'reference-guided', label: 'Reference-Guided' },
                { id: 'video-extension', label: 'Video Extension' },
              ].map((wf) => (
                <M3RippleButton
                  key={wf.id}
                  type="button"
                  morph="none"
                  onClick={() => setWorkflow(wf.id as VideoWorkflowMode)}
                  className={`min-h-[44px] px-3.5 py-2 rounded-[16px] text-[12px] font-semibold text-left border transition-colors cursor-pointer ${
                    workflow === wf.id
                      ? 'bg-[#FFE1D0] border-[#F47F55] text-[#30251F]'
                      : 'bg-[#FFF8F3] border-[#E6CFC2] text-[#7A6459] hover:bg-[#FCECE1]'
                  }`}
                >
                  {wf.label}
                </M3RippleButton>
              ))}
            </div>

            {/* Scene Prompt */}
            <div>
              <label className="block text-[12px] font-semibold text-[#30251F] mb-1.5">
                Scene &amp; Camera Motion Prompt
              </label>
              <textarea
                rows={4}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Describe camera trajectory, subject motion, lighting, and atmosphere..."
                className="w-full p-3 rounded-[14px] bg-[#FFF8F3] border border-[#F0DED2] text-[14px] text-[#30251F] focus:outline-none focus:border-[#F47F55]"
              />
            </div>

            {/* Optional Starting / Reference Frame */}
            {(workflow === 'image-to-video' ||
              workflow === 'reference-guided') && (
              <div>
                <label className="block text-[12px] font-semibold text-[#30251F] mb-1.5">
                  Reference Image Frame (image.bytesBase64Encoded)
                </label>
                <label className="flex items-center justify-between p-3 rounded-[12px] border border-dashed border-[#F0DED2] bg-[#FFF8F3] cursor-pointer hover:border-[#F47F55]">
                  <span className="text-[12px] text-[#7A6459] truncate">
                    {referenceFrame
                      ? `Loaded: ${referenceFrame.name}`
                      : 'Upload PNG/JPEG/WEBP starting frame'}
                  </span>
                  <Upload className="w-4 h-4 text-[#DF6842] shrink-0" />
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleUploadReferenceFrame}
                    className="hidden"
                  />
                </label>
              </div>
            )}
          </div>

          {/* Dedicated Run Settings Panel driven by Veo Capability Map */}
          <div className="p-5 rounded-[28px] bg-[#FFFFFF] border border-[#E6CFC2] shadow-[0_8px_28px_rgba(48,37,31,0.05)] space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-[#DF6842]" />
                <h3 className="font-heading font-bold text-[15px] text-[#30251F]">
                  Veo Run Settings
                </h3>
              </div>
              <span className="text-[11px] font-mono text-[#7A6459]">
                Frame Rate: 24 fps (Read-Only)
              </span>
            </div>

            {/* Model Quick Selector */}
            <div>
              <label className="block text-[12px] font-medium text-[#7A6459] mb-1">
                Active Connected Model
              </label>
              {effectiveProfiles.length > 0 ? (
                <M3Select
                  value={activeProfile?.id || ''}
                  ariaLabel="Active connected video model"
                  options={effectiveProfiles.map((p) => ({
                    value: p.id,
                    label: p.customName,
                    description: p.modelId,
                  }))}
                  onChange={handleSelectModel}
                />
              ) : (
                <M3RippleButton
                  type="button"
                  tone="warm"
                  morph="pill"
                  onClick={() => handleOpenModels('video')}
                  className="w-full min-h-[44px] py-2 rounded-full bg-[#FFF0E5] hover:bg-[#FFE1D0] text-[#783D28] text-[13px] font-semibold"
                >
                  + Connect a Veo Model Key
                </M3RippleButton>
              )}
            </div>

            {/* Aspect Ratio & Capability-Driven Duration */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] font-medium text-[#7A6459] mb-1.5">
                  Aspect Ratio
                </label>
                <M3SegmentedGroup<'16:9' | '9:16'>
                  layoutGroupId="video-aspect-ratio"
                  ariaLabel="Video aspect ratio"
                  size="sm"
                  value={settings.aspectRatio}
                  onChange={(ar) =>
                    setSettings((s) => ({ ...s, aspectRatio: ar }))
                  }
                  options={[
                    { id: '16:9', label: '16:9' },
                    { id: '9:16', label: '9:16' },
                  ]}
                  className="w-full"
                />
              </div>

              <div>
                <label className="block text-[12px] font-medium text-[#7A6459] mb-1.5">
                  Duration ({capability.family === 'veo-2' ? '5–8s' : '4, 6, 8s'})
                </label>
                <M3SegmentedGroup
                  layoutGroupId="video-duration-sec"
                  ariaLabel="Video duration in seconds"
                  size="sm"
                  value={String(settings.durationSeconds)}
                  onChange={(val) => {
                    const sec = Number(val);
                    setSettings((s) => ({
                      ...s,
                      durationSeconds: sec,
                      resolution:
                        capability.requires8sFor1080p &&
                        sec !== 8 &&
                        s.resolution === '1080p'
                          ? '720p'
                          : s.resolution,
                    }));
                  }}
                  options={capability.allowedDurations.map((sec) => ({
                    id: String(sec),
                    label: `${sec}s`,
                  }))}
                  className="w-full"
                />
              </div>
            </div>

            {/* Resolution Control (Veo 3 only; 1080p disabled unless duration is 8s) */}
            {capability.supportsResolution ? (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[12px] font-medium text-[#7A6459]">
                    Resolution (Veo 3)
                  </label>
                  {capability.requires8sFor1080p &&
                    settings.durationSeconds !== 8 && (
                      <span className="text-[11px] text-[#7A6459]">
                        1080p requires 8s duration
                      </span>
                    )}
                </div>
                <div className="flex gap-2">
                  {(['720p', '1080p'] as const).map((resOpt) => {
                    const isDisabled =
                      resOpt === '1080p' &&
                      capability.requires8sFor1080p &&
                      settings.durationSeconds !== 8;
                    return (
                      <button
                        key={resOpt}
                        type="button"
                        disabled={isDisabled}
                        onClick={() =>
                          setSettings((s) => ({ ...s, resolution: resOpt }))
                        }
                        className={`flex-1 py-1.5 rounded-[10px] text-[12px] font-mono font-semibold border ${
                          settings.resolution === resOpt
                            ? 'bg-[#FFE1D0] border-[#F47F55] text-[#783D28]'
                            : 'bg-[#FFF8F3] border-[#F0DED2] text-[#7A6459]'
                        } disabled:opacity-40 disabled:cursor-not-allowed`}
                      >
                        {resOpt}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="rounded-[12px] bg-[#FFF8F3] border border-[#F0DED2] px-3 py-2 text-[12px] text-[#7A6459]">
                Resolution control is omitted for{' '}
                <span className="font-mono font-semibold text-[#30251F]">
                  {activeProfile?.modelId || 'this model'}
                </span>{' '}
                (supported on <span className="font-mono">veo-3*</span> models).
              </div>
            )}

            {/* Negative Prompt (sent as parameters.negativePrompt) */}
            <div>
              <label className="block text-[12px] font-medium text-[#7A6459] mb-1">
                Negative Prompt (parameters.negativePrompt)
              </label>
              <input
                type="text"
                value={settings.negativePrompt}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    negativePrompt: e.target.value,
                  }))
                }
                placeholder="Elements to exclude from video..."
                className="w-full px-3 py-2 rounded-[12px] bg-[#FFF8F3] border border-[#F0DED2] text-[13px] text-[#30251F]"
              />
            </div>

            {/* Non-Veo Model Warning + Separate Storyboard / Assisted Studio Action */}
            {!isVeoSupported ? (
              <div className="space-y-2.5 pt-1">
                <div className="rounded-[14px] border border-[#A84436]/30 bg-[#FBEAE5] p-3 text-[13px] text-[#A84436]">
                  <strong>Select a Veo model to generate video.</strong> The
                  active model (
                  <span className="font-mono">
                    {activeProfile?.modelId || 'none'}
                  </span>
                  ) is not a Veo video generator.
                </div>

                {assistedStudioMode && (
                  <M3RippleButton
                    type="button"
                    disabled={!prompt.trim()}
                    onClick={handleGenerateAssistedVideoPreview}
                    className="w-full min-h-[46px] rounded-full bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] font-semibold text-[13px] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <Play className="w-4 h-4" />
                    <span>Generate Assisted Studio Preview</span>
                  </M3RippleButton>
                )}

                <M3RippleButton
                  type="button"
                  disabled={isGeneratingStoryboard || !prompt.trim()}
                  onClick={handleGenerateStoryboardTextOnly}
                  className="w-full min-h-[46px] rounded-full border border-[#E6CFC2] bg-[#FCECE1] hover:bg-[#FFE1D0] text-[#783D28] font-semibold text-[13px] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <FileText className="w-4 h-4" />
                  <span>
                    {isGeneratingStoryboard
                      ? 'Generating Storyboard...'
                      : 'Generate Storyboard (text only)'}
                  </span>
                </M3RippleButton>
                {isGeneratingStoryboard && (
                  <M3WavyProgress label="Generating storyboard" />
                )}
              </div>
            ) : (
              <div className="space-y-2.5 pt-1">
                <M3RippleButton
                  type="button"
                  disabled={!prompt.trim()}
                  onClick={() =>
                    setPendingCostConfirm({
                      promptText: prompt.trim(),
                      runSettings: { ...settings },
                    })
                  }
                  className="w-full min-h-[48px] rounded-full bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] font-semibold text-[14px] flex items-center justify-center gap-2 shadow-sm cursor-pointer disabled:opacity-50"
                >
                  <Play className="w-4 h-4" />
                  <span>Run Veo Video Generation</span>
                </M3RippleButton>

                <M3RippleButton
                  type="button"
                  disabled={isGeneratingStoryboard || !prompt.trim()}
                  onClick={handleGenerateStoryboardTextOnly}
                  className="w-full min-h-[44px] rounded-full border border-[#E6CFC2] bg-[#FFF8F3] hover:bg-[#FCECE1] text-[#7A6459] font-medium text-[12px] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Generate Storyboard (text only)</span>
                </M3RippleButton>
                {isGeneratingStoryboard && (
                  <M3WavyProgress label="Generating storyboard" />
                )}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN (7 cols): Asynchronous Job Queue & Media Player */}
        <div className="lg:col-span-7 space-y-4">
          <div className="p-5 rounded-[28px] bg-[#FFFFFF] border border-[#E6CFC2] flex items-center justify-between shadow-[0_8px_28px_rgba(48,37,31,0.04)]">
            <div>
              <h3 className="font-heading font-bold text-[16px] text-[#30251F]">
                Asynchronous Operations Queue &amp; Output Studio
              </h3>
              <p className="text-[12px] text-[#7A6459]">
                Backoff polling (5s → 10s → 15s cap, up to 15m) · Persisted in
                localStorage with zero API keys
              </p>
            </div>
            <span className="font-mono text-[12px] font-semibold text-[#783D28] tabular-nums">
              {jobsQueue.length} {jobsQueue.length === 1 ? 'Job' : 'Jobs'}
            </span>
          </div>

          {jobsQueue.length === 0 ? (
            <div className="p-10 rounded-[28px] bg-[#FFFFFF] border border-[#E6CFC2] text-center space-y-2.5 shadow-[0_8px_28px_rgba(48,37,31,0.04)]">
              <div className="w-12 h-12 rounded-[18px] bg-[#FFE1D0] text-[#783D28] flex items-center justify-center mx-auto">
                <Video className="w-6 h-6" />
              </div>
              <div className="font-heading font-bold text-[16px] text-[#30251F]">
                No Video Operations or Storyboards Yet
              </div>
              <p className="text-[13px] text-[#7A6459] max-w-md mx-auto">
                Connect a Gemini Veo model (`veo-2.0-generate-001` or
                `veo-3.0-generate-001`) to run asynchronous video generation, or
                generate a text-only storyboard with any connected LLM.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {jobsQueue.map((job) => {
                const isUnlockedForJob = Boolean(
                  unlockedSecretsMap[job.modelProfileId]?.rawApiKey
                );

                return (
                  <div
                    key={job.jobId}
                    className={`p-5 rounded-[28px] bg-[#FFFFFF] border shadow-[0_8px_28px_rgba(48,37,31,0.06)] space-y-3 transition-all ${
                      highlightedJobId === job.jobId
                        ? 'border-[#F47F55] ring-2 ring-[#F47F55]/30'
                        : 'border-[#F0DED2]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {job.status === 'stage1_polling' && (
                          <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#FFE1D0] text-[#783D28] text-[12px] font-semibold">
                            <M3WavySpinner label="Polling Veo operation" size="xs" />
                            Polling Veo ({job.elapsedSeconds}s · #{job.pollCount})
                          </span>
                        )}
                        {job.status === 'paused_locked' && (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FBEAE5] text-[#A84436] text-[12px] font-semibold">
                            <Lock className="w-3 h-3" />
                            Locked: unlock to resume
                          </span>
                        )}
                        {job.status === 'paused_after_reload' && (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FFE1D0] text-[#783D28] text-[12px] font-semibold">
                            <Clock className="w-3 h-3" />
                            Reloaded: Resume Polling
                          </span>
                        )}
                        {job.status === 'timed_out_locally' && (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FBEAE5] text-[#A84436] text-[12px] font-semibold">
                            <Clock className="w-3 h-3" />
                            Timed Out Locally: Still Running on Google&apos;s Side
                          </span>
                        )}
                        {job.status === 'stage2_completed' && (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#E6F4EC] text-[#2E6F4E] text-[12px] font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Video Completed
                          </span>
                        )}
                        {job.status === 'storyboard_only' && (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#F3E6DE] text-[#783D28] text-[12px] font-semibold">
                            <FileText className="w-3.5 h-3.5" />
                            Storyboard: no video
                          </span>
                        )}
                        {job.status === 'cancelled' && (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#F3E6DE] text-[#7A6459] text-[12px] font-semibold">
                            Polling Stopped Locally
                          </span>
                        )}
                        {job.status === 'failed' && (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FBEAE5] text-[#A84436] text-[12px] font-semibold">
                            <AlertCircle className="w-3.5 h-3.5" />
                            Failed
                          </span>
                        )}

                        <span className="font-mono text-[11px] text-[#7A6459] truncate max-w-[240px]">
                          {job.operationName}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        {job.status === 'stage1_polling' && (
                          <button
                            type="button"
                            onClick={() => handleCancelLocalPolling(job.jobId)}
                            className="px-3 py-1 rounded-[10px] bg-[#FBEAE5] text-[#A84436] text-[12px] font-semibold flex items-center gap-1 cursor-pointer"
                            title="Stops local browser polling only; remote Google job cannot be aborted"
                          >
                            <Square className="w-3 h-3" />
                            Stop Local Polling
                          </button>
                        )}

                        {(job.status === 'timed_out_locally' ||
                          job.status === 'paused_locked' ||
                          job.status === 'paused_after_reload' ||
                          job.status === 'cancelled') &&
                          job.operationName.startsWith('operations/') && (
                            <button
                              type="button"
                              onClick={() => handleResumePollingJob(job)}
                              className="px-3 py-1.5 rounded-[10px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              {isUnlockedForJob
                                ? "Still running on Google's side · Check again"
                                : 'Locked: unlock to resume'}
                            </button>
                          )}
                      </div>
                    </div>

                    <p className="text-[13px] text-[#30251F] font-medium">
                      {job.prompt}
                    </p>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#7A6459]">
                      <span>Model: {job.modelCustomName}</span>
                      <span>·</span>
                      <span>{job.settings.aspectRatio}</span>
                      <span>·</span>
                      <span>{job.settings.durationSeconds}s</span>
                      {job.settings.resolution && (
                        <>
                          <span>·</span>
                          <span>{job.settings.resolution}</span>
                        </>
                      )}
                    </div>

                    {job.errorMessage && (
                      <div className="p-3 rounded-[12px] bg-[#FBEAE5] border border-[#A84436]/25 text-[13px] text-[#A84436]">
                        {job.errorMessage}
                      </div>
                    )}

                    {/* 16:9 Video Poster Skeleton + Wavy Progress while job is actively polling */}
                    {job.status === 'stage1_polling' && (
                      <div className="space-y-2.5 pt-1">
                        <M3WavyProgress label="Polling Veo video generation" />
                        <SkeletonRegion label="video generation poster">
                          <div className="w-full aspect-video rounded-[18px] overflow-hidden border border-[#E6CFC2]">
                            <Skeleton w="w-full" h="h-full" radius={18} />
                          </div>
                        </SkeletonRegion>
                      </div>
                    )}

                    {/* Playable Video Output (Only when a verified videoObjectUrl exists) */}
                    {job.status === 'stage2_completed' && job.videoObjectUrl && (
                      <div className="space-y-3 pt-2">
                        <video
                          src={job.videoObjectUrl}
                          controls
                          playsInline
                          className="w-full rounded-[14px] border border-[#F0DED2] bg-[#30251F] max-h-[380px]"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setWorkflow('video-extension');
                              setPrompt(
                                `Continue scene seamlessly from previous shot: ${job.prompt}`
                              );
                            }}
                            className="px-3 py-1.5 rounded-[10px] bg-[#FFF0E5] text-[#783D28] text-[12px] font-semibold flex items-center gap-1.5"
                          >
                            <FastForward className="w-3.5 h-3.5" />
                            Extend Video
                          </button>

                          <div className="flex items-center gap-2">
                            <ReportFlagButton
                              workspace="video_gen"
                              provider={activeProfile?.provider || 'gemini'}
                              model={job.modelId}
                              excerpt={`[Generated Video] Prompt: ${job.prompt}`}
                              onHideReply={() => {
                                globalVideoJobStore.removeJob(job.jobId);
                              }}
                            />
                            <a
                              href={job.videoObjectUrl}
                              download={`pebble-veo-${job.jobId}.mp4`}
                              className="min-h-[44px] px-3.5 py-1.5 rounded-[10px] bg-[#F47F55] text-[#30251F] text-[12px] font-semibold flex items-center gap-1.5"
                            >
                              <Download className="w-3.5 h-3.5" />
                              Download MP4
                            </a>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Storyboard-Only Output */}
                    {job.status === 'storyboard_only' &&
                      job.storyboardMarkdown && (
                        <div className="space-y-2">
                          <div className="p-4 rounded-[14px] bg-[#FFF8F3] border border-[#F0DED2] max-h-[320px] overflow-y-auto">
                            <SanitizedMarkdownRenderer
                              content={job.storyboardMarkdown}
                            />
                          </div>
                          <div className="flex justify-end">
                            <ReportFlagButton
                              workspace="video_gen"
                              provider={activeProfile?.provider}
                              model={job.modelId}
                              excerpt={job.storyboardMarkdown}
                              onHideReply={() => {
                                setStoryboardJobs((prev) =>
                                  prev.filter((s) => s.jobId !== job.jobId)
                                );
                              }}
                            />
                          </div>
                        </div>
                      )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      </div>
    </div>
  );
}
