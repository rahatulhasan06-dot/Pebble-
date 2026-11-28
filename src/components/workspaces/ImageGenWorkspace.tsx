'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  Image as ImageIcon,
  Upload,
  Sparkles,
  Download,
  RefreshCw,
  Square,
  AlertCircle,
  CheckCircle2,
  Sliders,
  Layers,
  Wand2,
  X,
} from 'lucide-react';
import {
  UserModelProfile,
  DecryptedSecretBundle,
  PROXY_ALLOWED_HOSTS,
  ModelModality,
} from '@/lib/types';
import { createSafeMediaBlobUrl } from '@/lib/phase2-security';
import { SanitizedMarkdownRenderer } from '@/lib/markdown-sanitizer';
import {
  WorkspaceCompatibilityGuard,
  doesModelSupportWorkspace,
} from './WorkspaceCompatibilityGuard';
import {
  guardedFetch,
  sanitizeErrorMessage,
} from '@/lib/phase3-error-interceptor';
import {
  persistMediaBlobAssetToIndexedDb,
  loadMediaBlobAssetsFromIndexedDb,
} from '@/lib/indexeddb-manager';
import {
  Skeleton,
  SkeletonRegion,
} from '@/components/skeletons/SkeletonPrimitives';
import { useLoadingTimeout } from '@/components/skeletons/useSkeletonTiming';
import { ActionableErrorCard } from '@/components/ActionableErrorCard';
import { ensureAiConsent } from '@/lib/ai-consent';
import { ReportFlagButton } from '@/components/ReportContentDialog';
import { AnimatePresence, motion } from 'motion/react';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3RippleButton,
  M3SegmentedGroup,
  M3WavyProgress,
  M3Select,
} from '@/components/m3/M3ExpressivePrimitives';

export type ImageLifecycleState =
  | 'Ready'
  | 'Generating'
  | 'Success'
  | 'Partial response'
  | 'API error'
  | 'Rate limit'
  | 'Cancelled'
  | 'Refine';

export type ImageWorkflowMode =
  | 'text-to-image'
  | 'image-edit'
  | 'prompt-iteration';

export interface GeneratedImageAsset {
  id: string;
  prompt: string;
  workflow: ImageWorkflowMode;
  aspectRatio: '1:1' | '16:9' | '9:16' | '4:3';
  resolution: '1K' | '2K';
  stylePreset: string;
  objectUrl?: string;
  mimeType?: string;
  textCommentary?: string;
  modelCustomName: string;
  modelId: string;
  createdAt: number;
  lifecycleState: ImageLifecycleState;
}

const ASPECT_RATIOS: Array<'1:1' | '16:9' | '9:16' | '4:3'> = [
  '1:1',
  '16:9',
  '9:16',
  '4:3',
];

const STYLE_PRESETS = [
  'Editorial Photography',
  'Warm Architectural Render',
  'Minimalist Studio Product',
  'Botanical Illustration',
  'Isometric Technical Diagram',
];

export function ImageGenWorkspace({
  profiles,
  allProfiles,
  activeProfile,
  unlockedSecretsMap,
  initialPromptHandoff,
  onClearPromptHandoff,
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
  onSelectActiveModel?: (modelId: string) => void;
  onSelectModel?: (modelId: string) => void;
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
  const [workflow, setWorkflow] = useState<ImageWorkflowMode>('text-to-image');
  const [prompt, setPrompt] = useState('');
  const [refineInstruction, setRefineInstruction] = useState('');
  const [aspectRatio, setAspectRatio] = useState<'1:1' | '16:9' | '9:16' | '4:3'>('1:1');
  const [resolution, setResolution] = useState<'1K' | '2K'>('1K');
  const [stylePreset, setStylePreset] = useState(STYLE_PRESETS[0]);

  // Reference Image Upload (for Image + Instruction -> Edited Image)
  const [referenceImage, setReferenceImage] = useState<{
    name: string;
    mimeType: string;
    base64Data: string;
    previewUrl: string;
  } | null>(null);

  // 8-State Lifecycle & Asset Gallery
  const [lifecycleState, setLifecycleState] =
    useState<ImageLifecycleState>('Ready');
  const isGeneratingOrRefining =
    lifecycleState === 'Generating' || lifecycleState === 'Refine';
  const {
    isTimedOut: isImageGenerationTimedOut,
    resetTimeout: resetImageTimeout,
  } = useLoadingTimeout(isGeneratingOrRefining, 12000);
  const [statusMessage, setStatusMessage] = useState<string>(
    'Ready to generate or refine multi-modal imagery.'
  );
  const [gallery, setGallery] = useState<GeneratedImageAsset[]>([]);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [pendingPaidRunMode, setPendingPaidRunMode] = useState<{
    isRefine: boolean;
  } | null>(null);

  // Assisted Studio Mode state (local preview only: never enters gallery or IndexedDB)
  const [assistedStudioMode, setAssistedStudioMode] = useState(false);
  const [assistedPreview, setAssistedPreview] = useState<{
    prompt: string;
    stylePreset: string;
    aspectRatio: '1:1' | '16:9' | '9:16' | '4:3';
    svgMarkup: string;
    createdAt: number;
  } | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const objectUrlsRef = useRef<string[]>([]);

  const isModelCompatible = doesModelSupportWorkspace(
    activeProfile,
    'image_gen'
  );

  // Reset assisted studio mode if user switches to a compatible model
  useEffect(() => {
    if (isModelCompatible) {
      setAssistedStudioMode(false);
    }
  }, [isModelCompatible, activeProfile?.id]);

  // Hydrate persisted real image Blobs from IndexedDB on workspace open
  useEffect(() => {
    let mounted = true;
    loadMediaBlobAssetsFromIndexedDb('image_gen')
      .then((records) => {
        if (!mounted || records.length === 0) return;
        const hydrated: GeneratedImageAsset[] = [];
        for (const rec of records) {
          const effectiveBlob = rec.blob || rec.blobData;
          if (effectiveBlob instanceof Blob) {
            const url = URL.createObjectURL(effectiveBlob);
            objectUrlsRef.current.push(url);
            const meta = rec.metadata || {};
            hydrated.push({
              id: rec.id,
              prompt: rec.prompt || rec.title,
              workflow: (meta.workflow as any) || 'text-to-image',
              aspectRatio:
                ((meta.aspectRatio || (rec as any).aspectRatio) as
                  | '1:1'
                  | '16:9'
                  | '9:16'
                  | '4:3') || '1:1',
              resolution: (meta.resolution as any) || '1K',
              stylePreset: meta.stylePreset || 'Editorial Photography',
              objectUrl: url,
              mimeType: rec.mimeType || 'image/png',
              modelCustomName:
                meta.modelLabel || (rec as any).modelLabel || rec.title || 'Model',
              modelId: meta.modelId || (rec as any).modelId || 'image-model',
              createdAt:
                typeof rec.createdAt === 'number'
                  ? rec.createdAt
                  : Date.now(),
              lifecycleState: 'Success',
            });
          }
        }
        if (hydrated.length > 0) {
          setGallery(hydrated);
          setSelectedAssetId(hydrated[0].id);
        }
      })
      .catch(() => {
        // Non-fatal hydration failure
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (initialPromptHandoff) {
      setPrompt(initialPromptHandoff);
      onClearPromptHandoff?.();
    }
  }, [initialPromptHandoff, onClearPromptHandoff]);

  // Cleanup temporary Blob URLs on unmount
  useEffect(() => {
    const urlsRef = objectUrlsRef;
    return () => {
      urlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  // Layer 2: Model Capabilities Matrix derived dynamically from activeProfile
  const capabilities = {
    supportsReferenceImage:
      activeProfile?.provider === 'gemini' ||
      activeProfile?.provider === 'openai' ||
      activeProfile?.provider === 'openrouter' ||
      activeProfile?.provider === 'custom',
    supportsNativeImageBytes:
      activeProfile?.provider === 'gemini' ||
      activeProfile?.provider === 'openai' ||
      activeProfile?.provider === 'custom',
    supportedFormats: ['image/png', 'image/jpeg', 'image/webp'],
    supportedAspectRatios: ASPECT_RATIOS,
    supportedResolutions:
      activeProfile?.modelId.includes('pro') ||
      activeProfile?.provider === 'gemini'
        ? (['1K', '2K'] as const)
        : (['1K'] as const),
  };

  const handleReferenceFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setLifecycleState('API error');
      setStatusMessage(
        'Unsupported reference image MIME type. Please upload PNG, JPEG, or WebP.'
      );
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.replace(/^data:[^;]+;base64,/, '');
      setReferenceImage({
        name: file.name,
        mimeType: file.type,
        base64Data: base64,
        previewUrl: dataUrl,
      });
      setWorkflow('image-edit');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const selectedAsset =
    gallery.find((a) => a.id === selectedAssetId) || gallery[0] || null;

  /**
   * Layer 3: Multi-Part Provider Adapter & Response Parser
   * Inspects all response parts for inlineData Base64 payloads, OpenAI data[0].b64_json / url,
   * or interleaved text + image commentary.
   */
  const executeImageGeneration = async (isRefineStep = false) => {
    // Duplicate-submit lock while Generating
    if (lifecycleState === 'Generating') return;

    const effectivePrompt = isRefineStep
      ? `Previous Prompt: "${selectedAsset?.prompt || prompt}"\nRefinement Instruction: "${refineInstruction.trim()}"\nStyle: ${stylePreset} | Aspect Ratio: ${aspectRatio}`
      : prompt.trim();

    if (!effectivePrompt) return;

    // Assisted Studio Mode: create local preview only (never enters gallery or IndexedDB)
    if (assistedStudioMode) {
      const safeTitle = effectivePrompt
        .replace(/[<>&"']/g, '')
        .slice(0, 72);
      const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="100%" height="100%">
        <defs>
          <linearGradient id="apricotBg" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#FFF4EC" />
            <stop offset="50%" stop-color="#FFE4D1" />
            <stop offset="100%" stop-color="#F7C9B0" />
          </linearGradient>
        </defs>
        <rect width="800" height="500" rx="24" fill="url(#apricotBg)" />
        <circle cx="640" cy="140" r="78" fill="#F47F55" opacity="0.22" />
        <rect x="64" y="68" width="672" height="364" rx="18" fill="#FFFDF9" fill-opacity="0.72" stroke="#E5CFC0" stroke-width="2" />
        <text x="96" y="130" font-family="Plus Jakarta Sans, sans-serif" font-size="14" font-weight="700" fill="#B85A3A" letter-spacing="1.5">ASSISTED STUDIO COMPOSITION SPEC</text>
        <text x="96" y="185" font-family="Instrument Serif, Georgia, serif" font-size="28" fill="#30251F">${safeTitle}</text>
        <text x="96" y="235" font-family="JetBrains Mono, monospace" font-size="13" fill="#7A6459">Style: ${stylePreset}  |  Aspect: ${aspectRatio}  |  Workflow: ${workflow}</text>
        <rect x="96" y="275" width="608" height="110" rx="12" fill="#FFF4EC" stroke="#F0DED2" />
        <text x="116" y="315" font-family="Plus Jakarta Sans, sans-serif" font-size="13" fill="#5C4D44">Lighting &amp; Camera Blueprint: 50mm prime lens, soft key diffusion, warm editorial palette.</text>
        <text x="116" y="348" font-family="JetBrains Mono, monospace" font-size="12" fill="#A84436">Preview: not generated by the model (No remote pixels synthesized)</text>
      </svg>`;
      setAssistedPreview({
        prompt: effectivePrompt,
        stylePreset,
        aspectRatio,
        svgMarkup,
        createdAt: Date.now(),
      });
      setLifecycleState('Success');
      setStatusMessage(
        'Assisted Studio preview rendered locally (not generated by the model).'
      );
      return;
    }

    if (!activeProfile) {
      setLifecycleState('API error');
      setStatusMessage(
        'No active API key model connected. Click "Connect / Switch Model" to connect your key.'
      );
      return;
    }

    const secret = unlockedSecretsMap[activeProfile.id];
    if (!secret?.rawApiKey) {
      setLifecycleState('API error');
      setStatusMessage(
        `Model "${activeProfile.customName}" is locked. Unlock your AES-256-GCM vault first.`
      );
      return;
    }

    try {
      await ensureAiConsent(activeProfile.provider, activeProfile.endpointUrl);
    } catch (consentErr) {
      setLifecycleState('Cancelled');
      setStatusMessage(
        consentErr instanceof Error
          ? consentErr.message
          : 'Image generation cancelled: AI data-sharing consent was not granted.'
      );
      return;
    }

    setLifecycleState(isRefineStep ? 'Refine' : 'Generating');
    setStatusMessage(
      isRefineStep
        ? `Refining image with "${activeProfile.customName}"...`
        : `Generating ${aspectRatio} (${resolution}) visual with "${activeProfile.customName}"...`
    );

    // Ensure Generating lock is active during network request
    setLifecycleState('Generating');

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const cleanKey = secret.rawApiKey.trim();
      let extraHeaders: Record<string, string> = {};
      if (secret.customHeadersJson) {
        try {
          extraHeaders = JSON.parse(secret.customHeadersJson);
        } catch {
          // validated on save
        }
      }

      let targetUrl = activeProfile.endpointUrl.trim();
      let headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...extraHeaders,
      };
      let payload: Record<string, unknown> = {};

      if (activeProfile.provider === 'gemini') {
        const base = targetUrl.replace(/\/+$/, '');
        targetUrl = base.includes(':generateContent')
          ? base
          : `${base}/${encodeURIComponent(activeProfile.modelId)}:generateContent`;
        headers['x-goog-api-key'] = cleanKey;

        const parts: Array<Record<string, unknown>> = [];
        if (referenceImage) {
          parts.push({
            inlineData: {
              mimeType: referenceImage.mimeType,
              data: referenceImage.base64Data,
            },
          });
        }
        parts.push({
          text: `${effectivePrompt}\n[Style: ${stylePreset} | Aspect Ratio: ${aspectRatio} | Resolution: ${resolution}]`,
        });

        payload = {
          contents: [{ role: 'user', parts }],
          generationConfig: {
            temperature: 0.8,
          },
        };
      } else if (
        activeProfile.provider === 'openai' &&
        targetUrl.includes('/images/generations')
      ) {
        headers['Authorization'] = `Bearer ${cleanKey}`;
        payload = {
          model: activeProfile.modelId,
          prompt: `${effectivePrompt} (${stylePreset})`,
          n: 1,
          size:
            aspectRatio === '16:9'
              ? '1792x1024'
              : aspectRatio === '9:16'
              ? '1024x1792'
              : '1024x1024',
          response_format: 'b64_json',
        };
      } else {
        // Multimodal chat/image endpoint
        headers['Authorization'] = `Bearer ${cleanKey}`;
        if (activeProfile.provider === 'anthropic') {
          headers['x-api-key'] = cleanKey;
          headers['anthropic-version'] = '2023-06-01';
          headers['anthropic-dangerous-direct-browser-access'] = 'true';
        }
        payload = {
          model: activeProfile.modelId,
          messages: [
            {
              role: 'user',
              content: `Generate an image or detailed SVG/visual specification for: ${effectivePrompt} (Style: ${stylePreset}, Aspect Ratio: ${aspectRatio}, Resolution: ${resolution})`,
            },
          ],
        };
      }

      let res: Response;
      const isGeminiImageCall =
        activeProfile.provider === 'gemini' ||
        targetUrl.toLowerCase().includes('generativelanguage.googleapis.com');

      if (isGeminiImageCall) {
        res = await guardedFetch('image_gen_submit', () =>
          fetch('/api/byok-proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              targetUrl,
              method: 'POST',
              headers,
              payload,
            }),
            signal: controller.signal,
          })
        );
      } else {
        try {
          res = await guardedFetch('image_gen_submit', () =>
            fetch(targetUrl, {
              method: 'POST',
              headers,
              body: JSON.stringify(payload),
              signal: controller.signal,
            })
          );
        } catch (directErr) {
          if (directErr instanceof Error && directErr.name === 'AbortError') {
            throw directErr;
          }
          const parsedHost = new URL(targetUrl).hostname.toLowerCase();
          if (!PROXY_ALLOWED_HOSTS.has(parsedHost)) {
            throw directErr;
          }
          res = await guardedFetch('image_gen_submit', () =>
            fetch('/api/byok-proxy', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                targetUrl,
                method: 'POST',
                headers,
                payload,
              }),
              signal: controller.signal,
            })
          );
        }
      }

      if (res.status === 429) {
        setLifecycleState('Rate limit');
        setStatusMessage(
          'HTTP 429 Rate Limit reached on your API key. Wait 15–30 seconds or switch to another custom model and click Retry.'
        );
        return;
      }

      const rawJson = await res.json();
      const bodyData =
        rawJson && 'ok' in rawJson && 'data' in rawJson
          ? rawJson.data
          : rawJson;

      if (!res.ok || (rawJson && rawJson.ok === false)) {
        const errMsg =
          bodyData?.error?.message ||
          rawJson?.error ||
          `HTTP ${res.status} error from provider.`;
        if (res.status === 429 || String(errMsg).includes('429')) {
          setLifecycleState('Rate limit');
          setStatusMessage(
            `Rate limit reached (${errMsg}). Wait a moment or reduce resolution to 1K before retrying.`
          );
          return;
        }
        setLifecycleState('API error');
        setStatusMessage(`API Error: ${errMsg}`);
        return;
      }

      // Inspect all response parts for inlineData Base64 image bytes AND text parts
      let decodedObjectUrl: string | undefined;
      let decodedMime: string | undefined;
      const textParts: string[] = [];

      // 1. Gemini candidates[0].content.parts
      const geminiParts = bodyData?.candidates?.[0]?.content?.parts;
      if (Array.isArray(geminiParts)) {
        for (const part of geminiParts) {
          if (part?.inlineData?.data && part?.inlineData?.mimeType) {
            const safeBlob = createSafeMediaBlobUrl(
              part.inlineData.data,
              part.inlineData.mimeType
            );
            if (safeBlob.ok && safeBlob.url) {
              decodedObjectUrl = safeBlob.url;
              decodedMime = safeBlob.normalizedMime;
              objectUrlsRef.current.push(safeBlob.url);
            }
          }
          if (typeof part?.text === 'string' && part.text.trim()) {
            textParts.push(part.text.trim());
          }
        }
      }

      // 2. OpenAI / Images API data[0].b64_json
      if (!decodedObjectUrl && Array.isArray(bodyData?.data)) {
        const firstImg = bodyData.data[0];
        if (firstImg?.b64_json) {
          const safeBlob = createSafeMediaBlobUrl(
            firstImg.b64_json,
            'image/png'
          );
          if (safeBlob.ok && safeBlob.url) {
            decodedObjectUrl = safeBlob.url;
            decodedMime = 'image/png';
            objectUrlsRef.current.push(safeBlob.url);
          }
        }
      }

      // 3. Standard chat completion text fallback (Partial response if model only returns text)
      const choiceText =
        bodyData?.choices?.[0]?.message?.content ||
        bodyData?.content?.[0]?.text ||
        '';
      if (typeof choiceText === 'string' && choiceText.trim()) {
        textParts.push(choiceText.trim());
      }

      const combinedText = textParts.join('\n\n');
      const finalState: ImageLifecycleState = decodedObjectUrl
        ? 'Success'
        : 'Partial response';

      const newAsset: GeneratedImageAsset = {
        id: `img_${Date.now()}`,
        prompt: effectivePrompt,
        workflow: isRefineStep ? 'prompt-iteration' : workflow,
        aspectRatio,
        resolution,
        stylePreset,
        objectUrl: decodedObjectUrl,
        mimeType: decodedMime,
        textCommentary:
          combinedText ||
          (decodedObjectUrl
            ? 'Image generated and decoded from Base64 inlineData.'
            : 'Model returned an empty response.'),
        modelCustomName: activeProfile.customName,
        modelId: activeProfile.modelId,
        createdAt: Date.now(),
        lifecycleState: finalState,
      };

      setGallery((prev) => [newAsset, ...prev]);
      setSelectedAssetId(newAsset.id);
      setAssistedPreview(null);
      setLifecycleState(finalState);
      setStatusMessage(
        finalState === 'Success'
          ? 'Image decoded, rendered on canvas, and stored as a Blob in IndexedDB.'
          : 'Partial response: Model returned text prompt guidance without an inline Base64 image part.'
      );
      if (isRefineStep) {
        setRefineInstruction('');
      }

      // Persist real generated image Blob in IndexedDB assets store (100MB/500MB quota enforced)
      if (decodedObjectUrl && decodedMime) {
        fetch(decodedObjectUrl)
          .then((r) => r.blob())
          .then((blobData) =>
            persistMediaBlobAssetToIndexedDb({
              id: newAsset.id,
              workspaceId: 'image_gen',
              kind: 'image',
              mimeType: decodedMime,
              prompt: effectivePrompt,
              modelLabel: `${activeProfile.customName} (${activeProfile.modelId})`,
              aspectRatio,
              sizeBytes: blobData.size,
              createdAt: newAsset.createdAt,
              blobData,
            })
          )
          .catch(() => {
            // Non-fatal quota handling
          });
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setLifecycleState('Cancelled');
        setStatusMessage(
          'Generation cancelled by user. Your prompt and reference settings are preserved.'
        );
      } else {
        setLifecycleState('API error');
        const rawErr =
          err instanceof Error
            ? err.message
            : 'Unexpected error during image generation.';
        setStatusMessage(
          sanitizeErrorMessage(rawErr, [secret.rawApiKey]).sanitizedMessage
        );
      }
    } finally {
      abortControllerRef.current = null;
    }
  };

  const handleCancelGeneration = () => {
    abortControllerRef.current?.abort();
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#FFF8F3] p-4 sm:p-6">
      <AnimatePresence>
        {pendingPaidRunMode && activeProfile && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#30251F]/45 p-4 backdrop-blur-[3px]"
            role="dialog"
            aria-modal="true"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={M3_SPRINGS.expressiveDefaultSpatial}
              className="w-full max-w-md rounded-[28px] border border-[#EBD6C8] bg-[#FFF8F3] p-6 shadow-[0_24px_64px_rgba(48,37,31,0.22)]"
            >
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="font-heading text-[17px] font-extrabold tracking-[-0.015em] text-[#30251F]">
                  Confirm Paid Image Generation Request
                </h3>
                <M3RippleButton
                  type="button"
                  tone="warm"
                  onClick={() => setPendingPaidRunMode(null)}
                  ariaLabel="Close confirmation dialog"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center p-1.5 text-[#7A6459] hover:bg-[#FCECE1]"
                >
                  <X className="h-4 w-4" />
                </M3RippleButton>
              </div>
              <p className="text-[14px] leading-relaxed text-[#30251F]">
                This sends a paid request using your key (
                <strong className="font-mono">{activeProfile.modelId}</strong>,{' '}
                <strong className="font-mono">{aspectRatio}</strong>,{' '}
                <strong className="font-mono">{resolution}</strong>).
              </p>
              <div className="mt-5 flex items-center justify-end gap-2.5">
                <M3RippleButton
                  type="button"
                  tone="warm"
                  onClick={() => setPendingPaidRunMode(null)}
                  className="min-h-[44px] border border-[#EBD6C8] bg-[#FFFFFF] px-4 py-2 text-[13px] font-semibold text-[#30251F] hover:bg-[#FCECE1]"
                >
                  Cancel
                </M3RippleButton>
                <M3RippleButton
                  type="button"
                  tone="dark"
                  onClick={() => {
                    const isRef = pendingPaidRunMode.isRefine;
                    setPendingPaidRunMode(null);
                    executeImageGeneration(isRef);
                  }}
                  className="min-h-[44px] bg-[#F47F55] px-5 py-2 text-[13px] font-semibold text-[#30251F] hover:bg-[#DF6842] shadow-xs"
                >
                  Confirm &amp; Send Paid Request
                </M3RippleButton>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Top Workflow & Lifecycle Status Banner (Material 3 Expressive) */}
        <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 shadow-[0_6px_24px_rgba(48,37,31,0.04)]">
          <M3SegmentedGroup
            size="sm"
            options={[
              { id: 'text-to-image', label: '1. Text → Image' },
              { id: 'image-edit', label: '2. Image + Edit' },
              { id: 'prompt-iteration', label: '3. Refine' },
            ]}
            value={workflow}
            onChange={setWorkflow}
            layoutGroupId="image-gen-workflow-pill"
            ariaLabel="Image generation workflow mode"
          />

          <div className="flex items-center gap-2 text-[12px]">
            <span className="text-[#6E584E]">State:</span>
            <span
              className={`font-semibold ${
                lifecycleState === 'Success'
                  ? 'text-[#2E6F4E]'
                  : lifecycleState === 'API error' ||
                    lifecycleState === 'Rate limit'
                  ? 'text-[#A84436]'
                  : lifecycleState === 'Generating' ||
                    lifecycleState === 'Refine'
                  ? 'text-[#B8431A]'
                  : 'text-[#30251F]'
              }`}
            >
              {lifecycleState}
            </span>
          </div>
        </div>

        {isGeneratingOrRefining && (
          <M3WavyProgress label="Generating image asset" />
        )}

        {/* Compatibility Guard rendered directly above the composer */}
        <WorkspaceCompatibilityGuard
          workspaceId="image_gen"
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
        {assistedPreview && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={M3_SPRINGS.expressiveDefaultSpatial}
            className="p-5 rounded-[28px] bg-[#FFF2E9] border-2 border-dashed border-[#DF6842]/50 space-y-3"
          >
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="font-mono text-[11px] uppercase tracking-wider font-bold text-[#A84436]">
                Preview: not generated by the model
              </span>
              <M3RippleButton
                type="button"
                tone="warm"
                onClick={() => setAssistedPreview(null)}
                className="min-h-[44px] px-3 text-[12px] font-semibold text-[#7A6459] hover:text-[#30251F] hover:bg-[#FCECE1]"
              >
                Dismiss Preview
              </M3RippleButton>
            </div>
            <div
              className="w-full max-w-[540px] mx-auto rounded-[16px] overflow-hidden border border-[#F0DED2] bg-[#FFFDF9]"
              dangerouslySetInnerHTML={{ __html: assistedPreview.svgMarkup }}
            />
            <p className="text-[12px] text-[#7A6459]">
              This Assisted Studio composition card is a local blueprint preview only. It has no download action and is excluded from the real asset gallery and IndexedDB storage.
            </p>
          </motion.div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column (5 cols): Layer 1 Controls + Layer 2 Capabilities Matrix */}
          <div className="lg:col-span-5 space-y-5">
            <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-5 space-y-4 shadow-[0_6px_24px_rgba(48,37,31,0.04)]">
              <div className="flex items-center justify-between border-b border-[#F0DED2] pb-3">
                <h2 className="font-heading font-bold text-[16px] text-[#30251F] flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-[#DF6842]" />
                  <span>Visual Composer &amp; Parameters</span>
                </h2>
                <span className="font-mono text-[11px] text-[#7A6459]">
                  {activeProfile ? activeProfile.customName : 'No Model'}
                </span>
              </div>

              {/* Prompt Input */}
              <div className="space-y-1.5">
                <label className="block text-[13px] font-medium text-[#30251F]">
                  Visual Scene / Subject / Lighting Prompt
                </label>
                <textarea
                  rows={4}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Describe scene, subject, style, lighting, lens angle, and mood..."
                  className="w-full p-3 rounded-[14px] bg-[#FFF8F3] border border-[#F0DED2] text-[14px] text-[#30251F] placeholder:text-[#7A6459] focus:outline-none focus:ring-2 focus:ring-[#F47F55]"
                />
              </div>

              {/* Reference Image Dropzone */}
              {capabilities.supportsReferenceImage && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[13px] font-medium text-[#30251F]">
                      Reference Image (Optional for Image + Instruction Edit)
                    </label>
                    {referenceImage && (
                      <button
                        type="button"
                        onClick={() => setReferenceImage(null)}
                        className="text-[12px] text-[#A84436] hover:underline cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleReferenceFileSelect}
                    className="hidden"
                  />
                  {referenceImage ? (
                    <div className="p-3 rounded-[14px] bg-[#FFF0E5] border border-[#F0DED2] flex items-center gap-3">
                      {/* eslint-disable-next-line @next/next/no-img-element -- Local blob URL preview */}
                      <img
                        src={referenceImage.previewUrl}
                        alt="Reference upload"
                        className="w-14 h-14 rounded-[10px] object-cover border border-[#F0DED2]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-semibold text-[#30251F] truncate">
                          {referenceImage.name}
                        </div>
                        <div className="font-mono text-[11px] text-[#7A6459]">
                          {referenceImage.mimeType} · Ready for image-to-image edit
                        </div>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-[44px] w-full py-3.5 px-4 rounded-[14px] border border-dashed border-[#F0DED2] bg-[#FFF8F3] hover:bg-[#FFF0E5] text-[#7A6459] text-[13px] flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <Upload className="w-4 h-4 text-[#DF6842]" />
                      <span>Upload Reference Image (PNG, JPEG, WebP)</span>
                    </button>
                  )}
                </div>
              )}

              {/* Aspect Ratio Pills with M3 Spring Indicator */}
              <div className="space-y-1.5">
                <label className="block text-[13px] font-medium text-[#30251F]">
                  Aspect Ratio
                </label>
                <div className="grid grid-cols-4 gap-1.5 p-1 rounded-[20px] bg-[#F5E6DC] border border-[#EBD6C8]">
                  {capabilities.supportedAspectRatios.map((ratio) => {
                    const isActive = aspectRatio === ratio;
                    return (
                      <button
                        key={ratio}
                        type="button"
                        onClick={() => setAspectRatio(ratio)}
                        className={`relative min-h-[44px] font-mono text-[13px] font-semibold transition-[border-radius,color] duration-200 cursor-pointer ${
                          isActive
                            ? 'rounded-full text-[#30251F]'
                            : 'rounded-[14px] text-[#6B5449] hover:text-[#30251F] hover:bg-[#FFF8F3]/70'
                        }`}
                      >
                        {isActive && (
                          <motion.span
                            layoutId="image-gen-aspect-pill"
                            transition={M3_SPRINGS.expressiveFastSpatial}
                            className="absolute inset-0 rounded-full bg-[#FFE1D0] border border-[#DF6842]/40 shadow-2xs"
                            aria-hidden="true"
                          />
                        )}
                        <span className="relative z-10">{ratio}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Resolution & Style Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-[13px] font-medium text-[#30251F]">
                    Resolution
                  </label>
                  <div className="flex gap-1.5 p-1 rounded-[20px] bg-[#F5E6DC] border border-[#EBD6C8]">
                    {(['1K', '2K'] as const).map((resOpt) => {
                      const supported =
                        capabilities.supportedResolutions.includes(
                          resOpt as any
                        );
                      const isActive = resolution === resOpt;
                      return (
                        <button
                          key={resOpt}
                          type="button"
                          disabled={!supported}
                          onClick={() => setResolution(resOpt)}
                          className={`relative flex-1 min-h-[44px] font-mono text-[13px] font-semibold transition-[border-radius,color] duration-200 cursor-pointer disabled:opacity-40 ${
                            isActive
                              ? 'rounded-full text-[#30251F]'
                              : 'rounded-[14px] text-[#6B5449] hover:text-[#30251F]'
                          }`}
                        >
                          {isActive && (
                            <motion.span
                              layoutId="image-gen-res-pill"
                              transition={M3_SPRINGS.expressiveFastSpatial}
                              className="absolute inset-0 rounded-full bg-[#FFE1D0] border border-[#DF6842]/40 shadow-2xs"
                              aria-hidden="true"
                            />
                          )}
                          <span className="relative z-10">{resOpt}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[13px] font-medium text-[#30251F]">
                    Style Direction
                  </label>
                  <M3Select
                    value={stylePreset}
                    ariaLabel="Image style direction"
                    options={STYLE_PRESETS.map((st) => ({
                      value: st,
                      label: st,
                    }))}
                    onChange={setStylePreset}
                  />
                </div>
              </div>

              {/* Primary Generate / Cancel Action */}
              <div className="pt-2 flex items-center gap-2.5">
                <M3RippleButton
                  type="button"
                  tone="dark"
                  disabled={lifecycleState === 'Generating' || !prompt.trim()}
                  onClick={() => {
                    if (assistedStudioMode) {
                      executeImageGeneration(false);
                      return;
                    }
                    if (!activeProfile) {
                      onOpenModelsManager('image');
                      return;
                    }
                    setPendingPaidRunMode({ isRefine: false });
                  }}
                  className="flex-1 min-h-[46px] px-5 py-2.5 bg-[#F47F55] hover:bg-[#DF6842] disabled:bg-[#F3E6DE] disabled:text-[#7A6459] text-[#30251F] text-[14px] font-semibold inline-flex items-center justify-center gap-2 shadow-[0_3px_10px_rgba(244,127,85,0.24)]"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {lifecycleState === 'Generating'
                      ? 'Generating (Locked)...'
                      : assistedStudioMode
                      ? 'Generate Studio Preview'
                      : 'Generate Image'}
                  </span>
                </M3RippleButton>

                {lifecycleState === 'Generating' && (
                  <M3RippleButton
                    type="button"
                    tone="warm"
                    onClick={handleCancelGeneration}
                    className="min-h-[46px] px-4 py-2.5 bg-[#FBEAE5] text-[#A84436] text-[13px] font-semibold inline-flex items-center gap-1.5"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>Cancel</span>
                  </M3RippleButton>
                )}
              </div>
            </div>

            {/* Layer 2: Model Capabilities Matrix Card */}
            <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-5 space-y-3 shadow-[0_6px_24px_rgba(48,37,31,0.04)]">
              <div className="text-[13px] font-heading font-bold text-[#30251F] flex items-center justify-between">
                <span>Layer 2 · Active Model Capabilities Matrix</span>
                <span className="font-mono text-[11px] uppercase tracking-wider font-bold text-[#783D28]">
                  {activeProfile?.provider || 'unassigned'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-[12px] text-[#7A6459]">
                <div className="p-3 rounded-[16px] bg-[#FFF8F3] border border-[#EBD6C8]">
                  <span className="block text-[11px] text-[#7A6459]">
                    Reference Input
                  </span>
                  <span className="font-semibold text-[#30251F]">
                    {capabilities.supportsReferenceImage
                      ? 'Supported (PNG/JPEG/WebP)'
                      : 'Text-Only'}
                  </span>
                </div>
                <div className="p-3 rounded-[16px] bg-[#FFF8F3] border border-[#EBD6C8]">
                  <span className="block text-[11px] text-[#7A6459]">
                    Allowed Output MIME
                  </span>
                  <span className="font-mono text-[12px] text-[#30251F]">
                    png · jpeg · webp
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column (7 cols): Layer 3 Preview Canvas + Refine Bar + Layer 4 Gallery */}
          <div className="lg:col-span-7 space-y-5">
            <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-5 sm:p-6 space-y-4 shadow-[0_6px_24px_rgba(48,37,31,0.04)]">
              <div className="flex items-center justify-between border-b border-[#F0DED2] pb-3">
                <div>
                  <h2 className="font-heading font-bold text-[16px] text-[#30251F]">
                    Preview Canvas &amp; Multi-Part Inspector
                  </h2>
                  <p className="text-[13px] text-[#7A6459]">{statusMessage}</p>
                </div>
                <div className="flex items-center gap-2">
                  {selectedAsset && (
                    <ReportFlagButton
                      workspace="image_gen"
                      provider={activeProfile?.provider}
                      model={selectedAsset.modelId}
                      excerpt={
                        selectedAsset.textCommentary ||
                        `[Generated Image] Prompt: ${selectedAsset.prompt}`
                      }
                      onHideReply={() => {
                        setGallery((prev) =>
                          prev.filter((a) => a.id !== selectedAsset.id)
                        );
                        setSelectedAssetId(null);
                      }}
                    />
                  )}
                  {selectedAsset?.objectUrl && (
                    <a
                      href={selectedAsset.objectUrl}
                      download={`pebble-image-${selectedAsset.id}.png`}
                      className="min-h-[44px] px-3.5 py-2 rounded-[12px] bg-[#FFF0E5] hover:bg-[#FFE1D0] text-[#783D28] text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Download className="w-4 h-4" />
                      <span>Download Image</span>
                    </a>
                  )}
                </div>
              </div>

              {/* Main Visual Canvas */}
              {isGeneratingOrRefining ? (
                isImageGenerationTimedOut ? (
                  <ActionableErrorCard
                    rawErrorMessage="Timed out waiting for image generation (>12s). Check your network or retry."
                    modelCustomName={activeProfile?.customName || 'Image Model'}
                    modelId={activeProfile?.modelId}
                    availableProfiles={effectiveProfiles}
                    activeProfileId={activeProfile?.id}
                    onRetry={() => {
                      resetImageTimeout();
                      abortControllerRef.current?.abort();
                      setLifecycleState('Ready');
                    }}
                    onOpenModelsManager={() => handleOpenModels('image')}
                    onSwitchModel={handleSelectModel}
                  />
                ) : (
                  <SkeletonRegion
                    label="image generation canvas"
                    className="space-y-3"
                  >
                    <div
                      className={`w-full max-w-[440px] mx-auto rounded-[16px] overflow-hidden border border-[#F0DED2] relative ${
                        aspectRatio === '16:9'
                          ? 'aspect-video'
                          : aspectRatio === '9:16'
                          ? 'aspect-[9/16] max-w-[260px]'
                          : aspectRatio === '4:3'
                          ? 'aspect-[4/3]'
                          : 'aspect-square'
                      }`}
                    >
                      <Skeleton w="w-full" h="h-full" radius={16} />
                    </div>
                    <div className="flex items-center justify-between gap-2 px-1">
                      <span className="font-mono text-[12px] text-[#7A6459]">
                        Generating ({aspectRatio} · {resolution})...
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          abortControllerRef.current?.abort();
                          setLifecycleState('Cancelled');
                          setStatusMessage('Image generation cancelled by user.');
                        }}
                        className="min-h-[36px] px-3 py-1.5 rounded-[10px] bg-[#FBEAE5] text-[#A84436] text-[12px] font-semibold cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </SkeletonRegion>
                )
              ) : selectedAsset ? (
                <div className="space-y-4">
                  {selectedAsset.objectUrl ? (
                    <div className="rounded-[16px] bg-[#FFF8F3] border border-[#F0DED2] p-4 flex items-center justify-center">
                      {/* eslint-disable-next-line @next/next/no-img-element -- Local blob URL rendered directly in browser */}
                      <img
                        src={selectedAsset.objectUrl}
                        alt={selectedAsset.prompt}
                        className="max-h-[420px] rounded-[12px] object-contain shadow-sm"
                      />
                    </div>
                  ) : (
                    <div className="p-4 rounded-[16px] bg-[#FFF0E5] border border-[#F0DED2] space-y-2">
                      <div className="text-[12px] font-semibold text-[#783D28]">
                        Partial Response (Text / Prompt Specification Returned)
                      </div>
                      <SanitizedMarkdownRenderer
                        content={selectedAsset.textCommentary || ''}
                      />
                    </div>
                  )}

                  {/* Refine Image Follow-Up Bar */}
                  <div className="p-3.5 rounded-[16px] bg-[#FFF8F3] border border-[#F0DED2] space-y-2">
                    <label className="block text-[13px] font-semibold text-[#30251F]">
                      Refine Image (Follow-up Iteration Preserving Context)
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={refineInstruction}
                        onChange={(e) => setRefineInstruction(e.target.value)}
                        placeholder="e.g., Warm up the golden hour shadows and add ceramic texture..."
                        className="flex-1 min-h-[44px] px-3.5 rounded-[12px] bg-[#FFFFFF] border border-[#F0DED2] text-[14px] text-[#30251F] focus:outline-none focus:ring-2 focus:ring-[#F47F55]"
                      />
                      <M3RippleButton
                        type="button"
                        tone="dark"
                        disabled={
                          isGeneratingOrRefining || !refineInstruction.trim()
                        }
                        onClick={() => {
                          if (!activeProfile) {
                            onOpenModelsManager();
                            return;
                          }
                          setPendingPaidRunMode({ isRefine: true });
                        }}
                        className="min-h-[44px] px-5 bg-[#F47F55] hover:bg-[#DF6842] disabled:bg-[#F3E6DE] text-[#30251F] text-[13px] font-semibold inline-flex items-center gap-1.5 shadow-xs"
                      >
                        <Wand2 className="w-4 h-4" />
                        <span>Refine</span>
                      </M3RippleButton>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="py-16 px-4 rounded-[22px] bg-[#FFF8F3] border border-[#EBD6C8] text-center space-y-2">
                  <ImageIcon className="w-8 h-8 text-[#7A6459] mx-auto" />
                  <p className="font-heading font-semibold text-[15px] text-[#30251F]">
                    Canvas Ready
                  </p>
                  <p className="text-[13px] text-[#7A6459] max-w-md mx-auto">
                    Enter a scene description on the left or upload a reference image to test multi-part image generation with your connected model.
                  </p>
                </div>
              )}
            </div>

            {/* Layer 4: Session Asset Gallery */}
            {gallery.length > 0 && (
              <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-5 sm:p-6 space-y-3 shadow-[0_6px_24px_rgba(48,37,31,0.04)]">
                <h3 className="font-heading font-bold text-[15px] text-[#30251F]">
                  Layer 4 · Session Asset &amp; Prompt History ({gallery.length})
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {gallery.map((asset) => (
                    <button
                      key={asset.id}
                      type="button"
                      onClick={() => setSelectedAssetId(asset.id)}
                      className={`p-3 rounded-[14px] border text-left transition-all cursor-pointer ${
                        selectedAsset?.id === asset.id
                          ? 'bg-[#FFF0E5] border-[#F47F55]'
                          : 'bg-[#FFF8F3] border-[#F0DED2] hover:bg-[#FFF0E5]'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] font-mono text-[#7A6459] mb-1">
                        <span>
                          {asset.aspectRatio} · {asset.resolution}
                        </span>
                        <span>{asset.lifecycleState}</span>
                      </div>
                      <p className="text-[13px] font-medium text-[#30251F] line-clamp-2">
                        {asset.prompt}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
