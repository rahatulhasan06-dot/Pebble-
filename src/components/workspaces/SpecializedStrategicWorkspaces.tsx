'use client';

import React, { useState, useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3SegmentedGroup,
  M3RippleButton,
  M3WavyProgress,
  M3Select,
  M3Switch,
} from '@/components/m3/M3ExpressivePrimitives';
import {
  GraduationCap,
  Briefcase,
  Globe,
  Bot,
  Sparkles,
  CheckCircle2,
  XCircle,
  RotateCw,
  ExternalLink,
  CheckSquare,
  Square,
  Play,
  AlertCircle,
} from 'lucide-react';
import {
  UserModelProfile,
  DecryptedSecretBundle,
  WorkspaceId,
  ModelModality,
} from '@/lib/types';
import { executeByokChatCompletion } from '@/lib/api-adapters';
import { SanitizedMarkdownRenderer } from '@/lib/markdown-sanitizer';
import {
  WorkspaceCompatibilityGuard,
  doesModelSupportWorkspace,
} from './WorkspaceCompatibilityGuard';
import { ensureAiConsent } from '@/lib/ai-consent';
import { ReportFlagButton } from '@/components/ReportContentDialog';
import {
  MultiAgentPlanStep,
  parseAgentPlanSteps,
  buildMultiAgentPlannerPrompt,
  buildMultiAgentStepPrompt,
} from '@/lib/multi-agent-planner';

export function SpecializedStrategicWorkspaces({
  workspaceId,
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
  workspaceId:
    | 'tutor-learning'
    | 'business-manager'
    | 'web-research'
    | 'multi-agent';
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
  const [promptInput, setPromptInput] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [markdownOutput, setMarkdownOutput] = useState<string>('');
  const [assistedStudioMode, setAssistedStudioMode] = useState(false);
  const [assistedResearchPreview, setAssistedResearchPreview] = useState<{
    inquiry: string;
    depth: string;
    markdown: string;
  } | null>(null);

  // 8. Tutor & Learning Controls & Interactive Flashcards / Quiz State
  const [tutorDifficulty, setTutorDifficulty] = useState<
    'Beginner' | 'Intermediate' | 'Advanced'
  >('Intermediate');
  const [tutorMode, setTutorMode] = useState<
    'Step-by-Step Guide' | 'Socratic Q&A' | 'Interactive Quiz' | 'Flashcards'
  >('Interactive Quiz');
  const [flippedCards, setFlippedCards] = useState<Record<number, boolean>>({});
  const [selectedQuizAnswers, setSelectedQuizAnswers] = useState<
    Record<number, number>
  >({});

  const flashcards = [
    {
      q: 'Why does Pebble derive AES-256-GCM keys with 600,000 PBKDF2 iterations?',
      a: 'High iteration counts dramatically increase the computational cost of offline brute-force attacks against encrypted ciphertexts in localStorage.',
    },
    {
      q: 'Why must sandboxed preview iframes omit allow-same-origin?',
      a: 'Combining allow-scripts with allow-same-origin allows iframe scripts to read parent window.localStorage and steal encrypted vaults.',
    },
    {
      q: 'How does deterministic data profiling prevent LLM math hallucinations?',
      a: 'By computing exact sums, means, medians, and null counts in TypeScript before passing verified aggregates to the model.',
    },
  ];

  const quizQuestions = [
    {
      question:
        'Which HTTP transport method is enforced by Pebble for all BYOK API keys?',
      options: [
        'URL query string (?api_key=...)',
        'HTTP Request Headers only (Authorization / x-api-key / x-goog-api-key)',
        'Browser cookies',
      ],
      correctIndex: 1,
    },
    {
      question:
        'What prefix character is prepended to neutralize spreadsheet formula injection in CSV exports?',
      options: [
        'Single quote (\') before =, +, -, or @',
        'Backslash (\\)',
        'Double semicolon (;;)',
      ],
      correctIndex: 0,
    },
  ];

  // 9. Business Manager Controls & Action Checklist State
  const [bizFramework, setBizFramework] = useState<
    | 'SWOT Matrix'
    | 'OKR Builder'
    | 'Lean Canvas'
    | 'KPI Scorecard'
    | 'Executive Brief'
  >('OKR Builder');
  const [bizHorizon, setBizHorizon] = useState<'Q1–Q4' | '1-Year' | '3-Year'>(
    'Q1–Q4'
  );
  const [actionItems, setActionItems] = useState<
    Array<{ id: string; text: string; owner: string; done: boolean }>
  >([
    {
      id: 'act-1',
      text: 'Finalize Q3 enterprise unit-economics target (LTV:CAC > 4.2x)',
      owner: 'Finance & Ops',
      done: true,
    },
    {
      id: 'act-2',
      text: 'Publish SOC2 & Web Crypto BYOK architecture brief for enterprise prospects',
      owner: 'Security & Product',
      done: false,
    },
    {
      id: 'act-3',
      text: 'Complete cross-workspace onboarding telemetry & retention cohort audit',
      owner: 'Growth Lead',
      done: false,
    },
  ]);

  // 10. Web Search & Deep Research Controls & Citations State
  const [researchDepth, setResearchDepth] = useState<
    'Quick Synthesis' | 'Deep Multi-Angle Report'
  >('Deep Multi-Angle Report');
  const [enableGoogleSearchGrounding, setEnableGoogleSearchGrounding] =
    useState(true);
  const [citations, setCitations] = useState<
    Array<{ title: string; url: string; snippet: string }>
  >([
    {
      title: 'W3C Web Cryptography API Recommendation',
      url: 'https://www.w3.org/TR/WebCryptoAPI/',
      snippet:
        'Specification for SubtleCrypto PBKDF2 key derivation and AES-GCM authenticated encryption in modern browsers.',
    },
    {
      title: 'OWASP SSRF Prevention & CSV Injection Cheat Sheet',
      url: 'https://cheatsheetseries.owasp.org/',
      snippet:
        'Defense-in-depth allowlisting for outbound proxy relays and formula prefix neutralization.',
    },
  ]);

  // 11. Multi-Purpose Agent Controls & Step Tracker State
  const [agentExecMode, setAgentExecMode] = useState<
    'Plan + Auto-Execute' | 'Approve Plan First'
  >('Plan + Auto-Execute');
  const [agentDetailLevel, setAgentDetailLevel] = useState<
    'Concise' | 'Comprehensive'
  >('Comprehensive');
  const [agentSteps, setAgentSteps] = useState<MultiAgentPlanStep[]>([
    {
      step: 1,
      title: 'Decompose goal into specialist sub-tasks',
      role: 'Planner',
      objective: 'Break the prompt into concrete verifiable phases',
      status: 'Pending',
    },
    {
      step: 2,
      title: 'Execute each specialist phase sequentially',
      role: 'Lead Specialist',
      objective: 'Produce concrete artifacts with prior-step context',
      status: 'Pending',
    },
    {
      step: 3,
      title: 'Audit edge cases & synthesize final deliverable',
      role: 'QA Reviewer',
      objective: 'Verify completeness and summarize next actions',
      status: 'Pending',
    },
  ]);
  const [awaitingPlanApprovalGoal, setAwaitingPlanApprovalGoal] = useState<
    string | null
  >(null);
  const [expandedAgentStep, setExpandedAgentStep] = useState<number | null>(
    null
  );

  useEffect(() => {
    if (initialPromptHandoff && initialPromptHandoff.trim()) {
      setPromptInput(initialPromptHandoff.trim());
      onClearPromptHandoff?.();
    }
  }, [initialPromptHandoff, onClearPromptHandoff]);

  useEffect(() => {
    if (
      workspaceId === 'web-research' &&
      doesModelSupportWorkspace(activeProfile, 'web_search')
    ) {
      setAssistedStudioMode(false);
    }
  }, [workspaceId, activeProfile]);

  const activeSecret = activeProfile
    ? unlockedSecretsMap[activeProfile.id]
    : undefined;

  const handleExecuteWorkspacePrompt = async () => {
    const effectivePrompt =
      promptInput.trim() ||
      (workspaceId === 'tutor-learning'
        ? 'Explain how zero-knowledge encryption and PBKDF2 key stretching work from first principles.'
        : workspaceId === 'business-manager'
        ? 'Build a measurable OKR roadmap and unit-economics scorecard for a B2B AI SaaS launch.'
        : workspaceId === 'web-research'
        ? 'Synthesize a multi-angle technical research report on local-first browser security architectures.'
        : 'Decompose and execute a 4-stage production launch plan for a developer platform.');

    if (workspaceId === 'web-research' && assistedStudioMode) {
      setAssistedResearchPreview({
        inquiry: effectivePrompt,
        depth: researchDepth,
        markdown: `### Assisted Studio Research Blueprint (Local Preview)\n- **Inquiry:** ${effectivePrompt}\n- **Depth:** ${researchDepth}\n- **Methodology:** Multi-angle literature matrix, threat modeling checklist, and verification criteria.\n\n*Note: No live Google Search Grounding query was executed.*`,
      });
      return;
    }

    if (!activeProfile || !activeSecret?.rawApiKey) {
      setErrorMsg(
        'Connect and unlock an API key in API Keys & Models to run this specialized workspace.'
      );
      return;
    }

    try {
      await ensureAiConsent(activeProfile.provider, activeProfile.endpointUrl);
    } catch (consentErr) {
      setErrorMsg(
        consentErr instanceof Error
          ? consentErr.message
          : 'Execution cancelled: AI data-sharing consent was not granted.'
      );
      return;
    }

    setErrorMsg(null);
    setIsGenerating(true);

    try {
      if (workspaceId === 'multi-agent') {
        setAwaitingPlanApprovalGoal(null);
        setExpandedAgentStep(null);
        setMarkdownOutput('');

        const plannerRes = await executeByokChatCompletion({
          provider: activeProfile.provider,
          apiFormat: activeProfile.apiFormat,
          endpointUrl: activeProfile.endpointUrl,
          modelId: activeProfile.modelId,
          rawApiKey: activeSecret.rawApiKey,
          customHeadersJson: activeSecret.customHeadersJson,
          optionalParamsJson: activeProfile.optionalParamsJson,
          workspaceId: 'multi-agent',
          systemInstruction:
            'You are a Lead Multi-Agent Orchestrator. Output strict JSON plans only.',
          messages: [
            {
              id: `ma_plan_${Date.now()}`,
              role: 'user',
              content: buildMultiAgentPlannerPrompt(
                effectivePrompt,
                agentDetailLevel
              ),
              timestamp: Date.now(),
              modelCustomName: activeProfile.customName,
            },
          ],
          creativity: 0.3,
          replyLength: 1024,
        });

        const plannedSteps = parseAgentPlanSteps(
          plannerRes.content,
          effectivePrompt
        );
        setAgentSteps(plannedSteps);

        if (agentExecMode === 'Approve Plan First') {
          setAwaitingPlanApprovalGoal(effectivePrompt);
          setMarkdownOutput(
            `### Execution Plan Ready (${plannedSteps.length} Steps)\n\nReview the decomposed steps on the right and click **Approve & Run Plan** to execute each specialist step sequentially.`
          );
          return;
        }

        await runPlannedMultiAgentSteps(plannedSteps, effectivePrompt);
        return;
      }

      let contextualPrompt = effectivePrompt;
      if (workspaceId === 'tutor-learning') {
        contextualPrompt = `[Difficulty: ${tutorDifficulty} | Mode: ${tutorMode}]\n\nTopic: ${effectivePrompt}\n\nProvide a clear first-principles explanation, analogies, and 3 comprehension check questions.`;
      } else if (workspaceId === 'business-manager') {
        contextualPrompt = `[Framework: ${bizFramework} | Horizon: ${bizHorizon}]\n\nObjective: ${effectivePrompt}\n\nProvide a structured executive framework with Markdown tables and prioritized action items.`;
      } else if (workspaceId === 'web-research') {
        contextualPrompt = `[Research Depth: ${researchDepth} | Grounding: ${
          enableGoogleSearchGrounding ? 'Enabled' : 'Standard'
        }]\n\nInquiry: ${effectivePrompt}\n\nProvide a Key Findings Summary, Evidence Matrix Table, and numbered Source Citations.`;
      }

      const res = await executeByokChatCompletion({
        provider: activeProfile.provider,
        apiFormat: activeProfile.apiFormat,
        endpointUrl: activeProfile.endpointUrl,
        modelId: activeProfile.modelId,
        rawApiKey: activeSecret.rawApiKey,
        customHeadersJson: activeSecret.customHeadersJson,
        optionalParamsJson: activeProfile.optionalParamsJson,
        workspaceId,
        tools:
          workspaceId === 'web-research' &&
          enableGoogleSearchGrounding &&
          activeProfile.provider === 'gemini'
            ? [{ googleSearch: {} }]
            : undefined,
        systemInstruction:
          'You are a Principal Specialist inside Pebble Studio. Produce clean, structured Markdown tailored to the selected control parameters.',
        messages: [
          {
            id: `sp_${Date.now()}`,
            role: 'user',
            content: contextualPrompt,
            timestamp: Date.now(),
            modelCustomName: activeProfile.customName,
          },
        ],
        creativity: 0.6,
        replyLength: 2048,
      });

      setMarkdownOutput(res.content);
      if (
        workspaceId === 'web-research' &&
        res.groundingCitations &&
        res.groundingCitations.length > 0
      ) {
        setCitations(
          res.groundingCitations.map((c) => ({
            title: c.title,
            url: c.url,
            snippet: `Verified search grounding citation (${c.url})`,
          }))
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Execution failed.');
    } finally {
      setIsGenerating(false);
    }
  };

  const runPlannedMultiAgentSteps = async (
    stepsToRun: MultiAgentPlanStep[],
    goalText: string
  ) => {
    if (!activeProfile || !activeSecret?.rawApiKey) return;
    setAwaitingPlanApprovalGoal(null);
    setIsGenerating(true);
    setErrorMsg(null);

    const completedOutputs: Array<{
      step: number;
      title: string;
      role: string;
      output: string;
    }> = [];

    try {
      for (const currentStep of stepsToRun) {
        setAgentSteps((prev) =>
          prev.map((s) =>
            s.step === currentStep.step ? { ...s, status: 'In Progress' } : s
          )
        );

        const stepPrompt = buildMultiAgentStepPrompt({
          goal: goalText,
          step: currentStep,
          totalSteps: stepsToRun.length,
          priorOutputs: completedOutputs.map((o) => ({
            step: o.step,
            title: o.title,
            output: o.output,
          })),
          detailLevel: agentDetailLevel,
        });

        const stepRes = await executeByokChatCompletion({
          provider: activeProfile.provider,
          apiFormat: activeProfile.apiFormat,
          endpointUrl: activeProfile.endpointUrl,
          modelId: activeProfile.modelId,
          rawApiKey: activeSecret.rawApiKey,
          customHeadersJson: activeSecret.customHeadersJson,
          optionalParamsJson: activeProfile.optionalParamsJson,
          workspaceId: 'multi-agent',
          systemInstruction: `You are the ${currentStep.role} specialist inside Pebble Multi-Purpose Agent. Deliver thorough, concise Markdown for your assigned phase.`,
          messages: [
            {
              id: `ma_step_${currentStep.step}_${Date.now()}`,
              role: 'user',
              content: stepPrompt,
              timestamp: Date.now(),
              modelCustomName: activeProfile.customName,
            },
          ],
          creativity: 0.4,
          replyLength: agentDetailLevel === 'Concise' ? 1024 : 2048,
        });

        completedOutputs.push({
          step: currentStep.step,
          title: currentStep.title,
          role: currentStep.role,
          output: stepRes.content,
        });

        setAgentSteps((prev) =>
          prev.map((s) =>
            s.step === currentStep.step
              ? { ...s, status: 'Completed', output: stepRes.content }
              : s
          )
        );
        setExpandedAgentStep(currentStep.step);

        setMarkdownOutput(
          completedOutputs
            .map(
              (o) =>
                `## Step ${o.step}: ${o.title} (${o.role})\n\n${o.output}`
            )
            .join('\n\n---\n\n')
        );
      }
    } catch (err) {
      setAgentSteps((prev) =>
        prev.map((s) =>
          s.status === 'In Progress' ? { ...s, status: 'Failed' } : s
        )
      );
      setErrorMsg(
        err instanceof Error ? err.message : 'Multi-step execution failed.'
      );
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[#FFF8F3] p-5 md:p-6">
      {/* Control Bar tailored to Workspace 8, 9, 10, or 11 */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-[28px] border border-[#EBD6C8] bg-[#FFFFFF] p-5 shadow-[0_8px_28px_rgba(48,37,31,0.05)]">
        <div>
          <span className="block font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[#783D28]">
            {workspaceId === 'tutor-learning' && '8 · Socratic Mastery Studio'}
            {workspaceId === 'business-manager' &&
              '9 · Executive Strategy & OKRs'}
            {workspaceId === 'web-research' &&
              '10 · Deep Research & Grounding'}
            {workspaceId === 'multi-agent' &&
              '11 · Autonomous Task Orchestrator'}
          </span>
          <h2 className="mt-1 font-heading text-[20px] font-extrabold tracking-[-0.02em] text-[#30251F]">
            {workspaceId === 'tutor-learning' &&
              'Tutor & Learning: Concept Mastery, Flashcards & Quizzes'}
            {workspaceId === 'business-manager' &&
              'Business Manager: Frameworks, OKRs & Action Checklists'}
            {workspaceId === 'web-research' &&
              'Web Search & Deep Research: Multi-Source Synthesis'}
            {workspaceId === 'multi-agent' &&
              'Multi-Purpose Agent: Goal Decomposition & Execution Tracker'}
          </h2>
        </div>

        {/* Workspace-Specific Control Pills */}
        <div className="flex flex-wrap items-center gap-2">
          {workspaceId === 'tutor-learning' && (
            <>
              <M3Select
                size="sm"
                value={tutorDifficulty}
                ariaLabel="Tutor difficulty level"
                className="min-w-[138px]"
                options={[
                  { value: 'Beginner', label: 'Beginner' },
                  { value: 'Intermediate', label: 'Intermediate' },
                  { value: 'Advanced', label: 'Advanced' },
                ]}
                onChange={(val) => setTutorDifficulty(val as any)}
              />
              <M3SegmentedGroup
                size="sm"
                options={[
                  { id: 'Step-by-Step Guide', label: 'Step-by-Step' },
                  { id: 'Socratic Q&A', label: 'Socratic Q&A' },
                  { id: 'Interactive Quiz', label: 'Quiz' },
                  { id: 'Flashcards', label: 'Flashcards' },
                ]}
                value={tutorMode}
                onChange={setTutorMode}
                layoutGroupId="tutor-mode-pill"
                ariaLabel="Tutor learning mode"
              />
            </>
          )}

          {workspaceId === 'business-manager' && (
            <>
              <M3Select
                size="sm"
                value={bizFramework}
                ariaLabel="Business framework"
                className="min-w-[160px]"
                options={[
                  'SWOT Matrix',
                  'OKR Builder',
                  'Lean Canvas',
                  'KPI Scorecard',
                  'Executive Brief',
                ].map((fw) => ({ value: fw, label: fw }))}
                onChange={(val) => setBizFramework(val as any)}
              />
              <M3SegmentedGroup
                size="sm"
                options={[
                  { id: 'Q1–Q4', label: 'Q1–Q4' },
                  { id: '1-Year', label: '1-Year' },
                  { id: '3-Year', label: '3-Year' },
                ]}
                value={bizHorizon}
                onChange={setBizHorizon}
                layoutGroupId="biz-horizon-pill"
                ariaLabel="Planning horizon"
              />
            </>
          )}

          {workspaceId === 'web-research' && (
            <>
              <M3SegmentedGroup
                size="sm"
                options={[
                  { id: 'Quick Synthesis', label: 'Quick Synthesis' },
                  { id: 'Deep Multi-Angle Report', label: 'Deep Report' },
                ]}
                value={researchDepth}
                onChange={setResearchDepth}
                layoutGroupId="research-depth-pill"
                ariaLabel="Research depth"
              />
              <div className="min-h-[40px] flex items-center gap-2 rounded-[12px] border border-[#EBD6C8] bg-[#FCECE1] px-3.5 py-1 text-[12px] font-semibold text-[#783D28]">
                <M3Switch
                  checked={enableGoogleSearchGrounding}
                  onChange={setEnableGoogleSearchGrounding}
                  ariaLabel="Toggle Gemini Search Grounding"
                />
                <span>Gemini Search Grounding</span>
              </div>
            </>
          )}

          {workspaceId === 'multi-agent' && (
            <>
              <M3SegmentedGroup
                size="sm"
                options={[
                  { id: 'Plan + Auto-Execute', label: 'Plan + Auto-Execute' },
                  { id: 'Approve Plan First', label: 'Approve Plan First' },
                ]}
                value={agentExecMode}
                onChange={setAgentExecMode}
                layoutGroupId="agent-exec-mode-pill"
                ariaLabel="Agent execution mode"
              />
              <M3Select
                size="sm"
                value={agentDetailLevel}
                ariaLabel="Agent detail level"
                className="min-w-[148px]"
                options={[
                  { value: 'Concise', label: 'Concise' },
                  { value: 'Comprehensive', label: 'Comprehensive' },
                ]}
                onChange={(val) => setAgentDetailLevel(val as any)}
              />
            </>
          )}
        </div>
      </div>

      <AnimatePresence>
        {errorMsg && (
          <motion.div
            key="strategic-error-banner"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={M3_SPRINGS.expressiveFastEffects}
            className="mb-4 flex items-center justify-between gap-3 rounded-[20px] border border-[#A84436]/30 bg-[#FBEAE5] px-4 py-3 text-[13px] text-[#A84436]"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
            {!activeProfile && (
              <M3RippleButton
                type="button"
                tone="light"
                morph="pill"
                onClick={() =>
                  onOpenModelsManager(
                    workspaceId === 'web-research' ? 'grounding' : undefined
                  )
                }
                className="min-h-[38px] rounded-[10px] bg-[#A84436] hover:bg-[#8E3529] px-4 py-1.5 text-[12px] font-semibold text-[#FFFFFF] shrink-0"
              >
                Connect Key
              </M3RippleButton>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Compatibility Guard rendered directly above the composer in Web Search & Deep Research */}
      {workspaceId === 'web-research' && (
        <div className="mb-4">
          <WorkspaceCompatibilityGuard
            workspaceId="web_search"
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
        </div>
      )}

      {/* Assisted Studio Preview Output Card (Separate from real output, never saved to IndexedDB, no download button) */}
      {workspaceId === 'web-research' && assistedResearchPreview && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={M3_SPRINGS.expressiveDefaultSpatial}
          className="mb-5 p-5 rounded-[28px] bg-[#FFF2E9] border-2 border-dashed border-[#DF6842]/50 space-y-3"
        >
          <div className="flex items-center justify-between flex-wrap gap-2">
            <span className="font-mono text-[11px] uppercase tracking-wider font-bold text-[#A84436]">
              Preview: not generated by the model
            </span>
            <M3RippleButton
              type="button"
              tone="warm"
              onClick={() => setAssistedResearchPreview(null)}
              className="min-h-[44px] px-3 rounded-[12px] text-[12px] font-semibold text-[#7A6459] hover:text-[#30251F] hover:bg-[#FCECE1]"
            >
              Dismiss Preview
            </M3RippleButton>
          </div>
          <div className="p-4 rounded-[16px] bg-[#FFFDF9] border border-[#EBD6C8]">
            <SanitizedMarkdownRenderer
              content={assistedResearchPreview.markdown}
            />
          </div>
          <p className="text-[12px] text-[#7A6459]">
            This Assisted Studio research card is a local preview only. It has no download action and is excluded from real asset galleries and IndexedDB storage.
          </p>
        </motion.div>
      )}

      {/* Interactive Output Cards for each Workspace */}
      <div className="mb-5 grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Prompt Input & Live Markdown Synthesis */}
        <div className="space-y-4 rounded-[28px] border border-[#EBD6C8] bg-[#FFFFFF] p-5 shadow-[0_6px_24px_rgba(48,37,31,0.04)] lg:col-span-7">
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              type="text"
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              placeholder="Enter your topic, business challenge, research inquiry, or autonomous goal..."
              className="flex-1 min-h-[46px] rounded-[12px] border border-[#EBD6C8] bg-[#FFF8F3] px-4 py-2.5 text-[14px] text-[#30251F] focus:border-[#DF6842] focus:outline-none"
            />
            <M3RippleButton
              tone="dark"
              disabled={isGenerating}
              onClick={handleExecuteWorkspacePrompt}
              className="min-h-[46px] rounded-[12px] flex items-center justify-center gap-2 bg-[#F47F55] px-6 py-2.5 text-[13px] font-bold text-[#30251F] hover:bg-[#EA7348] disabled:opacity-50 shadow-[0_3px_10px_rgba(244,127,85,0.24)]"
            >
              <Sparkles className="h-4 w-4" />
              {isGenerating ? 'Running...' : 'Execute'}
            </M3RippleButton>
          </div>

          {isGenerating && (
            <M3WavyProgress label="Generating workspace synthesis" />
          )}

          {markdownOutput ? (
            <div className="max-h-[420px] overflow-y-auto rounded-[16px] border border-[#EBD6C8] bg-[#FFF0E5] p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[12px] font-semibold text-[#783D28]">
                  Generated Workspace Response
                </span>
                <ReportFlagButton
                  workspace={workspaceId}
                  provider={activeProfile?.provider}
                  model={activeProfile?.modelId}
                  excerpt={markdownOutput}
                  onHideReply={() => setMarkdownOutput('')}
                />
              </div>
              <SanitizedMarkdownRenderer content={markdownOutput} />
            </div>
          ) : (
            <div className="rounded-[16px] border border-[#EBD6C8] bg-[#FFF8F3] p-5 text-[13px] text-[#6E584E]">
              Select your controls above and click <strong>Execute</strong> to
              generate structured output using your connected BYOK model, or
              interact with the specialized studio cards on the right.
            </div>
          )}
        </div>

        {/* Right: Specialized Interactive Studio Card */}
        <div className="space-y-4 lg:col-span-5">
          {workspaceId === 'tutor-learning' && (
            <div className="space-y-4">
              {/* Flip Flashcards with M3 Expressive Spring Scale & Reveal */}
              <div className="rounded-[28px] border border-[#EBD6C8] bg-[#FFFFFF] p-5 shadow-[0_6px_24px_rgba(48,37,31,0.04)]">
                <div className="mb-3 flex items-center justify-between">
                  <span className="font-heading text-[15px] font-extrabold text-[#30251F]">
                    Interactive Flip Flashcards (Click to Flip)
                  </span>
                  <RotateCw className="h-4 w-4 text-[#DF6842]" />
                </div>
                <div className="space-y-2.5">
                  {flashcards.map((fc, idx) => {
                    const isFlipped = !!flippedCards[idx];
                    return (
                      <motion.button
                        key={idx}
                        type="button"
                        layout
                        whileHover={{ y: -2 }}
                        whileTap={{ scale: 0.97 }}
                        transition={M3_SPRINGS.expressiveFastSpatial}
                        onClick={() =>
                          setFlippedCards((prev) => ({
                            ...prev,
                            [idx]: !prev[idx],
                          }))
                        }
                        className={`w-full rounded-[16px] border p-4 text-left transition-colors ${
                          isFlipped
                            ? 'border-[#2E6F4E]/40 bg-[#E6F4EC] text-[#2E6F4E]'
                            : 'border-[#EBD6C8] bg-[#FCECE1] text-[#30251F]'
                        }`}
                      >
                        <div className="mb-1 text-[10px] font-bold uppercase tracking-wider">
                          {isFlipped ? 'Answer · Click to flip back' : `Card #${idx + 1} · Question`}
                        </div>
                        <div className="text-[13px] font-medium leading-relaxed">
                          {isFlipped ? fc.a : fc.q}
                        </div>
                      </motion.button>
                    );
                  })}
                </div>
              </div>

              {/* Multiple-Choice Check Cards */}
              <div className="rounded-[28px] border border-[#EBD6C8] bg-[#FFFFFF] p-5 shadow-[0_6px_24px_rgba(48,37,31,0.04)]">
                <div className="mb-3 font-heading text-[15px] font-extrabold text-[#30251F]">
                  Multiple-Choice Check Card
                </div>
                <div className="space-y-4">
                  {quizQuestions.map((qz, qIdx) => {
                    const picked = selectedQuizAnswers[qIdx];
                    return (
                      <div
                        key={qIdx}
                        className="rounded-[14px] border border-[#F0DED2] bg-[#FFF8F3] p-3.5"
                      >
                        <div className="mb-2 text-[13px] font-semibold text-[#30251F]">
                          {qIdx + 1}. {qz.question}
                        </div>
                        <div className="space-y-1.5">
                          {qz.options.map((opt, oIdx) => {
                            const isSelected = picked === oIdx;
                            const isCorrect = oIdx === qz.correctIndex;
                            let btnClass =
                              'border-[#F0DED2] bg-[#FFFFFF] text-[#30251F]';
                            if (isSelected) {
                              btnClass = isCorrect
                                ? 'border-[#2E6F4E] bg-[#E6F4EC] text-[#2E6F4E] font-semibold'
                                : 'border-[#A84436] bg-[#FBEAE5] text-[#A84436] font-semibold';
                            }
                            return (
                              <button
                                key={oIdx}
                                type="button"
                                onClick={() =>
                                  setSelectedQuizAnswers((prev) => ({
                                    ...prev,
                                    [qIdx]: oIdx,
                                  }))
                                }
                                className={`flex w-full items-center justify-between rounded-[8px] border px-3 py-2 text-left text-[12px] transition-all ${btnClass}`}
                              >
                                <span>{opt}</span>
                                {isSelected &&
                                  (isCorrect ? (
                                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#2E6F4E]" />
                                  ) : (
                                    <XCircle className="h-4 w-4 shrink-0 text-[#A84436]" />
                                  ))}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {workspaceId === 'business-manager' && (
            <div className="rounded-[28px] border border-[#EBD6C8] bg-[#FFFFFF] p-5 shadow-[0_6px_24px_rgba(48,37,31,0.04)]">
              <div className="mb-3 flex items-center justify-between">
                <span className="font-heading text-[15px] font-extrabold text-[#30251F]">
                  Executive Action Items Checklist ({bizHorizon})
                </span>
                <span className="font-mono text-[11px] font-bold text-[#2E6F4E] tabular-nums">
                  {actionItems.filter((a) => a.done).length}/{actionItems.length} Done
                </span>
              </div>
              <div className="space-y-2.5">
                {actionItems.map((item) => (
                  <motion.button
                    key={item.id}
                    type="button"
                    whileTap={{ scale: 0.98 }}
                    transition={M3_SPRINGS.expressiveFastSpatial}
                    onClick={() =>
                      setActionItems((prev) =>
                        prev.map((a) =>
                          a.id === item.id ? { ...a, done: !a.done } : a
                        )
                      )
                    }
                    className={`flex w-full items-start gap-3 rounded-[14px] border p-3.5 text-left transition-colors cursor-pointer ${
                      item.done
                        ? 'border-[#2E6F4E]/30 bg-[#E6F4EC]/70 text-[#2E6F4E]'
                        : 'border-[#EBD6C8] bg-[#FFF8F3] hover:bg-[#FCECE1]/60 text-[#30251F]'
                    }`}
                  >
                    {item.done ? (
                      <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-[#2E6F4E]" />
                    ) : (
                      <Square className="mt-0.5 h-4 w-4 shrink-0 text-[#DF6842]" />
                    )}
                    <div>
                      <div
                        className={`text-[13px] font-medium ${
                          item.done ? 'line-through opacity-80' : ''
                        }`}
                      >
                        {item.text}
                      </div>
                      <div className="mt-1 text-[11px] text-[#7A6459]">
                        Owner: {item.owner}
                      </div>
                    </div>
                  </motion.button>
                ))}
              </div>
            </div>
          )}

          {workspaceId === 'web-research' && (
            <div className="space-y-4">
              <div className="rounded-[28px] border border-[#EBD6C8] bg-[#FFF2E9] p-5">
                <div className="mb-1 font-mono text-[11px] font-bold uppercase tracking-wider text-[#783D28]">
                  Key Findings Banner
                </div>
                <p className="text-[13px] leading-relaxed text-[#30251F]">
                  Local-first Web Crypto vaults paired with strict hostname
                  allowlists eliminate SSRF relay exposure and server-side key
                  liability.
                </p>
              </div>

              <div className="rounded-[28px] border border-[#EBD6C8] bg-[#FFFFFF] p-5 shadow-[0_6px_24px_rgba(48,37,31,0.04)]">
                <div className="mb-3 font-heading text-[15px] font-extrabold text-[#30251F]">
                  Grounded Source Citation Cards
                </div>
                <div className="space-y-2.5">
                  {citations.map((cit, idx) => (
                    <a
                      key={idx}
                      href={cit.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block rounded-[14px] border border-[#EBD6C8] bg-[#FFF8F3] p-3.5 transition-colors hover:border-[#DF6842] hover:bg-[#FCECE1]/50"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-[#30251F]">
                          [{idx + 1}] {cit.title}
                        </span>
                        <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#DF6842]" />
                      </div>
                      <p className="mt-1 text-[12px] text-[#7A6459]">
                        {cit.snippet}
                      </p>
                    </a>
                  ))}
                </div>
              </div>
            </div>
          )}

          {workspaceId === 'multi-agent' && (
            <div className="rounded-[28px] border border-[#EBD6C8] bg-[#FFFFFF] p-5 shadow-[0_6px_24px_rgba(48,37,31,0.04)]">
              <div className="mb-3 flex items-center justify-between gap-2">
                <span className="font-heading text-[15px] font-extrabold text-[#30251F]">
                  Agent Execution Tracker
                </span>
                <span className="font-mono text-[11px] uppercase tracking-wider font-bold text-[#783D28]">
                  {agentExecMode}
                </span>
              </div>

              {awaitingPlanApprovalGoal && (
                <div className="mb-3 rounded-[16px] border border-[#DF6842]/45 bg-[#FFF2E9] p-3.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-[#783D28]">
                    Plan generated ({agentSteps.length} steps). Approve to run?
                  </span>
                  <div className="flex items-center gap-2">
                    <M3RippleButton
                      type="button"
                      tone="dark"
                      disabled={isGenerating}
                      onClick={() =>
                        runPlannedMultiAgentSteps(
                          agentSteps,
                          awaitingPlanApprovalGoal
                        )
                      }
                      className="min-h-[44px] rounded-[10px] bg-[#F47F55] px-4 py-1.5 text-[12px] font-semibold text-[#30251F] hover:bg-[#DF6842] shadow-xs"
                    >
                      Approve &amp; Run Plan
                    </M3RippleButton>
                    <M3RippleButton
                      type="button"
                      tone="warm"
                      onClick={() => setAwaitingPlanApprovalGoal(null)}
                      className="min-h-[44px] rounded-[10px] border border-[#EBD6C8] bg-[#FFFFFF] px-3.5 py-1.5 text-[12px] font-semibold text-[#7A6459] hover:text-[#30251F]"
                    >
                      Cancel
                    </M3RippleButton>
                  </div>
                </div>
              )}

              <div className="space-y-2.5">
                {agentSteps.map((st) => {
                  const isExpanded = expandedAgentStep === st.step;
                  return (
                    <div
                      key={st.step}
                      className="rounded-[14px] border border-[#F0DED2] bg-[#FFF8F3] p-3.5 transition-colors hover:border-[#F47F55]"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedAgentStep(isExpanded ? null : st.step)
                        }
                        className="flex w-full items-start justify-between gap-3 text-left cursor-pointer"
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px] bg-[#FFE1D0] font-mono text-[11px] font-bold text-[#783D28]">
                            {st.step}
                          </span>
                          <div className="min-w-0">
                            <div className="text-[13px] font-semibold text-[#30251F]">
                              {st.title}
                            </div>
                            <div className="text-[11px] text-[#7A6459] mt-0.5">
                              {st.role} · {st.objective}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`shrink-0 rounded-[8px] px-2.5 py-0.5 text-[10px] font-semibold ${
                            st.status === 'Completed'
                              ? 'bg-[#E6F4EC] text-[#2E6F4E]'
                              : st.status === 'In Progress'
                              ? 'bg-[#FFE1D0] text-[#783D28]'
                              : st.status === 'Failed'
                              ? 'bg-[#FBEAE5] text-[#A84436]'
                              : 'bg-[#F3E6DE] text-[#7A6459]'
                          }`}
                        >
                          {st.status}
                        </span>
                      </button>

                      {isExpanded && st.output && (
                        <div className="mt-2.5 pt-2.5 border-t border-[#F0DED2] text-[12px] text-[#30251F] max-h-[180px] overflow-y-auto">
                          <SanitizedMarkdownRenderer content={st.output} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
