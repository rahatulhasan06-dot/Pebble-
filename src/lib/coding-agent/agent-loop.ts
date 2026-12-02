import {
  UserModelProfile,
  DecryptedSecretBundle,
  ChatMessage,
} from '@/lib/types';
import { executeByokChatCompletion } from '@/lib/api-adapters';
import {
  ProjectFileItem,
  extractFilepathBlocksFromMarkdown,
} from './project-files';
import {
  AgentToolName,
  executeVirtualAciTool,
  parseAgentResponse,
} from './aci-tools';
import {
  verifyProjectInShadowSandbox,
  runProjectTestsInSandbox,
} from './shadow-verifier';
import {
  compressAgentTranscript,
  buildCompressedCognitiveState,
  formatCognitiveStateForPrompt,
  CompressedCognitiveState,
} from './context-compressor';
import {
  extractConstitutionalMemory,
  discoverAllAvailableSkills,
  expandSlashCommandIfPresent,
} from './universal-skills';

export interface AgentStepTrace {
  stepNumber: number;
  maxSteps?: number;
  depth?: number;
  tool: AgentToolName;
  thought: string;
  targetPath?: string;
  outputPreview: string;
  success: boolean;
  linesAdded?: number;
  linesRemoved?: number;
  skillBadge?: string; // e.g. "CLAUDE SKILL", "CODEX PATCH", "SUB-AGENT"
}

const UNIVERSAL_AGENT_ACI_SYSTEM_PROMPT = `You are Pebble Autonomous Staff Software Engineer — natively compatible with Claude Code Skills, OpenAI Codex AGENTS.md & Patching, and Google Antigravity Sub-Agent Orchestration.
You operate in a ReAct (Reason + Act) tool loop over a virtual multi-file codebase.

CRITICAL PROTOCOL:
At each step, you may output ONE tool invocation wrapped inside <agent_action>...</agent_action> tags containing valid JSON:
<agent_action>
{
  "thought": "Brief explanation of what you are checking, loading, or patching next",
  "tool": "list_files" | "read_file" | "search_code" | "edit_file" | "apply_patch" | "write_file" | "delete_file" | "load_skill" | "todo_write" | "spawn_subagent" | "save_memory" | "verify_preview" | "run_tests" | "finish_task",
  "args": {
    "path": "optional/file/path.ext",
    "startLine": 1,
    "endLine": 200,
    "pattern": "search query",
    "oldSnippet": "exact existing lines to replace (must match uniquely)",
    "newSnippet": "replacement lines",
    "content": "full file content when using write_file",
    "patchText": "*** Begin Patch\\n*** Update File: app.js\\n@@\\n-oldLine\\n+newLine\\n*** End Patch",
    "skillName": "skill id or name to load full instructions via Progressive Disclosure",
    "todos": [{"task": "Implement responsive header", "status": "completed"}],
    "subagentRole": "frontend-ui" | "state-logic" | "qa-reviewer",
    "subagentTask": "Specific isolated sub-task for the sub-agent to execute",
    "memoryFact": "Architectural convention or lesson to persist into AGENTS.md",
    "summary": "Final user-facing summary when calling finish_task"
  }
}
</agent_action>

ENGINEERING RULES:
1. CONVERSATIONAL QUESTIONS: If the user asks a simple conversational question that does not require inspecting or modifying workspace files, reply directly in Markdown WITHOUT an <agent_action> block so it completes in a single call.
2. PROGRESSIVE SKILL DISCLOSURE: Review the Available Skills Registry below. If a user task matches a specialized skill, call "load_skill" first to read its full instructions.
3. INSPECT BEFORE EDITING: If files already exist, call "list_files" or "read_file" before modifying them.
4. SURGICAL PATCHES FOR FILES OVER ~150 LINES: Always use "edit_file" (with unique oldSnippet) or Codex "apply_patch" when modifying existing files over ~150 lines so your JSON response never truncates. Use "write_file" only when creating a new file or replacing a file under ~150 lines.
5. TASK TRACKING: For multi-file builds and architecture plans, call "todo_write" to keep ARCHITECTURE.md synced with your live progress.
6. SELF-VERIFICATION: After editing HTML/CSS/JS/TS files, ALWAYS call "verify_preview" or "run_tests" to compile and execute assertions in the Shadow Sandbox. If any compiler, test, or runtime errors are reported, fix them before calling "finish_task".
7. COMPLETION: When verification passes (or is completed), call "finish_task" with a clear summary of changes.`;

function getModeSpecificAgentDirective(mode: string, stack: string): string {
  switch (mode) {
    case 'Default':
      return `ACTIVE STUDIO MODE: DEFAULT (Inspect, Implement, Verify, Finish)
Target Stack: ${stack}
Behavior Adaptation:
- Inspect the workspace via "list_files", "read_file", or "search_code" when files exist.
- Implement the requested feature, animation, or code change using "edit_file" or "apply_patch" (for files over ~150 lines) or "write_file" (for new/small files).
- Run "verify_preview" to verify HTML/CSS/JS changes in the Shadow Sandbox, then finish with "finish_task".`;

    case 'Build':
    case 'Max':
    case 'Build Full App':
      return `ACTIVE STUDIO MODE: BUILD MODE (Max Autonomous Multi-File Application & Verification)
Target Stack: ${stack}
Behavior Adaptation:
- Build or scaffold the complete, working multi-file application (e.g., index.html, styles.css, app.js, plus ARCHITECTURE.md).
- First sync your task checklist with "todo_write", then create/update each file using "write_file", "edit_file", or "apply_patch" (or delegate via "spawn_subagent", max depth 1).
- Run "verify_preview" in the Shadow Sandbox to confirm zero syntax or runtime errors before calling "finish_task".`;

    case 'Plan':
      return `ACTIVE STUDIO MODE: PLAN (Architecture Blueprint & Task Plan Only)
Target Stack: ${stack}
Behavior Adaptation:
- Do NOT create or modify application code files (write_file, edit_file, and apply_patch are restricted exclusively to ARCHITECTURE.md and AGENTS.md in Plan mode).
- Inspect existing files if needed, then call "write_file" (or "edit_file" / "apply_patch") to write "ARCHITECTURE.md" with these exact 4 required sections:
  ## 1. Product Brief
  ## 2. Technical Architecture & File Specification
  ## 3. Execution Flow
  ## 4. Implementation Task Checklist
- Next, call "todo_write" to synchronize the actionable task checklist items in ARCHITECTURE.md.
- Finally, call "finish_task" with a concise architectural summary.`;

    case 'Bug Fix':
      return `ACTIVE STUDIO MODE: BUG FIX (Self-Healing Diagnostic & Surgical Patch Loop)
Target Stack: ${stack}
Behavior Adaptation:
- First run "verify_preview" or "list_files" + "read_file" / "search_code" to pinpoint the root cause of the bug.
- Apply minimal surgical fixes using "edit_file" or Codex "apply_patch" (especially for files over ~150 lines).
- Re-run "verify_preview" to confirm 0 syntax/runtime errors before calling "finish_task".`;

    default:
      return `ACTIVE STUDIO MODE: DEFAULT (Inspect, Implement, Verify, Finish)
Target Stack: ${stack}
Behavior Adaptation:
- Inspect the workspace files if any exist, implement the requested feature or code change using "edit_file", "apply_patch", or "write_file", verify with "verify_preview" when web files are present, and finish with "finish_task".`;
  }
}

export async function runAutonomousCodingAgentLoop(params: {
  userPrompt: string;
  initialFiles: ProjectFileItem[];
  activeProfile: UserModelProfile;
  secretBundle: DecryptedSecretBundle;
  conversationHistory: ChatMessage[];
  selectedMode?: string;
  selectedStack?: string;
  customSystemInstruction?: string;
  maxSteps?: number;
  depth?: number;
  signal: AbortSignal;
  onStepUpdate: (
    trace: AgentStepTrace[],
    currentFiles: ProjectFileItem[]
  ) => void;
  onStreamingToken?: (partialText: string) => void;
}): Promise<{
  finalSummaryMarkdown: string;
  finalFiles: ProjectFileItem[];
  traces: AgentStepTrace[];
  cognitiveState: CompressedCognitiveState;
}> {
  const {
    userPrompt,
    initialFiles,
    activeProfile,
    secretBundle,
    conversationHistory,
    selectedMode = 'Default',
    selectedStack = 'HTML/CSS/JS Website',
    customSystemInstruction = '',
    maxSteps = 12,
    depth = 0,
    signal,
    onStepUpdate,
    onStreamingToken,
  } = params;

  let workingFiles = initialFiles.map((f) => ({ ...f }));
  const traces: AgentStepTrace[] = [];

  // 1. Discover Constitutional Memory (AGENTS.md / CLAUDE.md) & Progressive Skills
  const constitution = extractConstitutionalMemory(workingFiles);
  const availableSkills = discoverAllAvailableSkills(workingFiles);
  const { expandedPrompt, matchedSkill } = expandSlashCommandIfPresent(
    userPrompt,
    availableSkills
  );

  if (matchedSkill && depth === 0) {
    traces.push({
      stepNumber: 0,
      maxSteps,
      depth,
      tool: 'load_skill',
      thought: `Activated ${matchedSkill.ecosystem.toUpperCase()} slash command ${matchedSkill.triggerCommand}`,
      targetPath: matchedSkill.sourceFile,
      outputPreview: `Loaded skill "${matchedSkill.name}"`,
      success: true,
      skillBadge: `${matchedSkill.ecosystem.toUpperCase()} SKILL`,
    });
    onStepUpdate([...traces], workingFiles);
  }

  const skillsCatalogSummary = availableSkills
    .map(
      (s) =>
        `- [${s.id}] ${s.name} (${s.ecosystem.toUpperCase()}${
          s.triggerCommand ? `, cmd: ${s.triggerCommand}` : ''
        }): ${s.description}`
    )
    .join('\n');

  const fileListSummary =
    workingFiles.length > 0
      ? workingFiles
          .map((f) => `${f.path} (${f.content.split('\n').length} lines)`)
          .join(', ')
      : 'empty project (0 files)';

  const modeDirective = getModeSpecificAgentDirective(
    selectedMode,
    selectedStack
  );

  const subagentRestrictionNote =
    depth >= 1
      ? '\nSUB-AGENT CONSTRAINT: You are running as a depth-1 sub-agent (max 3 steps). Do NOT call "spawn_subagent"; execute your assigned task directly and call "finish_task".\n'
      : '';

  const customSysBlock = customSystemInstruction.trim()
    ? `\n=== USER STUDIO SYSTEM INSTRUCTIONS ===\n${customSystemInstruction.trim()}\n`
    : '';

  const initialCognitiveState = buildCompressedCognitiveState({
    files: workingFiles,
    messages: conversationHistory,
    activeRuleFiles: constitution.activeRuleFiles,
    combinedRulesMarkdown: constitution.combinedRulesMarkdown,
  });

  // Helper to auto-maintain ARCHITECTURE.md when code files change during an autonomous run
  const ensureAutoMaintainedArchitectureMd = (
    currentFiles: ProjectFileItem[],
    objectiveText: string
  ): ProjectFileItem[] => {
    const codeFiles = currentFiles.filter(
      (f) =>
        f.path.toLowerCase() !== 'architecture.md' &&
        f.path.toLowerCase() !== 'agents.md' &&
        f.path.toLowerCase() !== 'claude.md'
    );
    if (codeFiles.length === 0) return currentFiles;

    const existingArch = currentFiles.find(
      (f) => f.path.toLowerCase() === 'architecture.md'
    );
    const currentCcs = buildCompressedCognitiveState({
      files: currentFiles,
      activeRuleFiles: constitution.activeRuleFiles,
      combinedRulesMarkdown: constitution.combinedRulesMarkdown,
    });

    const fileSpecLines = currentCcs.symbolIndex
      .map((s) => {
        const fnSummary =
          s.functions.length > 0 ? ` — fn: ${s.functions.slice(0, 6).join(', ')}` : '';
        const domSummary =
          s.domIdsAndSelectors.length > 0
            ? ` — DOM: ${s.domIdsAndSelectors.slice(0, 5).join(', ')}`
            : '';
        return `- \`${s.path}\` (${s.lineCount} lines)${fnSummary}${domSummary}`;
      })
      .join('\n');

    if (!existingArch) {
      const autoArchMd = `# Planning Architecture\n\n## 1. Product Brief\n${objectiveText.slice(
        0,
        400
      )}\n\n## 2. Technical Architecture & File Specification\n${fileSpecLines}\n\n## 3. Execution Flow\n1. Initialize application state and bind interactive DOM/component handlers.\n2. Process user actions through modular state update functions.\n3. Verify syntax, DOM balance, and runtime behavior in Shadow Sandbox.\n\n## 4. Implementation Task Checklist\n- [x] Scaffold & implement core modules (${codeFiles
        .map((f) => f.path)
        .join(', ')})\n- [x] Verify syntax and runtime behavior in Shadow Sandbox\n`;
      return [...currentFiles, { path: 'ARCHITECTURE.md', content: autoArchMd }];
    }

    // If ARCHITECTURE.md already exists, synchronize Section 2 with the latest codebase file & symbol map
    const updatedArchContent = existingArch.content.includes(
      '## 2. Technical Architecture & File Specification'
    )
      ? existingArch.content.replace(
          /## 2\. Technical Architecture & File Specification[\s\S]*?(?=\n## 3\.|\n## 4\.|$)/i,
          () => `## 2. Technical Architecture & File Specification\n${fileSpecLines}\n`
        )
      : `${existingArch.content.trimEnd()}\n\n## 2. Technical Architecture & File Specification\n${fileSpecLines}\n`;

    return currentFiles.map((f) =>
      f.path.toLowerCase() === 'architecture.md'
        ? { ...f, path: 'ARCHITECTURE.md', content: updatedArchContent }
        : f
    );
  };

  // The init message uses id `msg_agent_init_*` so compressAgentTranscript always pins it verbatim!
  const loopMessages: ChatMessage[] = [
    ...conversationHistory.filter((m) => !m.isError && !m.excludeFromHistory),
    {
      id: `msg_agent_init_${Date.now()}`,
      role: 'user',
      content: `${UNIVERSAL_AGENT_ACI_SYSTEM_PROMPT}${subagentRestrictionNote}${customSysBlock}

=== MODE & STACK DIRECTIVE ===
${modeDirective}

=== CONSTITUTIONAL MEMORY (AGENTS.md / CLAUDE.md) ===
${constitution.combinedRulesMarkdown}

${formatCognitiveStateForPrompt(initialCognitiveState)}

=== AVAILABLE PROGRESSIVE SKILLS (Call "load_skill" to read full instructions) ===
${skillsCatalogSummary}

Current Workspace Files: ${fileListSummary}

User Objective:
${expandedPrompt}`,
      timestamp: Date.now(),
      modelCustomName: activeProfile.customName,
    },
  ];

  let consecutiveJsonErrors = 0;

  for (let step = 1; step <= maxSteps; step++) {
    if (signal.aborted) {
      break;
    }

    const stepCognitiveState = buildCompressedCognitiveState({
      files: workingFiles,
      messages: loopMessages,
      activeRuleFiles: constitution.activeRuleFiles,
      combinedRulesMarkdown: constitution.combinedRulesMarkdown,
    });
    const compressedHistory = compressAgentTranscript(
      loopMessages,
      24000,
      stepCognitiveState
    );

    const response = await executeByokChatCompletion({
      provider: activeProfile.provider,
      apiFormat: activeProfile.apiFormat,
      modelId: activeProfile.modelId,
      endpointUrl: activeProfile.endpointUrl,
      rawApiKey: secretBundle.rawApiKey,
      messages: compressedHistory,
      workspaceId: 'code-chat',
      workspaceName: 'Chat & Code Autonomous Agent',
      creativity: 0.2,
      replyLength: 8192, // Raised to 8192 so tool calls and multi-line patches do not truncate
      customHeadersJson: secretBundle.customHeadersJson,
      optionalParamsJson: activeProfile.optionalParamsJson,
      signal,
      scopeOverride: 'code-agent',
      onPartialUpdate: onStreamingToken,
    });

    if (response.wasAborted || signal.aborted) {
      break;
    }

    // Fallback: if the model also emitted raw `// filepath:` fenced code blocks alongside or without `<agent_action>`,
    // extract and merge them into `workingFiles` (respecting Plan mode's ARCHITECTURE.md / AGENTS.md restriction).
    const rawFallbackBlocks = extractFilepathBlocksFromMarkdown(
      response.content
    );
    const fallbackBlocks =
      selectedMode === 'Plan'
        ? rawFallbackBlocks.filter((item) => {
            const lower = item.path.toLowerCase();
            return lower === 'architecture.md' || lower === 'agents.md';
          })
        : rawFallbackBlocks;
    if (fallbackBlocks.length > 0) {
      const map = new Map(workingFiles.map((f) => [f.path, f.content]));
      for (const item of fallbackBlocks) {
        const canonical =
          item.path.toLowerCase() === 'architecture.md'
            ? 'ARCHITECTURE.md'
            : item.path.toLowerCase() === 'agents.md'
            ? 'AGENTS.md'
            : item.path;
        map.set(canonical, item.content);
      }
      workingFiles = Array.from(map.entries()).map(([path, content]) => ({
        path,
        content,
      }));
    }

    const { toolCall, parseError, cleanDisplayMarkdown } = parseAgentResponse(
      response.content
    );

    // Requirement A.4: If `<agent_action>` has invalid or truncated JSON, send an error observation and retry (max 2 consecutive retries)
    if (parseError) {
      consecutiveJsonErrors += 1;
      traces.push({
        stepNumber: step,
        maxSteps,
        depth,
        tool: 'edit_file',
        thought: `Invalid or truncated <agent_action> JSON (retry ${consecutiveJsonErrors}/2)`,
        outputPreview: parseError,
        success: false,
        skillBadge: depth > 0 ? 'SUB-AGENT' : 'JSON RETRY',
      });
      onStepUpdate([...traces], workingFiles);

      if (consecutiveJsonErrors > 2) {
        return {
          finalSummaryMarkdown: `Agent stopped after ${consecutiveJsonErrors} consecutive malformed or truncated \`<agent_action>\` JSON responses. Last error: ${parseError}`,
          finalFiles: workingFiles,
          traces,
          cognitiveState: buildCompressedCognitiveState({
            files: workingFiles,
            messages: loopMessages,
            activeRuleFiles: constitution.activeRuleFiles,
            combinedRulesMarkdown: constitution.combinedRulesMarkdown,
          }),
        };
      }

      loopMessages.push(
        {
          id: `msg_agent_badjson_${step}_${Date.now()}`,
          role: 'assistant',
          content: response.content,
          timestamp: Date.now(),
          modelCustomName: activeProfile.customName,
        },
        {
          id: `msg_agent_json_obs_${step}_${Date.now()}`,
          role: 'user',
          content: `[Tool Observation — JSON Parse Error (Retry ${consecutiveJsonErrors}/2)]:\n${parseError}\n\nPlease retry with valid JSON inside <agent_action>...</agent_action>. For files over ~150 lines, use "edit_file" or "apply_patch" instead of "write_file" so the JSON payload stays compact and does not truncate.`,
          timestamp: Date.now(),
          modelCustomName: 'Virtual ACI Observer',
        }
      );
      continue;
    }

    consecutiveJsonErrors = 0;

    // If the model answered directly without an <agent_action> block, return its response
    if (!toolCall) {
      if (fallbackBlocks.length > 0) {
        workingFiles = ensureAutoMaintainedArchitectureMd(
          workingFiles,
          expandedPrompt
        );
        traces.push({
          stepNumber: step,
          maxSteps,
          depth,
          tool: 'write_file',
          thought: `Extracted ${fallbackBlocks.length} file block(s) from model response.`,
          targetPath: fallbackBlocks.map((b) => b.path).join(', '),
          outputPreview: `Staged ${fallbackBlocks.map((b) => b.path).join(', ')}`,
          success: true,
          skillBadge: depth > 0 ? 'SUB-AGENT' : undefined,
        });
        onStepUpdate([...traces], workingFiles);
      }
      return {
        finalSummaryMarkdown: cleanDisplayMarkdown || response.content,
        finalFiles: workingFiles,
        traces,
        cognitiveState: buildCompressedCognitiveState({
          files: workingFiles,
          messages: loopMessages,
          activeRuleFiles: constitution.activeRuleFiles,
          combinedRulesMarkdown: constitution.combinedRulesMarkdown,
        }),
      };
    }

    // Handle finish_task
    if (toolCall.tool === 'finish_task') {
      if (depth === 0 && selectedMode !== 'Plan') {
        workingFiles = ensureAutoMaintainedArchitectureMd(
          workingFiles,
          expandedPrompt
        );
      }
      traces.push({
        stepNumber: step,
        maxSteps,
        depth,
        tool: 'finish_task',
        thought: toolCall.thought || 'All tasks verified and complete.',
        outputPreview: toolCall.args.summary || 'Task finished.',
        success: true,
        skillBadge: depth > 0 ? 'SUB-AGENT' : undefined,
      });
      onStepUpdate([...traces], workingFiles);

      return {
        finalSummaryMarkdown:
          toolCall.args.summary ||
          cleanDisplayMarkdown ||
          'Completed autonomous code updates and verified workspace state.',
        finalFiles: workingFiles,
        traces,
        cognitiveState: buildCompressedCognitiveState({
          files: workingFiles,
          messages: loopMessages,
          activeRuleFiles: constitution.activeRuleFiles,
          combinedRulesMarkdown: constitution.combinedRulesMarkdown,
        }),
      };
    }

    // Requirement A.5: Handle Google Antigravity `spawn_subagent` with strict depth cap (max depth 1, max 3 steps)
    if (toolCall.tool === 'spawn_subagent') {
      if (depth >= 1) {
        const depthErr =
          'Error: Sub-agents cannot spawn nested sub-agents (max depth 1). Complete the assigned sub-task directly using edit_file, apply_patch, or write_file.';
        traces.push({
          stepNumber: step,
          maxSteps,
          depth,
          tool: 'spawn_subagent',
          thought: toolCall.thought || 'Attempted nested sub-agent spawn',
          outputPreview: depthErr,
          success: false,
          skillBadge: 'SUB-AGENT',
        });
        onStepUpdate([...traces], workingFiles);

        loopMessages.push(
          {
            id: `msg_agent_act_${step}_${Date.now()}`,
            role: 'assistant',
            content: response.content,
            timestamp: Date.now(),
            modelCustomName: activeProfile.customName,
          },
          {
            id: `msg_agent_obs_${step}_${Date.now()}`,
            role: 'user',
            content: `[Tool Observation — spawn_subagent]:\n${depthErr}`,
            timestamp: Date.now(),
            modelCustomName: 'Virtual ACI Observer',
          }
        );
        continue;
      }

      const role = toolCall.args.subagentRole || 'frontend-ui';
      const subTask =
        toolCall.args.subagentTask || 'Implement assigned module';

      traces.push({
        stepNumber: step,
        maxSteps,
        depth,
        tool: 'spawn_subagent',
        thought: toolCall.thought || `Delegating to ${role} sub-agent (max 3 steps)`,
        targetPath: role,
        outputPreview: `Starting sub-agent (${role}): ${subTask.slice(0, 140)}`,
        success: true,
        skillBadge: 'SUB-AGENT',
      });
      onStepUpdate([...traces], workingFiles);

      const baseTraceLen = traces.length;

      const subResult = await runAutonomousCodingAgentLoop({
        userPrompt: `[ANTIGRAVITY SUB-AGENT ROLE: ${role.toUpperCase()}]\nExecute this isolated sub-task (max 3 steps, do not call spawn_subagent) and call finish_task when done:\n${subTask}`,
        initialFiles: workingFiles,
        activeProfile,
        secretBundle,
        conversationHistory: [],
        selectedMode,
        selectedStack,
        customSystemInstruction,
        maxSteps: 3, // Bounded 3-step sub-agent execution
        depth: depth + 1, // Depth 1 prevents nested sub-agent spawning
        signal,
        onStepUpdate: (subTraces, updatedSubFiles) => {
          workingFiles = updatedSubFiles;
          const badgedSubTraces: AgentStepTrace[] = subTraces.map((st) => ({
            ...st,
            stepNumber: step,
            maxSteps,
            depth: depth + 1,
            thought: `[${role}] ${st.thought}`,
            skillBadge: 'SUB-AGENT',
          }));
          traces.splice(
            baseTraceLen,
            traces.length - baseTraceLen,
            ...badgedSubTraces
          );
          onStepUpdate([...traces], workingFiles);
        },
      });

      workingFiles = subResult.finalFiles;
      const obs = `Sub-Agent (${role}) finished: ${subResult.finalSummaryMarkdown}`;

      loopMessages.push(
        {
          id: `msg_agent_act_${step}_${Date.now()}`,
          role: 'assistant',
          content: response.content,
          timestamp: Date.now(),
          modelCustomName: activeProfile.customName,
        },
        {
          id: `msg_agent_obs_${step}_${Date.now()}`,
          role: 'user',
          content: `[Tool Observation — spawn_subagent]:\n${obs}`,
          timestamp: Date.now(),
          modelCustomName: 'Shadow Sandbox Observer',
        }
      );
      continue;
    }

    // Requirement A.7: Handle Shadow Sandbox Verification (`verify_preview`) including `not_verified`
    if (toolCall.tool === 'verify_preview') {
      const verification = await verifyProjectInShadowSandbox(workingFiles);
      const obsText =
        verification.status === 'passed'
          ? 'Shadow Sandbox Verification PASSED: 0 syntax errors, 0 runtime errors.'
          : verification.status === 'not_verified'
          ? `Shadow Sandbox Verification NOT VERIFIED: ${
              verification.notVerifiedReason ||
              'Project uses TypeScript/JSX/Next.js modules that cannot be verified in a plain browser iframe.'
            }`
          : `Shadow Sandbox Verification FAILED:\nSyntax Errors: ${
              verification.syntaxErrors.join('; ') || 'none'
            }\nRuntime Errors: ${
              verification.runtimeErrors.join('; ') || 'none'
            }`;

      traces.push({
        stepNumber: step,
        maxSteps,
        depth,
        tool: 'verify_preview',
        thought:
          toolCall.thought || 'Verifying live DOM & JS in Shadow Sandbox...',
        outputPreview: obsText,
        success: verification.status !== 'failed',
        skillBadge:
          depth > 0
            ? 'SUB-AGENT'
            : verification.status === 'not_verified'
            ? 'NOT VERIFIED'
            : undefined,
      });
      onStepUpdate([...traces], workingFiles);

      const followUpGuidance =
        verification.status === 'passed'
          ? 'Verification succeeded! You may now call "finish_task".'
          : verification.status === 'not_verified'
          ? 'Note: Browser iframe verification is not applicable for TypeScript/JSX/Next.js files (0 JS syntax errors found). Review your code carefully and call "finish_task" when ready.'
          : 'Please inspect the error above and fix the offending file using "edit_file" or "apply_patch".';

      loopMessages.push(
        {
          id: `msg_agent_act_${step}_${Date.now()}`,
          role: 'assistant',
          content: response.content,
          timestamp: Date.now(),
          modelCustomName: activeProfile.customName,
        },
        {
          id: `msg_agent_obs_${step}_${Date.now()}`,
          role: 'user',
          content: `[Tool Observation — verify_preview]:\n${obsText}\n\n${followUpGuidance}`,
          timestamp: Date.now(),
          modelCustomName: 'Shadow Sandbox Observer',
        }
      );
      continue;
    }

    if (toolCall.tool === 'run_tests') {
      const testRun = await runProjectTestsInSandbox(workingFiles);
      const resultLines = testRun.testResults
        .map(
          (r) =>
            `${r.passed ? 'PASS' : 'FAIL'} ${r.name}${
              r.error ? ` — ${r.error}` : ''
            }`
        )
        .join('\n');
      const logsBlock =
        testRun.consoleLogs.length > 0
          ? `\nConsole:\n${testRun.consoleLogs.slice(0, 12).join('\n')}`
          : '';
      const obsText = `Sandbox Test Suite ${testRun.status.toUpperCase()} (${testRun.passedCount}/${testRun.totalCount} passed in ${testRun.durationMs}ms):\n${resultLines}${logsBlock}`;

      traces.push({
        stepNumber: step,
        maxSteps,
        depth,
        tool: 'run_tests',
        thought: toolCall.thought || 'Running sandboxed compiler & test suite...',
        outputPreview: obsText.slice(0, 240),
        success: testRun.status === 'passed',
        skillBadge:
          depth > 0
            ? 'SUB-AGENT'
            : testRun.status === 'passed'
            ? 'TESTS PASS'
            : 'TESTS FAIL',
      });
      onStepUpdate([...traces], workingFiles);

      loopMessages.push(
        {
          id: `msg_agent_act_${step}_${Date.now()}`,
          role: 'assistant',
          content: response.content,
          timestamp: Date.now(),
          modelCustomName: activeProfile.customName,
        },
        {
          id: `msg_agent_obs_${step}_${Date.now()}`,
          role: 'user',
          content: `[Tool Observation — run_tests]:\n${obsText}\n\n${
            testRun.status === 'passed'
              ? 'All tests passed! You may now call "finish_task".'
              : 'One or more tests or compile checks failed. Fix the offending code and re-run "run_tests".'
          }`,
          timestamp: Date.now(),
          modelCustomName: 'Shadow Sandbox Observer',
        }
      );
      continue;
    }

    // Execute Virtual ACI File/Skill/Memory Tool (enforces Plan mode file guard when selectedMode === 'Plan')
    const { nextFiles, result } = executeVirtualAciTool(
      toolCall,
      workingFiles,
      availableSkills,
      selectedMode
    );
    workingFiles = nextFiles;

    const badge =
      depth > 0
        ? 'SUB-AGENT'
        : toolCall.tool === 'apply_patch'
        ? 'CODEX PATCH'
        : toolCall.tool === 'load_skill'
        ? 'CLAUDE SKILL'
        : toolCall.tool === 'todo_write'
        ? 'TASK PLAN'
        : toolCall.tool === 'save_memory'
        ? 'AGENTS.MD MEMORY'
        : undefined;

    traces.push({
      stepNumber: step,
      maxSteps,
      depth,
      tool: toolCall.tool,
      thought: toolCall.thought || `Executed ${toolCall.tool}`,
      targetPath:
        result.mutatedPath || toolCall.args.path || toolCall.args.skillName,
      outputPreview: result.output.slice(0, 240),
      success: result.success,
      linesAdded: result.linesAdded,
      linesRemoved: result.linesRemoved,
      skillBadge: badge,
    });
    onStepUpdate([...traces], workingFiles);

    loopMessages.push(
      {
        id: `msg_agent_act_${step}_${Date.now()}`,
        role: 'assistant',
        content: response.content,
        timestamp: Date.now(),
        modelCustomName: activeProfile.customName,
      },
      {
        id: `msg_agent_obs_${step}_${Date.now()}`,
        role: 'user',
        content: `[Tool Observation — ${toolCall.tool}]:\n${result.output}`,
        timestamp: Date.now(),
        modelCustomName: 'Virtual ACI Observer',
      }
    );
  }

  // Requirement B.11: If aborted via Stop button, return partial staged work immediately
  if (signal.aborted) {
    const touchedFiles = Array.from(
      new Set(traces.map((t) => t.targetPath).filter(Boolean))
    );
    return {
      finalSummaryMarkdown: `Agent turn stopped by user at step ${
        traces.filter((t) => (t.depth || 0) === 0).length
      } / ${maxSteps}.${
        touchedFiles.length > 0
          ? ` Partial changes across **${touchedFiles.join(', ')}** are saved for your review.`
          : ''
      }`,
      finalFiles: workingFiles,
      traces,
      cognitiveState: buildCompressedCognitiveState({
        files: workingFiles,
        messages: loopMessages,
        activeRuleFiles: constitution.activeRuleFiles,
        combinedRulesMarkdown: constitution.combinedRulesMarkdown,
      }),
    };
  }

  // Requirement B.10: Step cap reached — run a final verify (for depth 0) and summarize what is done and what remains
  if (depth === 0 && workingFiles.length > 0) {
    if (selectedMode !== 'Plan') {
      workingFiles = ensureAutoMaintainedArchitectureMd(
        workingFiles,
        expandedPrompt
      );
    }
    const finalVerification = await verifyProjectInShadowSandbox(workingFiles);
    const verifySummary =
      finalVerification.status === 'passed'
        ? 'Final Shadow Sandbox Verification: PASSED (0 syntax/runtime errors).'
        : finalVerification.status === 'not_verified'
        ? `Final Shadow Sandbox Verification: NOT VERIFIED (${
            finalVerification.notVerifiedReason || 'TS/JSX/Next.js modules'
          }).`
        : `Final Shadow Sandbox Verification: FAILED (${[
            ...finalVerification.syntaxErrors,
            ...finalVerification.runtimeErrors,
          ].join('; ')}).`;

    traces.push({
      stepNumber: maxSteps,
      maxSteps,
      depth: 0,
      tool: 'verify_preview',
      thought: `Step cap (${maxSteps} / ${maxSteps}) reached — running final verification check`,
      outputPreview: verifySummary,
      success: finalVerification.status !== 'failed',
      skillBadge:
        finalVerification.status === 'not_verified'
          ? 'NOT VERIFIED'
          : 'FINAL VERIFY',
    });
    onStepUpdate([...traces], workingFiles);

    const modifiedFiles = Array.from(
      new Set(
        traces
          .filter(
            (t) =>
              t.success &&
              (t.tool === 'write_file' ||
                t.tool === 'edit_file' ||
                t.tool === 'apply_patch' ||
                t.tool === 'delete_file' ||
                t.tool === 'todo_write' ||
                t.tool === 'save_memory')
          )
          .map((t) => t.targetPath)
          .filter(Boolean)
      )
    );

    const archFile = workingFiles.find(
      (f) => f.path.toLowerCase() === 'architecture.md'
    );
    const remainingTodos = archFile
      ? archFile.content
          .split('\n')
          .filter((l) => /^\s*-\s*\[\s\]\s+/.test(l))
          .map((l) => l.trim())
      : [];

    const doneSection =
      modifiedFiles.length > 0
        ? `**Completed & Updated Files:** ${modifiedFiles.join(', ')}`
        : '**Completed Steps:** Inspected workspace files and context.';
    const remainingSection =
      remainingTodos.length > 0
        ? `\n\n**Remaining Tasks in ARCHITECTURE.md:**\n${remainingTodos.join(
            '\n'
          )}`
        : finalVerification.status === 'failed'
        ? `\n\n**Remaining Work:** Resolve verification errors (${[
            ...finalVerification.syntaxErrors,
            ...finalVerification.runtimeErrors,
          ].join('; ')}).`
        : '\n\n**Remaining Work:** Review changes in the Codebase diff viewer or continue with another prompt.';

    return {
      finalSummaryMarkdown: `Reached step cap (**Step ${maxSteps} / ${maxSteps}**).\n\n${doneSection}\n- ${verifySummary}${remainingSection}`,
      finalFiles: workingFiles,
      traces,
      cognitiveState: buildCompressedCognitiveState({
        files: workingFiles,
        messages: loopMessages,
        activeRuleFiles: constitution.activeRuleFiles,
        combinedRulesMarkdown: constitution.combinedRulesMarkdown,
      }),
    };
  }

  return {
    finalSummaryMarkdown:
      traces.length > 0
        ? `Executed ${traces.length} step(s) (cap ${maxSteps}) across ${workingFiles.length} project file(s).`
        : 'Agent run stopped.',
    finalFiles: workingFiles,
    traces,
    cognitiveState: buildCompressedCognitiveState({
      files: workingFiles,
      messages: loopMessages,
      activeRuleFiles: constitution.activeRuleFiles,
      combinedRulesMarkdown: constitution.combinedRulesMarkdown,
    }),
  };
}
