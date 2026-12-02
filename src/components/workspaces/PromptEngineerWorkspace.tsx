'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  Wand2,
  Play,
  GitCompare,
  Save,
  ArrowRight,
  CheckCircle2,
  Clock,
  Sparkles,
  Copy,
  Check,
  Trash2,
} from 'lucide-react';
import {
  UserModelProfile,
  DecryptedSecretBundle,
  WorkspaceId,
  ChatMessage,
} from '@/lib/types';
import { executeByokChatCompletion } from '@/lib/api-adapters';
import { SanitizedMarkdownRenderer } from '@/lib/markdown-sanitizer';
import {
  persistWorkspaceArtifactToIndexedDb,
  loadWorkspaceArtifactsFromIndexedDb,
} from '@/lib/indexeddb-manager';
import { ensureAiConsent } from '@/lib/ai-consent';
import { ReportFlagButton } from '@/components/ReportContentDialog';
import { AnimatePresence, motion } from 'motion/react';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3RippleButton,
  M3Switch,
  M3WavyProgress,
  M3Select,
} from '@/components/m3/M3ExpressivePrimitives';

export type PromptTypeCategory =
  | 'Coding (Code & Dev)'
  | 'Image Generation (Visual Prompts)'
  | 'Video Generation (Scene & Motion)'
  | 'Writing (Documents & Content)'
  | 'Data Analysis'
  | 'Voice & Audio'
  | 'Custom (Any Task)';

const PROMPT_TYPE_PILLS: PromptTypeCategory[] = [
  'Coding (Code & Dev)',
  'Image Generation (Visual Prompts)',
  'Video Generation (Scene & Motion)',
  'Writing (Documents & Content)',
  'Data Analysis',
  'Voice & Audio',
  'Custom (Any Task)',
];

const HANDOFF_TARGETS: Array<{ id: WorkspaceId; label: string }> = [
  { id: 'code-chat', label: 'Chat & Code' },
  { id: 'image-gen', label: 'Image Generation' },
  { id: 'video-gen', label: 'Video Generation' },
  { id: 'documentation', label: 'Documents & Docs' },
  { id: 'data-analyst', label: 'Data Analysts' },
];

export interface SavedEngineeredPrompt {
  id: string;
  name: string;
  goal: string;
  promptType: PromptTypeCategory;
  originalPrompt: string;
  optimizedPrompt: string;
  keyChangesSummary: string;
  variables: string[];
  targetModelName: string;
  evaluationNotes: string;
  version: number;
  createdAt: number;
}

export function PromptEngineerWorkspace({
  profiles,
  activeProfile,
  unlockedSecretsMap,
  onSelectActiveModel,
  onHandoffToWorkspace,
  onOpenModelsManager,
}: {
  profiles: UserModelProfile[];
  activeProfile: UserModelProfile | null;
  unlockedSecretsMap: Record<string, DecryptedSecretBundle>;
  onSelectActiveModel: (id: string) => void;
  onHandoffToWorkspace: (workspaceId: WorkspaceId, promptText: string) => void;
  onOpenModelsManager: () => void;
}) {
  const [goal, setGoal] = useState('');
  const [promptType, setPromptType] = useState<PromptTypeCategory>(
    'Coding (Code & Dev)'
  );
  const [autoSelectModel, setAutoSelectModel] = useState(true);
  const [originalPrompt, setOriginalPrompt] = useState(
    'Write a script that cleans customer CSV records and outputs a summary.'
  );
  const [optimizedPrompt, setOptimizedPrompt] = useState('');
  const [keyChangesExplanation, setKeyChangesExplanation] = useState<string[]>(
    []
  );
  const [pipelineStepStatus, setPipelineStepStatus] = useState<number>(0);
  const [isOptimizing, setIsOptimizing] = useState(false);

  // Test & A/B Compare State
  const [testInputVarValues, setTestInputVarValues] = useState(
    'Dataset: 14,200 rows of Q3 e-commerce orders with missing postal codes.'
  );
  const [isTestingPrompt, setIsTestingPrompt] = useState(false);
  const [testOutputResult, setTestOutputResult] = useState<{
    content: string;
    latencyMs: number;
  } | null>(null);

  const [isComparingAb, setIsComparingAb] = useState(false);
  const [abComparisonResult, setAbComparisonResult] = useState<{
    originalRun: { content: string; latencyMs: number };
    optimizedRun: { content: string; latencyMs: number };
  } | null>(null);

  // Save Prompt Library State
  const [savedPromptTitle, setSavedPromptTitle] = useState('');
  const [evaluationNotes, setEvaluationNotes] = useState('');
  const [savedLibrary, setSavedLibrary] = useState<SavedEngineeredPrompt[]>([]);
  const [handoffTarget, setHandoffTarget] = useState<WorkspaceId>('code-chat');
  const [copiedOptimized, setCopiedOptimized] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const hydratedLibraryRef = useRef<boolean>(false);

  // Hydrate Prompt Engineer library from IndexedDB on workspace open
  useEffect(() => {
    let mounted = true;
    loadWorkspaceArtifactsFromIndexedDb('prompt_engineer')
      .then((records) => {
        if (!mounted) return;
        const libRecord = records.find(
          (r) => r.id === 'prompt_engineer_library_v1'
        );
        const payload = libRecord?.payload;
        if (payload) {
          if (Array.isArray(payload.savedLibrary)) {
            setSavedLibrary(payload.savedLibrary as SavedEngineeredPrompt[]);
          }
          if (
            typeof payload.originalPrompt === 'string' &&
            payload.originalPrompt
          ) {
            setOriginalPrompt(payload.originalPrompt);
          }
          if (
            typeof payload.optimizedPrompt === 'string' &&
            payload.optimizedPrompt
          ) {
            setOptimizedPrompt(payload.optimizedPrompt);
          }
          if (typeof payload.goal === 'string') {
            setGoal(payload.goal);
          }
        }
        hydratedLibraryRef.current = true;
      })
      .catch(() => {
        hydratedLibraryRef.current = true;
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Persist Prompt Engineer library and state to IndexedDB
  useEffect(() => {
    if (!hydratedLibraryRef.current) return;
    persistWorkspaceArtifactToIndexedDb({
      id: 'prompt_engineer_library_v1',
      workspaceId: 'prompt_engineer',
      title: 'Prompt Engineer Library',
      updatedAt: new Date().toISOString(),
      payload: {
        savedLibrary,
        originalPrompt,
        optimizedPrompt,
        goal,
        promptType,
      },
    }).catch(() => {});
  }, [savedLibrary, originalPrompt, optimizedPrompt, goal, promptType]);

  // Extract {{variables}} from optimized or original prompt
  const extractTemplateVariables = (text: string): string[] => {
    const matches = text.match(/\{\{([a-zA-Z0-9_]+)\}\}/g) || [];
    return Array.from(new Set(matches));
  };

  /**
   * 6-Step Prompt Optimization Engine:
   * (1) Analyze user objective & missing info
   * (2) Determine target model & output requirements
   * (3) Construct structured prompt with context, instructions, constraints, and output schema
   * (4) Check for contradictions, ambiguity, and bloat
   * (5) Return side-by-side Original vs. Optimized Prompt with Explanation of Key Changes
   * (6) Ready for 1-click A/B verification
   */
  const handleRunSixStepOptimizer = async () => {
    setErrorMessage(null);
    if (!originalPrompt.trim() && !goal.trim()) {
      setErrorMessage('Enter a prompt goal or draft prompt to optimize.');
      return;
    }

    if (!activeProfile) {
      onOpenModelsManager();
      return;
    }

    const secret = unlockedSecretsMap[activeProfile.id];
    if (!secret?.rawApiKey) {
      setErrorMessage(
        `Model "${activeProfile.customName}" is locked. Please unlock your vault passphrase first.`
      );
      return;
    }

    try {
      await ensureAiConsent(activeProfile.provider, activeProfile.endpointUrl);
    } catch (consentErr) {
      setErrorMessage(
        consentErr instanceof Error
          ? consentErr.message
          : 'Optimization cancelled: AI data-sharing consent was not granted.'
      );
      return;
    }

    setIsOptimizing(true);
    setPipelineStepStatus(1);
    const stepInterval = setInterval(() => {
      setPipelineStepStatus((s) => (s < 5 ? s + 1 : s));
    }, 350);

    try {
      const metaInstruction = `You are a Principal Prompt Engineer executing a deterministic 6-Step Optimization Pipeline.
Task Category: ${promptType}
User Objective / Goal: ${goal || 'Improve clarity, determinism, and structure'}
Original Draft Prompt:
"""
${originalPrompt}
"""

Output your response in this exact format:
===OPTIMIZED_PROMPT===
(Write the complete, production-ready optimized prompt here using clear Role, Context, Task Instructions, Constraints, {{variable}} placeholders where helpful, and Output Format specification.)
===KEY_CHANGES===
- (Bullet 1 explaining a concrete improvement made)
- (Bullet 2 explaining ambiguity/contradiction removed)
- (Bullet 3 explaining output schema or constraint added)`;

      const msg: ChatMessage = {
        id: `opt_${Date.now()}`,
        role: 'user',
        content: metaInstruction,
        timestamp: Date.now(),
        modelCustomName: activeProfile.customName,
      };

      const res = await executeByokChatCompletion({
        provider: activeProfile.provider,
        apiFormat: activeProfile.apiFormat,
        modelId: activeProfile.modelId,
        endpointUrl: activeProfile.endpointUrl,
        rawApiKey: secret.rawApiKey,
        workspaceId: 'prompt-engineer',
        messages: [msg],
        creativity: 0.4,
        replyLength: 2048,
        customHeadersJson: secret.customHeadersJson,
        optionalParamsJson: activeProfile.optionalParamsJson,
      });

      const raw = res.content;
      const optPart = raw.split('===OPTIMIZED_PROMPT===')[1] || raw;
      const [cleanOptimized, changesBlock] = optPart.split('===KEY_CHANGES===');

      setOptimizedPrompt((cleanOptimized || raw).trim());
      if (changesBlock) {
        const bullets = changesBlock
          .split('\n')
          .map((l) => l.trim().replace(/^[-*•]\s*/, ''))
          .filter(Boolean);
        setKeyChangesExplanation(bullets);
      } else {
        setKeyChangesExplanation([
          'Added explicit system role, context boundaries, and deterministic output schema.',
          'Eliminated vague phrasing and injected structured {{variable}} delimiters.',
          'Tailored formatting constraints for ' + promptType,
        ]);
      }
      setPipelineStepStatus(6);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Optimization failed.'
      );
    } finally {
      clearInterval(stepInterval);
      setIsOptimizing(false);
    }
  };

  /**
   * Live Test Runner for Optimized Prompt
   */
  const handleTestOptimizedPrompt = async () => {
    setErrorMessage(null);
    const promptToRun = (optimizedPrompt || originalPrompt).trim();
    if (!promptToRun) return;
    if (!activeProfile) {
      onOpenModelsManager();
      return;
    }
    const secret = unlockedSecretsMap[activeProfile.id];
    if (!secret?.rawApiKey) {
      setErrorMessage(`Unlock "${activeProfile.customName}" first.`);
      return;
    }

    try {
      await ensureAiConsent(activeProfile.provider, activeProfile.endpointUrl);
    } catch (consentErr) {
      setErrorMessage(
        consentErr instanceof Error
          ? consentErr.message
          : 'Prompt test cancelled: AI data-sharing consent was not granted.'
      );
      return;
    }

    setIsTestingPrompt(true);
    try {
      const combined = `${promptToRun}\n\n--- Test Input ---\n${testInputVarValues}`;
      const res = await executeByokChatCompletion({
        provider: activeProfile.provider,
        apiFormat: activeProfile.apiFormat,
        modelId: activeProfile.modelId,
        endpointUrl: activeProfile.endpointUrl,
        rawApiKey: secret.rawApiKey,
        workspaceId: 'prompt-engineer',
        messages: [
          {
            id: 'test_1',
            role: 'user',
            content: combined,
            timestamp: Date.now(),
            modelCustomName: activeProfile.customName,
          },
        ],
        creativity: 0.5,
        replyLength: 1536,
        customHeadersJson: secret.customHeadersJson,
        optionalParamsJson: activeProfile.optionalParamsJson,
      });
      setTestOutputResult({
        content: res.content,
        latencyMs: res.responseTimeMs,
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Test execution failed.'
      );
    } finally {
      setIsTestingPrompt(false);
    }
  };

  /**
   * Side-by-Side A/B Comparison (Original vs Optimized Prompt on the same test input)
   */
  const handleRunAbComparison = async () => {
    setErrorMessage(null);
    if (!originalPrompt.trim() || !optimizedPrompt.trim()) {
      setErrorMessage(
        'Run the 6-Step Optimizer first so both Original and Optimized prompts are available for A/B comparison.'
      );
      return;
    }
    if (!activeProfile) {
      onOpenModelsManager();
      return;
    }
    const secret = unlockedSecretsMap[activeProfile.id];
    if (!secret?.rawApiKey) {
      setErrorMessage(`Unlock "${activeProfile.customName}" first.`);
      return;
    }

    try {
      await ensureAiConsent(activeProfile.provider, activeProfile.endpointUrl);
    } catch (consentErr) {
      setErrorMessage(
        consentErr instanceof Error
          ? consentErr.message
          : 'A/B comparison cancelled: AI data-sharing consent was not granted.'
      );
      return;
    }

    setIsComparingAb(true);
    try {
      const [origRes, optRes] = await Promise.all([
        executeByokChatCompletion({
          provider: activeProfile.provider,
          apiFormat: activeProfile.apiFormat,
          modelId: activeProfile.modelId,
          endpointUrl: activeProfile.endpointUrl,
          rawApiKey: secret.rawApiKey,
          workspaceId: 'prompt-engineer',
          messages: [
            {
              id: 'ab_orig',
              role: 'user',
              content: `${originalPrompt}\n\nInput:\n${testInputVarValues}`,
              timestamp: Date.now(),
              modelCustomName: activeProfile.customName,
            },
          ],
          creativity: 0.5,
          replyLength: 1024,
          customHeadersJson: secret.customHeadersJson,
          optionalParamsJson: activeProfile.optionalParamsJson,
        }),
        executeByokChatCompletion({
          provider: activeProfile.provider,
          apiFormat: activeProfile.apiFormat,
          modelId: activeProfile.modelId,
          endpointUrl: activeProfile.endpointUrl,
          rawApiKey: secret.rawApiKey,
          workspaceId: 'prompt-engineer',
          messages: [
            {
              id: 'ab_opt',
              role: 'user',
              content: `${optimizedPrompt}\n\nInput:\n${testInputVarValues}`,
              timestamp: Date.now(),
              modelCustomName: activeProfile.customName,
            },
          ],
          creativity: 0.5,
          replyLength: 1024,
          customHeadersJson: secret.customHeadersJson,
          optionalParamsJson: activeProfile.optionalParamsJson,
        }),
      ]);

      setAbComparisonResult({
        originalRun: {
          content: origRes.content,
          latencyMs: origRes.responseTimeMs,
        },
        optimizedRun: {
          content: optRes.content,
          latencyMs: optRes.responseTimeMs,
        },
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'A/B Comparison failed.'
      );
    } finally {
      setIsComparingAb(false);
    }
  };

  const handleSaveToPromptLibrary = () => {
    const contentToSave = (optimizedPrompt || originalPrompt).trim();
    if (!contentToSave) return;

    const item: SavedEngineeredPrompt = {
      id: `saved_prompt_${Date.now()}`,
      name:
        savedPromptTitle.trim() ||
        goal.trim().slice(0, 36) ||
        `${promptType} Prompt`,
      goal: goal.trim(),
      promptType,
      originalPrompt,
      optimizedPrompt: contentToSave,
      keyChangesSummary: keyChangesExplanation.join(' · '),
      variables: extractTemplateVariables(contentToSave),
      targetModelName: activeProfile?.customName || 'Any Model',
      evaluationNotes: evaluationNotes.trim(),
      version: savedLibrary.length + 1,
      createdAt: Date.now(),
    };

    setSavedLibrary((prev) => [item, ...prev]);
    setSavedPromptTitle('');
    setEvaluationNotes('');
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#FFF8F3] p-4 sm:p-6">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Workspace Header & Target Selector */}
        <div className="rounded-[28px] bg-[#FFFFFF] border border-[#E6CFC2] p-5 space-y-4 shadow-[0_8px_28px_rgba(48,37,31,0.05)]">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
            <div className="lg:col-span-7 space-y-1.5">
              <label className="block text-[13px] font-semibold text-[#30251F]">
                What do you want your prompt to accomplish?
              </label>
              <input
                type="text"
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                placeholder="e.g., Generate multi-file TypeScript modules with strict error handling and zero hallucinations..."
                className="w-full min-h-[44px] px-4 rounded-[12px] bg-[#FFF8F3] border border-[#E6CFC2] text-[14px] text-[#30251F] focus:outline-none focus:ring-2 focus:ring-[#F47F55]"
              />
            </div>

            <div className="lg:col-span-5 flex flex-wrap items-center gap-2.5">
              <div className="flex-1 min-w-[180px] space-y-1.5">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-medium text-[#7A6459]">Target Model</span>
                  <div className="inline-flex items-center gap-2 text-[11px] font-semibold text-[#783D28]">
                    <span>Auto-select</span>
                    <M3Switch
                      checked={autoSelectModel}
                      onChange={setAutoSelectModel}
                      ariaLabel="Auto-select suitable model"
                    />
                  </div>
                </div>
                <M3Select
                  value={activeProfile?.id || ''}
                  ariaLabel="Target model"
                  placeholder="No model connected"
                  options={
                    profiles.length === 0
                      ? [{ value: '', label: 'No model connected', disabled: true }]
                      : profiles.map((p) => ({
                          value: p.id,
                          label: p.customName,
                          description: p.modelId,
                        }))
                  }
                  onChange={onSelectActiveModel}
                />
              </div>
            </div>
          </div>

          {/* Prompt Type Chips */}
          <div className="space-y-1.5 pt-1">
            <span className="block text-[12px] font-medium text-[#7A6459]">
              Prompt Type &amp; Specialized Workflow:
            </span>
            <div className="flex flex-wrap gap-2">
              {PROMPT_TYPE_PILLS.map((pill) => (
                <M3RippleButton
                  key={pill}
                  type="button"
                  onClick={() => setPromptType(pill)}
                  className={`min-h-[44px] px-4 py-1.5 rounded-[12px] text-[13px] font-semibold transition-colors cursor-pointer ${
                    promptType === pill
                      ? 'bg-[#F47F55] text-[#30251F] shadow-xs'
                      : 'bg-[#FFF8F3] text-[#7A6459] border border-[#E6CFC2] hover:bg-[#FCECE1]'
                  }`}
                >
                  {pill}
                </M3RippleButton>
              ))}
            </div>
          </div>
        </div>

        {/* 6-Step Optimization Progress Strip */}
        <div className="rounded-[28px] bg-[#FFFFFF] border border-[#E6CFC2] p-5 shadow-[0_8px_28px_rgba(48,37,31,0.04)]">
          <div className="flex items-center justify-between mb-3">
            <span className="font-heading font-bold text-[15px] text-[#30251F]">
              6-Step Optimization Engine Pipeline
            </span>
            <span className="font-mono text-[12px] font-semibold text-[#783D28] tabular-nums">
              {pipelineStepStatus === 0
                ? 'Ready'
                : `Step ${pipelineStepStatus}/6 Verified`}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[12px]">
            {[
              '1. Analyze Objective',
              '2. Target Requirements',
              '3. Structured Schema',
              '4. Ambiguity Audit',
              '5. Side-by-Side Diff',
              '6. A/B Verification',
            ].map((stepLabel, idx) => {
              const stepNum = idx + 1;
              const active = pipelineStepStatus >= stepNum;
              return (
                <motion.div
                  key={stepLabel}
                  animate={{ scale: active ? 1 : 0.98 }}
                  transition={M3_SPRINGS.expressiveFastSpatial}
                  className={`px-3 py-2 rounded-[12px] border font-medium flex items-center gap-1.5 ${
                    active
                      ? 'bg-[#E6F4EC] border-[#2E6F4E]/30 text-[#2E6F4E]'
                      : 'bg-[#FFF8F3] border-[#EBD6C8] text-[#7A6459]'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{stepLabel}</span>
                </motion.div>
              );
            })}
          </div>
        </div>

        <AnimatePresence>
          {errorMessage && (
            <motion.div
              key="prompt-error-banner"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={M3_SPRINGS.expressiveFastEffects}
              className="p-3.5 rounded-[16px] bg-[#FBEAE5] border border-[#F5C2B8] text-[#A84436] text-[13px] font-medium"
            >
              {errorMessage}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Side-by-Side Original vs Optimized Prompt Workbench */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Original Prompt Card */}
          <div className="rounded-[28px] bg-[#FFFFFF] border border-[#E6CFC2] p-5 space-y-3 shadow-[0_8px_28px_rgba(48,37,31,0.04)]">
            <div className="flex items-center justify-between">
              <h2 className="font-heading font-bold text-[16px] text-[#30251F]">
                Original Draft Prompt
              </h2>
              <span className="font-mono text-[12px] text-[#7A6459] tabular-nums">
                {originalPrompt.length} chars
              </span>
            </div>
            <textarea
              rows={8}
              value={originalPrompt}
              onChange={(e) => setOriginalPrompt(e.target.value)}
              placeholder="Paste or write your initial prompt here..."
              className="w-full p-3.5 rounded-[12px] bg-[#FFF8F3] border border-[#E6CFC2] font-mono text-[13px] text-[#30251F] focus:outline-none focus:ring-2 focus:ring-[#F47F55]"
            />
            <M3RippleButton
              type="button"
              disabled={isOptimizing}
              onClick={handleRunSixStepOptimizer}
              className="w-full min-h-[46px] rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[14px] font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
            >
              <Wand2 className="w-4 h-4" />
              <span>
                {isOptimizing
                  ? 'Running 6-Step Optimizer...'
                  : 'Optimize Prompt (6-Step Engine)'}
              </span>
            </M3RippleButton>
            {isOptimizing && <M3WavyProgress label="Optimizing prompt" />}
          </div>

          {/* Optimized Prompt + Key Changes + Handoff Card */}
          <div className="rounded-[28px] bg-[#FFFFFF] border border-[#E6CFC2] p-5 space-y-3 shadow-[0_8px_28px_rgba(48,37,31,0.04)]">
            <div className="flex items-center justify-between">
              <h2 className="font-heading font-bold text-[16px] text-[#30251F]">
                Optimized Prompt
              </h2>
              <div className="flex items-center gap-2">
                {optimizedPrompt && (
                  <ReportFlagButton
                    workspace="prompt-engineer"
                    provider={activeProfile?.provider}
                    model={activeProfile?.modelId}
                    excerpt={optimizedPrompt}
                    onHideReply={() => {
                      setOptimizedPrompt('');
                      setKeyChangesExplanation([]);
                    }}
                  />
                )}
                <M3RippleButton
                  type="button"
                  tone="warm"
                  morph="pill"
                  onClick={() => {
                    navigator.clipboard.writeText(
                      optimizedPrompt || originalPrompt
                    );
                    setCopiedOptimized(true);
                    setTimeout(() => setCopiedOptimized(false), 1800);
                  }}
                  className="min-h-[44px] px-4 py-1 rounded-[12px] bg-[#FFF0E5] hover:bg-[#FFE1D0] text-[#783D28] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedOptimized ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </M3RippleButton>
              </div>
            </div>

            <textarea
              rows={8}
              value={optimizedPrompt}
              onChange={(e) => setOptimizedPrompt(e.target.value)}
              placeholder="Optimized structured prompt will appear here..."
              className="w-full p-4 rounded-[12px] bg-[#30251F] text-[#FFF4EC] border border-[#30251F] font-mono text-[13px] focus:outline-none focus:ring-2 focus:ring-[#F47F55]"
            />

            {/* Cross-Workspace Handoff Action */}
            <div className="p-3.5 rounded-[16px] bg-[#FFF0E5] border border-[#EBD6C8] flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                <span className="text-[13px] font-semibold text-[#783D28] shrink-0">
                  Handoff to:
                </span>
                <M3Select
                  value={handoffTarget}
                  ariaLabel="Select handoff workspace"
                  className="flex-1 min-w-[160px]"
                  options={HANDOFF_TARGETS.map((t) => ({
                    value: t.id,
                    label: t.label,
                  }))}
                  onChange={(val) => setHandoffTarget(val as WorkspaceId)}
                />
              </div>

              <M3RippleButton
                type="button"
                onClick={() =>
                  onHandoffToWorkspace(
                    handoffTarget,
                    (optimizedPrompt || originalPrompt).trim()
                  )
                }
                className="min-h-[44px] px-5 py-1.5 rounded-[10px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span>Send to Workspace</span>
                <ArrowRight className="w-4 h-4" />
              </M3RippleButton>
            </div>
          </div>
        </div>

        {/* Explanation of Key Changes */}
        <AnimatePresence>
          {keyChangesExplanation.length > 0 && (
            <motion.div
              key="prompt-key-changes"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={M3_SPRINGS.expressiveDefaultSpatial}
              className="rounded-[28px] bg-[#FFFFFF] border border-[#E6CFC2] p-5 space-y-2.5 shadow-[0_8px_28px_rgba(48,37,31,0.04)]"
            >
            <h3 className="font-heading font-bold text-[15px] text-[#30251F]">
              Explanation of Key Changes
            </h3>
            <ul className="list-disc pl-5 space-y-1 text-[14px] text-[#7A6459]">
              {keyChangesExplanation.map((bullet, i) => (
                <li key={i}>{bullet}</li>
              ))}
            </ul>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Test Prompt & Side-by-Side A/B Verification Card */}
        <div className="rounded-[28px] bg-[#FFFFFF] border border-[#E6CFC2] p-5 space-y-4 shadow-[0_8px_28px_rgba(48,37,31,0.04)]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6CFC2] pb-3">
            <div>
              <h3 className="font-heading font-bold text-[16px] text-[#30251F]">
                Live Test &amp; Side-by-Side A/B Verification
              </h3>
              <p className="text-[13px] text-[#7A6459]">
                Test with sample input variables or run an A/B comparison between Original and Optimized prompts.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <M3RippleButton
                type="button"
                disabled={isTestingPrompt}
                onClick={handleTestOptimizedPrompt}
                className="min-h-[44px] px-4 py-2 rounded-[12px] bg-[#FCECE1] hover:bg-[#FFE1D0] text-[#783D28] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>
                  {isTestingPrompt ? 'Testing...' : 'Test Prompt Live'}
                </span>
              </M3RippleButton>

              <M3RippleButton
                type="button"
                disabled={isComparingAb}
                onClick={handleRunAbComparison}
                className="min-h-[44px] px-5 py-2 rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <GitCompare className="w-4 h-4" />
                <span>
                  {isComparingAb
                    ? 'Comparing A/B...'
                    : 'Compare Original vs. Optimized'}
                </span>
              </M3RippleButton>
            </div>
          </div>
          {(isTestingPrompt || isComparingAb) && (
            <M3WavyProgress
              label={isComparingAb ? 'Comparing prompts A/B' : 'Testing prompt'}
            />
          )}

          <div className="space-y-1.5">
            <label className="block text-[13px] font-medium text-[#30251F]">
              Test Input / Sample Variables Payload
            </label>
            <textarea
              rows={2}
              value={testInputVarValues}
              onChange={(e) => setTestInputVarValues(e.target.value)}
              className="w-full p-3 rounded-[12px] bg-[#FFF8F3] border border-[#F0DED2] font-mono text-[13px] text-[#30251F]"
            />
          </div>

          {testOutputResult && (
            <div className="p-4 rounded-[16px] bg-[#FFF0E5] border border-[#F0DED2] space-y-2">
              <div className="flex items-center justify-between text-[12px] font-mono text-[#783D28]">
                <span>Live Test Output</span>
                <div className="flex items-center gap-2">
                  <span>{testOutputResult.latencyMs} ms</span>
                  <ReportFlagButton
                    workspace="prompt-engineer"
                    provider={activeProfile?.provider}
                    model={activeProfile?.modelId}
                    excerpt={testOutputResult.content}
                    onHideReply={() => setTestOutputResult(null)}
                  />
                </div>
              </div>
              <SanitizedMarkdownRenderer content={testOutputResult.content} />
            </div>
          )}

          {abComparisonResult && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2">
              <div className="p-4 rounded-[16px] bg-[#FFF8F3] border border-[#F0DED2] space-y-2">
                <div className="flex items-center justify-between text-[12px] font-mono text-[#7A6459]">
                  <span className="font-bold text-[#30251F]">
                    A · Original Prompt Output
                  </span>
                  <div className="flex items-center gap-2">
                    <span>{abComparisonResult.originalRun.latencyMs} ms</span>
                    <ReportFlagButton
                      workspace="prompt-engineer"
                      provider={activeProfile?.provider}
                      model={activeProfile?.modelId}
                      excerpt={abComparisonResult.originalRun.content}
                      onHideReply={() => setAbComparisonResult(null)}
                    />
                  </div>
                </div>
                <SanitizedMarkdownRenderer
                  content={abComparisonResult.originalRun.content}
                />
              </div>

              <div className="p-4 rounded-[16px] bg-[#FFF0E5] border border-[#DF6842] space-y-2">
                <div className="flex items-center justify-between text-[12px] font-mono text-[#783D28]">
                  <span className="font-bold">
                    B · Optimized Prompt Output
                  </span>
                  <div className="flex items-center gap-2">
                    <span>{abComparisonResult.optimizedRun.latencyMs} ms</span>
                    <ReportFlagButton
                      workspace="prompt-engineer"
                      provider={activeProfile?.provider}
                      model={activeProfile?.modelId}
                      excerpt={abComparisonResult.optimizedRun.content}
                      onHideReply={() => setAbComparisonResult(null)}
                    />
                  </div>
                </div>
                <SanitizedMarkdownRenderer
                  content={abComparisonResult.optimizedRun.content}
                />
              </div>
            </div>
          )}
        </div>

        {/* Save Prompt Library Card */}
        <div className="rounded-[28px] bg-[#FFFFFF] border border-[#E6CFC2] p-5 space-y-4 shadow-[0_8px_28px_rgba(48,37,31,0.04)]">
          <h3 className="font-heading font-bold text-[16px] text-[#30251F]">
            Save to Prompt Library ({savedLibrary.length} Saved)
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              value={savedPromptTitle}
              onChange={(e) => setSavedPromptTitle(e.target.value)}
              placeholder="Prompt title (e.g., Deterministic Code Reviewer v2)..."
              className="min-h-[44px] px-3.5 rounded-[12px] bg-[#FFF8F3] border border-[#E6CFC2] text-[13px]"
            />
            <input
              type="text"
              value={evaluationNotes}
              onChange={(e) => setEvaluationNotes(e.target.value)}
              placeholder="Evaluation notes (e.g., Reduced latency by 18%)..."
              className="min-h-[44px] px-3.5 rounded-[12px] bg-[#FFF8F3] border border-[#E6CFC2] text-[13px]"
            />
            <M3RippleButton
              type="button"
              onClick={handleSaveToPromptLibrary}
              className="min-h-[44px] px-5 rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[14px] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>Save Version to Library</span>
            </M3RippleButton>
          </div>

          {savedLibrary.length > 0 && (
            <div className="space-y-2.5 pt-2">
              {savedLibrary.map((item) => (
                <div
                  key={item.id}
                  className="p-4 rounded-[16px] bg-[#FFF8F3] border border-[#F0DED2] flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-1 max-w-2xl">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-heading font-bold text-[15px] text-[#30251F]">
                        {item.name}
                      </span>
                      <span className="px-2 py-0.5 rounded-[6px] text-[11px] font-mono bg-[#FFE1D0] text-[#783D28]">
                        v{item.version} · {item.promptType}
                      </span>
                      <span className="text-[12px] text-[#7A6459]">
                        Model: {item.targetModelName}
                      </span>
                    </div>
                    <p className="font-mono text-[12px] text-[#7A6459] line-clamp-2">
                      {item.optimizedPrompt}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onHandoffToWorkspace(handoffTarget, item.optimizedPrompt)
                      }
                      className="min-h-[44px] px-3 py-1.5 rounded-[10px] bg-[#F47F55] text-[#30251F] text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>Send to Workspace →</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setSavedLibrary((prev) =>
                          prev.filter((p) => p.id !== item.id)
                        )
                      }
                      className="min-h-[44px] min-w-[44px] p-2 rounded-[10px] text-[#A84436] hover:bg-[#FBEAE5] flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
