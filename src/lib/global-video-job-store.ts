/**
 * Phase 3 Global Background Video Job Store
 * - Continues polling Veo 2 / Veo 3 operations even when the user navigates to Chat or another workspace.
 * - NEVER holds raw API keys in store state or closures. Instead, requests the key on each poll cycle
 *   via a registered vault getter callback (`getVaultKeyForProfile(modelProfileId)`).
 * - If the vault is locked during polling, sets job status to `'paused_locked'`, stops polling,
 *   emits a status notification (`"Locked — unlock to resume"`), and automatically resumes when unlocked.
 * - Tracks timeout strictly by timestamps (`Date.now() - job.startedAt >= 15 minutes`), never tick counts.
 * - Stores completed video binaries as `Blob` objects in IndexedDB `assets` (`persistAssetBlobToIndexedDb`)
 *   and rehydrates playable `URL.createObjectURL(blob)` URLs on startup.
 */

import {
  createSafeMediaBlobUrl,
  validateAsyncJobRecordHasZeroKeys,
  VIDEO_JOBS_STORAGE_KEY,
} from './phase2-security';
import { DecryptedSecretBundle } from './types';
import { guardedFetch } from './phase3-error-interceptor';
import {
  persistAssetBlobToIndexedDb,
  loadAssetsFromIndexedDb,
} from './indexeddb-manager';
import { ensureAiConsent } from './ai-consent';

export type GlobalVideoWorkflowMode =
  | 'text-to-video'
  | 'image-to-video'
  | 'reference-guided'
  | 'video-extension';

export interface GlobalVideoRunSettings {
  aspectRatio: '16:9' | '9:16';
  durationSeconds: number;
  resolution?: '720p' | '1080p';
  negativePrompt: string;
}

export type GlobalVideoJobStatus =
  | 'stage1_polling'
  | 'paused_locked'
  | 'paused_after_reload'
  | 'timed_out_locally'
  | 'timed_out_recoverable'
  | 'stage2_completed'
  | 'completed'
  | 'storyboard_only'
  | 'failed'
  | 'cancelled';

export interface GlobalVideoJobRecord {
  id?: string;
  jobId: string;
  operationName: string;
  workflow: GlobalVideoWorkflowMode;
  prompt: string;
  settings: GlobalVideoRunSettings;
  modelProfileId: string;
  modelCustomName: string;
  modelId: string;
  endpointUrl: string;
  status: GlobalVideoJobStatus;
  startedAt: number;
  elapsedSeconds: number;
  pollCount: number;
  videoObjectUrl?: string;
  storyboardMarkdown?: string;
  errorMessage?: string;
}

export interface GlobalVideoJobItem {
  id: string;
  jobId?: string;
  operationName: string;
  workflow: GlobalVideoWorkflowMode;
  prompt: string;
  settings: GlobalVideoRunSettings;
  modelProfileId: string;
  modelCustomName: string;
  modelId: string;
  endpointUrl: string;
  status: GlobalVideoJobStatus;
  startedAt: number;
  elapsedSeconds: number;
  pollCount: number;
  videoObjectUrl?: string;
  storyboardMarkdown?: string;
  errorMessage?: string;
}

export interface VideoJobNotificationEvent {
  type:
    | 'completed'
    | 'failed'
    | 'timed_out_recoverable'
    | 'paused_locked';
  job: GlobalVideoJobItem;
  message: string;
}

export type VaultKeyGetterCallback = (
  modelProfileId: string
) => DecryptedSecretBundle | null | undefined;

type JobStoreListener = (jobs: GlobalVideoJobRecord[]) => void;
type JobEventCallback = (job: GlobalVideoJobRecord) => void;
type JobNotificationCallback = (notif: VideoJobNotificationEvent) => void;

const MAX_POLL_WINDOW_MS = 15 * 60 * 1000; // 15 minutes timestamp window

function getBackoffDelayMs(attempt: number): number {
  if (attempt === 0) return 5000;
  if (attempt === 1) return 10000;
  return 15000;
}

export type RegisterVideoJobInput = {
  id?: string;
  jobId?: string;
  operationName: string;
  workflow?: GlobalVideoWorkflowMode;
  prompt: string;
  settings?: GlobalVideoRunSettings;
  aspectRatio?: '16:9' | '9:16';
  durationSeconds?: number;
  resolution?: '720p' | '1080p';
  negativePrompt?: string;
  modelProfileId: string;
  modelCustomName: string;
  modelId: string;
  endpointUrl: string;
  status?: GlobalVideoJobStatus;
  startedAt?: number;
  elapsedSeconds?: number;
  pollCount?: number;
  videoObjectUrl?: string;
  storyboardMarkdown?: string;
  errorMessage?: string;
};

class GlobalVideoJobStore {
  private jobs: GlobalVideoJobRecord[] = [];
  private listeners: Set<JobStoreListener> = new Set();
  private eventCallbacks: Set<JobEventCallback> = new Set();
  private notificationCallbacks: Set<JobNotificationCallback> = new Set();
  private activeLoops: Set<string> = new Set();
  private cancelledFlags: Map<string, boolean> = new Map();
  private elapsedIntervals: Map<string, ReturnType<typeof setInterval>> =
    new Map();
  private hydrated = false;
  private vaultKeyGetter: VaultKeyGetterCallback | null = null;

  /**
   * Registers the vault key getter callback from `app/page.tsx`.
   * The store calls this getter on each poll cycle and never stores raw keys itself.
   */
  public setVaultKeyGetter(getter: VaultKeyGetterCallback) {
    this.vaultKeyGetter = getter;
  }

  public hydrateFromStorage() {
    if (this.hydrated || typeof window === 'undefined') return;
    this.hydrated = true;
    try {
      const raw = window.localStorage.getItem(VIDEO_JOBS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.jobs = parsed
            .filter((j: any) => j && j.jobId && j.operationName)
            .map((j: GlobalVideoJobRecord) => ({
              ...j,
              status:
                j.status === 'stage1_polling'
                  ? 'paused_after_reload'
                  : j.status,
            }));
        }
      }
    } catch {
      // ignore malformed storage
    }

    // Rehydrate stored video Blobs from IndexedDB `assets` so completed videos remain playable across reloads
    void this.rehydrateVideoBlobsFromIndexedDb();
  }

  private async rehydrateVideoBlobsFromIndexedDb() {
    try {
      const videoAssets = await loadAssetsFromIndexedDb('video-gen');
      if (videoAssets.length === 0) return;

      let updatedAny = false;
      this.jobs = this.jobs.map((job) => {
        if (job.videoObjectUrl) return job;
        const match = videoAssets.find(
          (a) =>
            a.id === `video_asset_${job.jobId}` ||
            a.id === job.jobId ||
            (a.metadata && (a.metadata as any).jobId === job.jobId)
        );
        if (match?.blobData instanceof Blob) {
          updatedAny = true;
          return {
            ...job,
            status: 'stage2_completed',
            videoObjectUrl: URL.createObjectURL(match.blobData),
          };
        }
        return job;
      });

      if (updatedAny) {
        this.emit();
      }
    } catch {
      // ignore IndexedDB rehydration errors
    }
  }

  private persistToStorage() {
    if (typeof window === 'undefined') return;
    const diskSafe = this.jobs.map((j) => ({
      jobId: j.jobId,
      operationName: j.operationName,
      workflow: j.workflow,
      prompt: j.prompt,
      settings: j.settings,
      modelProfileId: j.modelProfileId,
      modelCustomName: j.modelCustomName,
      modelId: j.modelId,
      endpointUrl: j.endpointUrl,
      status: j.status,
      startedAt: j.startedAt,
      elapsedSeconds: j.elapsedSeconds,
      pollCount: j.pollCount,
      storyboardMarkdown: j.storyboardMarkdown,
      errorMessage: j.errorMessage,
    }));

    if (validateAsyncJobRecordHasZeroKeys({ persistedJobs: diskSafe })) {
      window.localStorage.setItem(
        VIDEO_JOBS_STORAGE_KEY,
        JSON.stringify(diskSafe)
      );
    }
  }

  private emit() {
    this.persistToStorage();
    const snapshot = this.jobs.map((j) => ({
      ...j,
      id: j.id || j.jobId,
      jobId: j.jobId || j.id || '',
    }));
    this.listeners.forEach((l) => l(snapshot));
  }

  private notifyEvent(job: GlobalVideoJobRecord) {
    const normalized: GlobalVideoJobItem = {
      ...job,
      id: job.id || job.jobId,
      jobId: job.jobId || job.id,
    };
    this.eventCallbacks.forEach((cb) => cb(normalized as GlobalVideoJobRecord));

    let notifType: VideoJobNotificationEvent['type'] | null = null;
    let msg = normalized.prompt;
    if (
      normalized.status === 'stage2_completed' ||
      normalized.status === 'completed'
    ) {
      notifType = 'completed';
      msg = `Finished rendering: "${normalized.prompt}"`;
    } else if (normalized.status === 'paused_locked') {
      notifType = 'paused_locked';
      msg = 'Locked — unlock to resume';
    } else if (
      normalized.status === 'timed_out_locally' ||
      normalized.status === 'timed_out_recoverable'
    ) {
      notifType = 'timed_out_recoverable';
      msg = `Timed out locally for "${normalized.prompt}" — click to resume`;
    } else if (normalized.status === 'failed') {
      notifType = 'failed';
      msg = normalized.errorMessage || `Failed: "${normalized.prompt}"`;
    }

    if (notifType) {
      const eventObj: VideoJobNotificationEvent = {
        type: notifType,
        job: normalized,
        message: msg,
      };
      this.notificationCallbacks.forEach((cb) => cb(eventObj));
    }
  }

  public getJobs(): GlobalVideoJobItem[] {
    this.hydrateFromStorage();
    return this.jobs.map((j) => ({
      ...j,
      id: j.id || j.jobId,
      jobId: j.jobId || j.id,
    }));
  }

  public subscribe(listener: (jobs: GlobalVideoJobItem[]) => void): () => void {
    this.hydrateFromStorage();
    const wrapped: JobStoreListener = (jobs) => {
      listener(
        jobs.map((j) => ({
          ...j,
          id: j.id || j.jobId,
          jobId: j.jobId || j.id,
        }))
      );
    };
    this.listeners.add(wrapped);
    wrapped([...this.jobs]);
    return () => {
      this.listeners.delete(wrapped);
    };
  }

  public subscribeEvents(cb: JobEventCallback): () => void {
    this.eventCallbacks.add(cb);
    return () => {
      this.eventCallbacks.delete(cb);
    };
  }

  public onJobNotification(cb: JobNotificationCallback): () => void {
    this.notificationCallbacks.add(cb);
    return () => {
      this.notificationCallbacks.delete(cb);
    };
  }

  public addJob(job: RegisterVideoJobInput) {
    this.hydrateFromStorage();
    const resolvedId = job.jobId || job.id || `veo_${Date.now()}`;
    const settings: GlobalVideoRunSettings = {
      aspectRatio:
        job.settings?.aspectRatio || job.aspectRatio || '16:9',
      durationSeconds:
        job.settings?.durationSeconds || job.durationSeconds || 6,
      resolution:
        job.settings?.resolution || job.resolution,
      negativePrompt:
        job.settings?.negativePrompt || job.negativePrompt || '',
    };
    const normalized: GlobalVideoJobRecord = {
      id: resolvedId,
      jobId: resolvedId,
      operationName: job.operationName,
      workflow: job.workflow || 'text-to-video',
      prompt: job.prompt,
      settings,
      modelProfileId: job.modelProfileId,
      modelCustomName: job.modelCustomName,
      modelId: job.modelId,
      endpointUrl: job.endpointUrl,
      status: job.status || 'stage1_polling',
      startedAt: job.startedAt || Date.now(),
      elapsedSeconds: job.elapsedSeconds || 0,
      pollCount: job.pollCount || 0,
      videoObjectUrl: job.videoObjectUrl,
      storyboardMarkdown: job.storyboardMarkdown,
      errorMessage: job.errorMessage,
    };
    if (
      !validateAsyncJobRecordHasZeroKeys(
        normalized as unknown as Record<string, unknown>
      )
    ) {
      return;
    }
    this.jobs = [
      normalized,
      ...this.jobs.filter((j) => j.jobId !== resolvedId && j.id !== resolvedId),
    ];
    this.emit();
  }

  public registerAndPollJob(job: RegisterVideoJobInput) {
    this.addJob(job);
    const resolvedId = job.jobId || job.id || '';
    const status = job.status || 'stage1_polling';
    if (
      status === 'stage1_polling' &&
      job.operationName &&
      job.operationName.startsWith('operations/')
    ) {
      void this.startOrResumePolling({
        jobId: resolvedId,
        operationName: job.operationName,
        endpointUrl: job.endpointUrl,
        modelProfileId: job.modelProfileId,
      });
    }
  }

  public updateJob(jobId: string, patch: Partial<GlobalVideoJobRecord>) {
    this.jobs = this.jobs.map((j) =>
      j.jobId === jobId || j.id === jobId ? { ...j, ...patch } : j
    );
    this.emit();
  }

  public updateJobState(jobId: string, patch: Partial<GlobalVideoJobItem>) {
    this.updateJob(jobId, patch);
  }

  public removeJob(jobId: string) {
    this.cancelledFlags.set(jobId, true);
    this.activeLoops.delete(jobId);
    const timer = this.elapsedIntervals.get(jobId);
    if (timer) {
      clearInterval(timer);
      this.elapsedIntervals.delete(jobId);
    }
    this.jobs = this.jobs.filter((j) => j.jobId !== jobId && j.id !== jobId);
    this.emit();
  }

  public stopLocalPolling(jobId: string) {
    this.cancelledFlags.set(jobId, true);
    this.activeLoops.delete(jobId);
    const timer = this.elapsedIntervals.get(jobId);
    if (timer) {
      clearInterval(timer);
      this.elapsedIntervals.delete(jobId);
    }
    this.updateJob(jobId, {
      status: 'cancelled',
      errorMessage:
        'Local polling stopped by user. Note: Cancel stops browser polling only; the remote Veo operation on Google servers may still finish and incur billing.',
    });
  }

  public cancelJobLocalPolling(jobId: string) {
    this.stopLocalPolling(jobId);
  }

  public pauseAllJobsOnLock() {
    this.hydrateFromStorage();
    for (const job of this.jobs) {
      if (job.status === 'stage1_polling') {
        const jId = job.jobId || job.id || '';
        this.cancelledFlags.set(jId, true);
        this.activeLoops.delete(jId);
        const timer = this.elapsedIntervals.get(jId);
        if (timer) {
          clearInterval(timer);
          this.elapsedIntervals.delete(jId);
        }
        this.updateJob(jId, {
          status: 'paused_locked',
          errorMessage: 'Locked — unlock to resume',
        });
        const lockedJob = this.jobs.find(
          (j) => j.jobId === jId || j.id === jId
        );
        if (lockedJob) this.notifyEvent(lockedJob);
      }
    }
  }

  /**
   * Automatically resumes any jobs that were paused because the vault locked (`paused_locked`).
   */
  public resumePausedLockedJobs() {
    this.hydrateFromStorage();
    const pausedJobs = this.jobs.filter(
      (j) =>
        j.status === 'paused_locked' &&
        j.operationName &&
        j.operationName.startsWith('operations/')
    );

    for (const job of pausedJobs) {
      const bundle = this.vaultKeyGetter?.(job.modelProfileId);
      if (bundle?.rawApiKey) {
        void this.startOrResumePolling({
          jobId: job.jobId || job.id || '',
          operationName: job.operationName,
          endpointUrl: job.endpointUrl,
          modelProfileId: job.modelProfileId,
        });
      }
    }
  }

  public resumePausedJobsAfterUnlock() {
    this.resumePausedLockedJobs();
  }

  public resumeJobPolling(jobId: string, operationName?: string) {
    const target = this.jobs.find((j) => j.jobId === jobId || j.id === jobId);
    if (!target) return;
    const op = (operationName || target.operationName || '').trim();
    if (!op) return;
    void this.startOrResumePolling({
      jobId: target.jobId || target.id || jobId,
      operationName: op,
      endpointUrl: target.endpointUrl,
      modelProfileId: target.modelProfileId,
    });
  }

  public resumeJob(jobId: string, operationName?: string) {
    this.resumeJobPolling(jobId, operationName);
  }

  private async downloadVideoBinaryBlob(
    videoUri: string,
    rawApiKey: string
  ): Promise<Blob> {
    try {
      const directRes = await fetch(videoUri, {
        method: 'GET',
        headers: { 'x-goog-api-key': rawApiKey },
      });
      if (directRes.ok) {
        const blob = await directRes.blob();
        return new Blob([blob], { type: 'video/mp4' });
      }
    } catch {
      // Fallback to /api/byok-media via guardedFetch
    }

    const proxyRes = await guardedFetch('video-media-download', '/api/byok-media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl: videoUri,
        headers: { 'x-goog-api-key': rawApiKey },
      }),
    });

    if (!proxyRes.ok) {
      const txt = await proxyRes.text().catch(() => '');
      throw new Error(txt || `Media download failed (HTTP ${proxyRes.status})`);
    }

    const bin = await proxyRes.blob();
    return new Blob([bin], { type: 'video/mp4' });
  }

  /**
   * Starts or resumes polling for a registered Veo operation.
   * NEVER accepts or stores raw API keys: looks up the key on every poll cycle via `this.vaultKeyGetter`.
   */
  public async startOrResumePolling(params: {
    jobId: string;
    operationName: string;
    endpointUrl: string;
    modelProfileId?: string;
  }) {
    const { jobId, operationName, endpointUrl } = params;
    if (this.activeLoops.has(jobId)) return;

    const existingJob = this.jobs.find((j) => j.jobId === jobId);
    const modelProfileId =
      params.modelProfileId || existingJob?.modelProfileId || '';

    // Verify vault is currently unlocked before starting loop
    const initialBundle = this.vaultKeyGetter?.(modelProfileId);
    if (!initialBundle?.rawApiKey) {
      this.updateJob(jobId, {
        status: 'paused_locked',
        errorMessage: 'Locked — unlock to resume',
      });
      const pausedJob = this.jobs.find((j) => j.jobId === jobId);
      if (pausedJob) this.notifyEvent(pausedJob);
      return;
    }

    try {
      await ensureAiConsent('gemini', endpointUrl);
    } catch (consentErr) {
      this.updateJob(jobId, {
        status: 'cancelled',
        errorMessage:
          consentErr instanceof Error
            ? consentErr.message
            : 'Polling paused: AI data-sharing consent was not granted.',
      });
      return;
    }

    this.activeLoops.add(jobId);
    this.cancelledFlags.set(jobId, false);
    this.updateJob(jobId, {
      operationName,
      status: 'stage1_polling',
      errorMessage: undefined,
    });

    const existingTimer = this.elapsedIntervals.get(jobId);
    if (existingTimer) clearInterval(existingTimer);

    const intervalId = setInterval(() => {
      const target = this.jobs.find((j) => j.jobId === jobId);
      if (!target || target.status !== 'stage1_polling') return;

      // Also check if vault became locked between poll ticks
      const currentKeyBundle = this.vaultKeyGetter?.(target.modelProfileId);
      if (!currentKeyBundle?.rawApiKey) {
        this.cancelledFlags.set(jobId, true);
        this.activeLoops.delete(jobId);
        clearInterval(intervalId);
        this.elapsedIntervals.delete(jobId);
        this.updateJob(jobId, {
          status: 'paused_locked',
          errorMessage: 'Locked — unlock to resume',
        });
        const lockedJob = this.jobs.find((j) => j.jobId === jobId);
        if (lockedJob) this.notifyEvent(lockedJob);
        return;
      }

      this.updateJob(jobId, {
        elapsedSeconds: Math.max(
          1,
          Math.round((Date.now() - target.startedAt) / 1000)
        ),
      });
    }, 1000);
    this.elapsedIntervals.set(jobId, intervalId);

    let pollOrigin = 'https://generativelanguage.googleapis.com';
    try {
      pollOrigin = new URL(endpointUrl).origin;
    } catch {
      // default
    }
    const cleanOp = operationName.replace(/^\/+/, '');
    const pollUrl = cleanOp.startsWith('v1')
      ? `${pollOrigin}/${cleanOp}`
      : `${pollOrigin}/v1beta/${cleanOp}`;

    let attempt = 0;

    try {
      while (true) {
        const currentJobState = this.jobs.find((j) => j.jobId === jobId);
        const jobStartedAt = currentJobState?.startedAt || Date.now();

        // Strictly timestamp-based timeout check (Date.now() - jobStartedAt)
        if (Date.now() - jobStartedAt >= MAX_POLL_WINDOW_MS) {
          break;
        }

        const delayMs = getBackoffDelayMs(attempt);
        await new Promise((r) => setTimeout(r, delayMs));

        if (this.cancelledFlags.get(jobId)) {
          return;
        }

        // Re-check timestamp after sleep in case background tab timer was throttled
        const jobAfterWait = this.jobs.find((j) => j.jobId === jobId);
        if (
          jobAfterWait &&
          Date.now() - jobAfterWait.startedAt >= MAX_POLL_WINDOW_MS
        ) {
          break;
        }

        // Ask vault layer for the key at each poll via getter callback
        const liveSecretBundle = this.vaultKeyGetter?.(modelProfileId);
        if (!liveSecretBundle?.rawApiKey) {
          this.activeLoops.delete(jobId);
          clearInterval(intervalId);
          this.elapsedIntervals.delete(jobId);
          this.updateJob(jobId, {
            status: 'paused_locked',
            errorMessage: 'Locked — unlock to resume',
          });
          const lockedJob = this.jobs.find((j) => j.jobId === jobId);
          if (lockedJob) this.notifyEvent(lockedJob);
          return;
        }

        const cleanKey = liveSecretBundle.rawApiKey.trim();
        let extraHeaders: Record<string, string> = {};
        if (liveSecretBundle.customHeadersJson) {
          try {
            extraHeaders = JSON.parse(liveSecretBundle.customHeadersJson);
          } catch {
            // ignore
          }
        }

        const headers: Record<string, string> = {
          Accept: 'application/json',
          'x-goog-api-key': cleanKey,
          ...extraHeaders,
        };

        attempt += 1;
        const curr = this.jobs.find((j) => j.jobId === jobId);
        if (curr) {
          this.updateJob(jobId, {
            pollCount: curr.pollCount + 1,
            elapsedSeconds: Math.max(
              1,
              Math.round((Date.now() - curr.startedAt) / 1000)
            ),
          });
        }

        const proxyRes = await fetch('/api/byok-proxy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetUrl: pollUrl,
            method: 'GET',
            headers,
          }),
        });
        const env = await proxyRes.json();
        const pollStatus = env.status || proxyRes.status;
        const pollJson = env.data;

        if (this.cancelledFlags.get(jobId)) {
          return;
        }

        if (pollStatus >= 400 || pollJson?.error) {
          const msg =
            pollJson?.error?.message || `Veo polling error (HTTP ${pollStatus})`;
          this.updateJob(jobId, { status: 'failed', errorMessage: msg });
          const failedJob = this.jobs.find((j) => j.jobId === jobId);
          if (failedJob) this.notifyEvent(failedJob);
          return;
        }

        if (pollJson?.done === true) {
          const primaryObj =
            pollJson.response?.generateVideoResponse?.generatedSamples?.[0]
              ?.video;
          const fallbackObj =
            pollJson.response?.generatedVideos?.[0]?.video ||
            pollJson.response?.videos?.[0];

          const videoUri: string | undefined =
            primaryObj?.uri || fallbackObj?.uri;
          const videoB64: string | undefined =
            primaryObj?.bytesBase64Encoded || fallbackObj?.bytesBase64Encoded;

          let playableUrl: string | undefined;
          let videoBlob: Blob | undefined;

          if (videoB64) {
            const safe = createSafeMediaBlobUrl(videoB64, 'video/mp4');
            if (safe.ok && safe.url) {
              playableUrl = safe.url;
              const fetchedBlob = await fetch(safe.url)
                .then((r) => r.blob())
                .catch(() => undefined);
              if (fetchedBlob) {
                videoBlob = new Blob([fetchedBlob], { type: 'video/mp4' });
              }
            } else {
              this.updateJob(jobId, {
                status: 'failed',
                errorMessage:
                  safe.error || 'Decoded Veo Base64 payload failed MIME check.',
              });
              const failedJob = this.jobs.find((j) => j.jobId === jobId);
              if (failedJob) this.notifyEvent(failedJob);
              return;
            }
          } else if (videoUri) {
            try {
              videoBlob = await this.downloadVideoBinaryBlob(
                videoUri,
                cleanKey
              );
              playableUrl = URL.createObjectURL(videoBlob);
            } catch (dlErr) {
              this.updateJob(jobId, {
                status: 'failed',
                errorMessage:
                  dlErr instanceof Error
                    ? dlErr.message
                    : 'Failed to download Veo MP4 stream.',
              });
              const failedJob = this.jobs.find((j) => j.jobId === jobId);
              if (failedJob) this.notifyEvent(failedJob);
              return;
            }
          }

          if (!playableUrl) {
            const keys = Object.keys(
              pollJson.response || pollJson || {}
            ).join(', ');
            this.updateJob(jobId, {
              status: 'failed',
              errorMessage: `Operation returned done:true but no playable video URI or Base64 payload was found. Keys: [${keys}]`,
            });
            const failedJob = this.jobs.find((j) => j.jobId === jobId);
            if (failedJob) this.notifyEvent(failedJob);
            return;
          }

          const completedMeta = this.jobs.find((j) => j.jobId === jobId);
          if (videoBlob && completedMeta) {
            void persistAssetBlobToIndexedDb({
              id: `video_asset_${jobId}`,
              workspaceId: 'video-gen',
              assetType: 'video',
              title: completedMeta.prompt.slice(0, 64) || 'Veo Video',
              prompt: completedMeta.prompt,
              mimeType: 'video/mp4',
              blob: videoBlob,
              metadata: {
                jobId,
                operationName,
                settings: completedMeta.settings,
                modelCustomName: completedMeta.modelCustomName,
              },
            });
          }

          this.updateJob(jobId, {
            status: 'stage2_completed',
            videoObjectUrl: playableUrl,
            errorMessage: undefined,
          });
          const completedJob = this.jobs.find((j) => j.jobId === jobId);
          if (completedJob) this.notifyEvent(completedJob);
          return;
        }
      }

      // 15-minute timestamp window expired
      this.updateJob(jobId, {
        status: 'timed_out_locally',
        errorMessage:
          "Still running on Google's side. Local polling timed out after 15 minutes — you can click Resume Polling anytime.",
      });
      const timedOutJob = this.jobs.find((j) => j.jobId === jobId);
      if (timedOutJob) this.notifyEvent(timedOutJob);
    } catch (err) {
      this.updateJob(jobId, {
        status: 'failed',
        errorMessage:
          err instanceof Error
            ? err.message
            : 'Network error while polling Veo operation.',
      });
      const failedJob = this.jobs.find((j) => j.jobId === jobId);
      if (failedJob) this.notifyEvent(failedJob);
    } finally {
      this.activeLoops.delete(jobId);
      const t = this.elapsedIntervals.get(jobId);
      if (t) {
        clearInterval(t);
        this.elapsedIntervals.delete(jobId);
      }
    }
  }
}

export const globalVideoJobStore = new GlobalVideoJobStore();
