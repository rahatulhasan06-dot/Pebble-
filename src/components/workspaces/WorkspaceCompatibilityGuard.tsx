'use client';

import React from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  Sparkles,
  KeyRound,
  ArrowRightLeft,
  CheckCircle2,
} from 'lucide-react';
import {
  UserModelProfile,
  WorkspaceId,
  ModelModality,
} from '@/lib/types';
import { M3_SPRINGS } from '@/lib/m3-motion';
import { M3RippleButton } from '@/components/m3/M3ExpressivePrimitives';

export interface WorkspaceModalityRequirement {
  workspaceId: WorkspaceId;
  requiredModality: ModelModality;
  modalityLabel: string;
  compatibleExamples: string;
  assistedStudioDescription: string;
}

export const WORKSPACE_MODALITY_REQUIREMENTS: Partial<
  Record<WorkspaceId, WorkspaceModalityRequirement>
> = {
  'image-gen': {
    workspaceId: 'image-gen',
    requiredModality: 'image',
    modalityLabel: 'Native Image Generation (Inline Base64 / Images API)',
    compatibleExamples:
      'gemini-2.5-flash-image, imagen-3.0-generate-002, dall-e-3, gpt-image-1',
    assistedStudioDescription:
      'Assisted Studio Mode: Uses your active text LLM to craft a local SVG wireframe preview and art-direction specification.',
  },
  'video-gen': {
    workspaceId: 'video-gen',
    requiredModality: 'video',
    modalityLabel: 'Asynchronous Video Generation (Veo 2 / Veo 3 Pipeline)',
    compatibleExamples: 'veo-2.0-generate-001, veo-3.0-generate-001',
    assistedStudioDescription:
      'Assisted Studio Mode: Uses your active text LLM to produce a local frame-by-frame Director Storyboard preview.',
  },
  'voice-gen': {
    workspaceId: 'voice-gen',
    requiredModality: 'voice',
    modalityLabel: 'Native Speech & Audio Synthesis (TTS Model Required)',
    compatibleExamples: 'gemini-2.5-flash-preview-tts, tts-1, tts-1-hd, gpt-4o-mini-tts',
    assistedStudioDescription:
      'Assisted Studio Mode: Uses your active text LLM to generate a local SSML script preview and browser speech preview.',
  },
  'web-research': {
    workspaceId: 'web-research',
    requiredModality: 'grounding',
    modalityLabel: 'Live Web Search Grounding (Google Search Tool)',
    compatibleExamples: 'gemini-2.5-flash, gemini-2.5-pro',
    assistedStudioDescription:
      'Assisted Studio Mode: Synthesizes a local structured research preview from model knowledge with explicit verification checklists.',
  },
};

export function getModelModalities(
  profile: UserModelProfile | null | undefined
): ModelModality[] {
  if (!profile) return [];

  const modalities = new Set<ModelModality>(['text']);

  if (Array.isArray(profile.modalityOverrides)) {
    for (const override of profile.modalityOverrides) {
      modalities.add(override);
    }
  }

  const lowerId = (profile.modelId || '').trim().toLowerCase();
  const lowerUrl = (profile.endpointUrl || '').trim().toLowerCase();

  if (lowerId.includes('veo')) {
    modalities.add('video');
  }

  if (lowerId.includes('tts') || lowerUrl.includes('/audio/speech')) {
    modalities.add('voice');
  }

  if (
    profile.provider === 'gemini' ||
    profile.apiFormat === 'gemini' ||
    lowerUrl.includes('generativelanguage.googleapis.com')
  ) {
    if (
      lowerId.includes('imagen') ||
      lowerId.includes('image') ||
      lowerId.includes('gemini-2.0-flash-exp')
    ) {
      modalities.add('image');
    }
    if (lowerId.startsWith('gemini')) {
      modalities.add('grounding');
    }
  } else if (profile.provider === 'openai') {
    if (
      lowerId.includes('dall-e') ||
      lowerId.includes('gpt-image') ||
      lowerUrl.includes('/images/generations')
    ) {
      modalities.add('image');
    }
  } else if (profile.provider === 'openrouter') {
    if (
      lowerId.includes('flux') ||
      lowerId.includes('stable-diffusion') ||
      lowerId.includes('dall-e') ||
      lowerId.includes('imagen')
    ) {
      modalities.add('image');
    }
  } else {
    if (
      lowerId.includes('dall-e') ||
      lowerId.includes('gpt-image') ||
      lowerId.includes('imagen') ||
      lowerId.includes('flux') ||
      lowerId.includes('stable-diffusion') ||
      lowerUrl.includes('/images/generations')
    ) {
      modalities.add('image');
    }
    if (lowerId.includes('sonar') && lowerUrl.includes('perplexity.ai')) {
      modalities.add('grounding');
    }
  }

  return Array.from(modalities);
}

function normalizeCompatWorkspaceId(rawId: string): WorkspaceId {
  if (rawId === 'image_gen') return 'image-gen';
  if (rawId === 'video_gen') return 'video-gen';
  if (rawId === 'voice_gen') return 'voice-gen';
  if (rawId === 'web_search') return 'web-research';
  return rawId as WorkspaceId;
}

export function doesModelSupportWorkspace(
  profile: UserModelProfile | null | undefined,
  workspaceId: WorkspaceId | string
): boolean {
  const normId = normalizeCompatWorkspaceId(String(workspaceId));
  const req = WORKSPACE_MODALITY_REQUIREMENTS[normId];
  if (!req) return true;
  if (!profile) return false;
  const supported = getModelModalities(profile);
  return supported.includes(req.requiredModality);
}

export function WorkspaceCompatibilityGuard({
  workspaceId,
  activeProfile,
  profiles = [],
  allProfiles,
  assistedStudioEnabled,
  assistedStudioMode,
  isAssistedStudioActive,
  onSelectModel,
  onSelectActiveModel,
  onOpenModelsManager,
  onOpenModelsManagerWithModality,
  onOpenConnectKey,
  onToggleAssistedStudio,
  onEnableAssistedStudioMode,
  onDisableAssistedStudioMode,
}: {
  workspaceId: WorkspaceId | string;
  activeProfile: UserModelProfile | null;
  profiles?: UserModelProfile[];
  allProfiles?: UserModelProfile[];
  assistedStudioEnabled?: boolean;
  assistedStudioMode?: boolean;
  isAssistedStudioActive?: boolean;
  onSelectModel?: (profileId: string) => void;
  onSelectActiveModel?: (profileId: string) => void;
  onOpenModelsManager?: (presetModality?: ModelModality) => void;
  onOpenModelsManagerWithModality?: (presetModality: ModelModality) => void;
  onOpenConnectKey?: (presetModality?: ModelModality) => void;
  onToggleAssistedStudio?: (enabled: boolean) => void;
  onEnableAssistedStudioMode?: () => void;
  onDisableAssistedStudioMode?: () => void;
}) {
  const normId = normalizeCompatWorkspaceId(String(workspaceId));
  const req = WORKSPACE_MODALITY_REQUIREMENTS[normId];
  if (!req) return null;

  const isCompatible = doesModelSupportWorkspace(activeProfile, normId);
  if (isCompatible) return null;

  const effectiveProfiles = allProfiles || profiles || [];

  const isAssistedActive = Boolean(
    isAssistedStudioActive ?? assistedStudioEnabled ?? assistedStudioMode ?? false
  );
  const handleSelectModel = (id: string) => {
    onSelectModel?.(id);
    onSelectActiveModel?.(id);
  };
  const handleOpenConnectKey = (modality: ModelModality) => {
    if (onOpenConnectKey) {
      onOpenConnectKey(modality);
    } else if (onOpenModelsManagerWithModality) {
      onOpenModelsManagerWithModality(modality);
    } else {
      onOpenModelsManager?.(modality);
    }
  };
  const handleSetAssisted = (enabled: boolean) => {
    onToggleAssistedStudio?.(enabled);
    if (enabled) {
      onEnableAssistedStudioMode?.();
    } else {
      onDisableAssistedStudioMode?.();
    }
  };

  const compatibleSavedModels = effectiveProfiles.filter((p) =>
    doesModelSupportWorkspace(p, normId)
  );

  if (isAssistedActive) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={M3_SPRINGS.expressiveDefaultSpatial}
        className="mb-4 rounded-[24px] border border-[#DF6842]/45 bg-[#FFF2E9] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shadow-xs"
      >
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-[10px] bg-[#FFE1D0] text-[#783D28] flex items-center justify-center shrink-0 mt-0.5">
            <Sparkles className="w-4 h-4 text-[#DF6842]" />
          </div>
          <div className="text-[13px] text-[#30251F]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-heading font-bold text-[#783D28]">
                Assisted Studio Mode Active
              </span>
              <span className="font-mono text-[11px] uppercase tracking-wider font-semibold text-[#783D28]">
                · Preview: not generated by the model
              </span>
            </div>
            <p className="mt-0.5 text-[12px] text-[#7A6459]">
              {req.assistedStudioDescription} Outputs in this mode are local previews only, have no download button, and are never saved to your asset gallery or IndexedDB.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {compatibleSavedModels.length > 0 && (
            <M3RippleButton
              type="button"
              tone="dark"
              onClick={() => {
                handleSelectModel(compatibleSavedModels[0].id);
                handleSetAssisted(false);
              }}
              className="min-h-[44px] px-4 py-1.5 rounded-[10px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[12px] font-semibold shadow-xs"
            >
              Switch to {compatibleSavedModels[0].customName}
            </M3RippleButton>
          )}
          <M3RippleButton
            type="button"
            tone="warm"
            onClick={() => handleOpenConnectKey(req.requiredModality)}
            className="min-h-[44px] px-4 py-1.5 rounded-[10px] bg-[#FFFFFF] border border-[#EBD6C8] text-[#30251F] text-[12px] font-semibold hover:bg-[#FCECE1]"
          >
            Connect a New Key
          </M3RippleButton>
          <M3RippleButton
            type="button"
            tone="warm"
            onClick={() => handleSetAssisted(false)}
            className="min-h-[44px] px-3.5 py-1.5 rounded-[10px] text-[#7A6459] hover:text-[#30251F] hover:bg-[#FCECE1] text-[12px] font-semibold"
          >
            Exit Preview Mode
          </M3RippleButton>
        </div>
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={M3_SPRINGS.expressiveDefaultSpatial}
      className="mb-5 rounded-[28px] border border-[#DF6842]/45 bg-[#FFF2E9] p-5 sm:p-6 shadow-xs space-y-4"
    >
      <div className="flex items-start gap-3.5">
        <div className="w-11 h-11 rounded-[12px] bg-[#FFE1D0] flex items-center justify-center shrink-0">
          <AlertTriangle className="w-5 h-5 text-[#783D28]" />
        </div>
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#783D28]">
              Modality Compatibility Guard
            </span>
            <span className="font-mono text-[12px] text-[#7A6459]">
              · Required: {req.modalityLabel}
            </span>
          </div>
          <h3 className="font-heading font-extrabold text-[17px] tracking-[-0.015em] text-[#30251F]">
            {activeProfile
              ? `Your active model "${activeProfile.customName}" (${activeProfile.modelId}) does not natively support ${req.modalityLabel}.`
              : `No model connected for ${req.modalityLabel}.`}
          </h3>
          <p className="text-[13px] text-[#7A6459]">
            Compatible models include:{' '}
            <code className="font-mono text-[12px] bg-[#FFFFFF] px-2 py-0.5 rounded-[8px] border border-[#EBD6C8] text-[#30251F]">
              {req.compatibleExamples}
            </code>
          </p>
        </div>
      </div>

      {/* 3 Explicit Resolution Options */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 pt-1">
        {/* Option 1: Switch to a compatible saved model */}
        <div className="p-4 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] flex flex-col justify-between space-y-3">
          <div>
            <div className="flex items-center gap-1.5 text-[13px] font-heading font-bold text-[#30251F]">
              <ArrowRightLeft className="w-3.5 h-3.5 text-[#DF6842]" />
              <span>1. Switch Compatible Model</span>
            </div>
            <p className="text-[12px] text-[#7A6459] mt-1">
              {compatibleSavedModels.length > 0
                ? `Select one of your ${compatibleSavedModels.length} compatible saved model(s):`
                : 'No compatible model profiles saved in your vault yet.'}
            </p>
          </div>
          {compatibleSavedModels.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {compatibleSavedModels.map((m) => (
                <M3RippleButton
                  key={m.id}
                  type="button"
                  tone="warm"
                  onClick={() => handleSelectModel(m.id)}
                  className="min-h-[44px] px-3.5 py-1.5 rounded-[10px] bg-[#FFF2E9] hover:bg-[#FFE1D0] text-[#783D28] text-[12px] font-semibold"
                >
                  Use {m.customName} ({m.modelId})
                </M3RippleButton>
              ))}
            </div>
          ) : (
            <span className="text-[11px] font-mono text-[#7A6459]">
              None available in vault
            </span>
          )}
        </div>

        {/* Option 2: Connect a new key */}
        <div className="p-4 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] flex flex-col justify-between space-y-3">
          <div>
            <div className="flex items-center gap-1.5 text-[13px] font-heading font-bold text-[#30251F]">
              <KeyRound className="w-3.5 h-3.5 text-[#DF6842]" />
              <span>2. Connect a New Key</span>
            </div>
            <p className="text-[12px] text-[#7A6459] mt-1">
              Add a dedicated API key or custom model profile pre-configured for this workspace&apos;s modality.
            </p>
          </div>
          <M3RippleButton
            type="button"
            tone="dark"
            onClick={() => handleOpenConnectKey(req.requiredModality)}
            className="w-full min-h-[44px] py-2 px-4 rounded-[10px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[12px] font-semibold shadow-xs"
          >
            Connect a New Key →
          </M3RippleButton>
        </div>

        {/* Option 3: Enable Assisted Studio Mode */}
        <div className="p-4 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] flex flex-col justify-between space-y-3">
          <div>
            <div className="flex items-center gap-1.5 text-[13px] font-heading font-bold text-[#30251F]">
              <Sparkles className="w-3.5 h-3.5 text-[#DF6842]" />
              <span>3. Assisted Studio Mode</span>
            </div>
            <p className="text-[12px] text-[#7A6459] mt-1">
              {req.assistedStudioDescription}
            </p>
          </div>
          <M3RippleButton
            type="button"
            tone="warm"
            onClick={() => handleSetAssisted(true)}
            className="w-full min-h-[44px] py-2 px-4 rounded-[10px] bg-[#FFF2E9] hover:bg-[#FFE1D0] text-[#783D28] border border-[#EBD6C8] text-[12px] font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Enable Assisted Studio Mode</span>
          </M3RippleButton>
        </div>
      </div>
    </motion.div>
  );
}
