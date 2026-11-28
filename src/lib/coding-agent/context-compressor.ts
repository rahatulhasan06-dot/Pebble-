import { ChatMessage } from '@/lib/types';
import { ProjectFileItem } from './project-files';

export interface FileSymbolDigest {
  path: string;
  lineCount: number;
  charCount: number;
  functions: string[];
  classesAndComponents: string[];
  exports: string[];
  domIdsAndSelectors: string[];
}

export interface CompressedCognitiveState {
  generatedAt: number;
  activeRuleFiles: string[];
  constitutionalRuleCount: number;
  constitutionalRulesPreview: string[];
  symbolIndex: FileSymbolDigest[];
  totalSymbolsExtracted: number;
  completedTasks: string[];
  pendingTasks: string[];
  rawTranscriptTokens: number;
  compressedMemoryTokens: number;
  savedPercent: number;
}

/**
 * Extracts lightweight AST / symbol index (functions, classes/components, exports, DOM IDs)
 * from a workspace file without external compiler overhead.
 */
export function extractFileSymbolDigest(file: ProjectFileItem): FileSymbolDigest {
  const content = file.content || '';
  const lines = content.split('\n');

  const functions = new Set<string>();
  const classesAndComponents = new Set<string>();
  const exports = new Set<string>();
  const domIdsAndSelectors = new Set<string>();

  // Match JS/TS/Python function declarations & arrow functions
  const fnRegexes = [
    /\bfunction\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g,
    /\b(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/g,
    /\bdef\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/g,
  ];
  for (const rx of fnRegexes) {
    let m: RegExpExecArray | null;
    while ((m = rx.exec(content)) !== null) {
      if (m[1]) {
        if (/^[A-Z]/.test(m[1])) {
          classesAndComponents.add(m[1]);
        } else {
          functions.add(m[1]);
        }
      }
    }
  }

  // Match classes, interfaces, types
  const classRegex = /\b(?:class|interface|type)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
  let cm: RegExpExecArray | null;
  while ((cm = classRegex.exec(content)) !== null) {
    if (cm[1]) classesAndComponents.add(cm[1]);
  }

  // Match exports
  const exportRegex =
    /\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|const|let|class|interface|type)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
  let em: RegExpExecArray | null;
  while ((em = exportRegex.exec(content)) !== null) {
    if (em[1]) exports.add(em[1]);
  }

  // Match HTML id="..." and getElementById / querySelector
  const htmlIdRegex = /\bid=["']([A-Za-z0-9_-]+)["']/g;
  let hm: RegExpExecArray | null;
  while ((hm = htmlIdRegex.exec(content)) !== null) {
    if (hm[1]) domIdsAndSelectors.add(`#${hm[1]}`);
  }
  const domQueryRegex =
    /\b(?:getElementById|querySelector)\s*\(\s*["']([^"']+)["']\s*\)/g;
  let dm: RegExpExecArray | null;
  while ((dm = domQueryRegex.exec(content)) !== null) {
    if (dm[1]) {
      const sel = dm[1].startsWith('#') || dm[1].startsWith('.') ? dm[1] : `#${dm[1]}`;
      domIdsAndSelectors.add(sel);
    }
  }

  return {
    path: file.path,
    lineCount: lines.length,
    charCount: content.length,
    functions: Array.from(functions).slice(0, 14),
    classesAndComponents: Array.from(classesAndComponents).slice(0, 10),
    exports: Array.from(exports).slice(0, 10),
    domIdsAndSelectors: Array.from(domIdsAndSelectors).slice(0, 14),
  };
}

/**
 * Builds the structured Agent Cognitive Compressor (ACC) state snapshot
 * (Constitutional rules, AST/Symbol map, ARCHITECTURE.md task checklist, and token savings).
 */
export function buildCompressedCognitiveState(params: {
  files: ProjectFileItem[];
  messages?: ChatMessage[];
  activeRuleFiles?: string[];
  combinedRulesMarkdown?: string;
}): CompressedCognitiveState {
  const {
    files,
    messages = [],
    activeRuleFiles = [],
    combinedRulesMarkdown = '',
  } = params;

  const estimateTokens = (text: string) => Math.max(1, Math.ceil(text.length / 4));

  const codeFiles = files.filter(
    (f) =>
      f.path.toLowerCase() !== 'architecture.md' &&
      f.path.toLowerCase() !== 'agents.md' &&
      f.path.toLowerCase() !== 'claude.md'
  );

  const symbolIndex = codeFiles.map((f) => extractFileSymbolDigest(f));
  const totalSymbolsExtracted = symbolIndex.reduce(
    (acc, item) =>
      acc +
      item.functions.length +
      item.classesAndComponents.length +
      item.exports.length +
      item.domIdsAndSelectors.length,
    0
  );

  // Extract bullet rules from AGENTS.md / CLAUDE.md
  const ruleLines = combinedRulesMarkdown
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('- ') || l.startsWith('* ') || /^\d+\.\s+/.test(l))
    .map((l) => l.replace(/^[-*]\s+|\d+\.\s+/, '').trim())
    .filter(Boolean);

  // Extract checklist status from ARCHITECTURE.md
  const archFile = files.find((f) => f.path.toLowerCase() === 'architecture.md');
  const completedTasks: string[] = [];
  const pendingTasks: string[] = [];
  if (archFile) {
    for (const line of archFile.content.split('\n')) {
      const m = line.match(/^\s*-\s*\[([ xX])\]\s*(.+)$/);
      if (m) {
        if (m[1].toLowerCase() === 'x') {
          completedTasks.push(m[2].trim());
        } else {
          pendingTasks.push(m[2].trim());
        }
      }
    }
  }

  const rawSourceChars = files.reduce((s, f) => s + f.content.length, 0);
  const rawMsgChars = messages.reduce(
    (s, m) => s + (m.llmPromptOverride || m.content || '').length,
    0
  );
  const rawTranscriptTokens = estimateTokens(
    String.fromCharCode(32).repeat(Math.min(250000, rawSourceChars + rawMsgChars))
  );

  const ccsDigestString = symbolIndex
    .map(
      (s) =>
        `${s.path}(${s.lineCount}L): fn=[${s.functions.join(',')}] dom=[${s.domIdsAndSelectors.join(',')}]`
    )
    .join('\n');

  const compressedMemoryTokens = estimateTokens(
    ccsDigestString +
      ruleLines.slice(0, 12).join('\n') +
      pendingTasks.join('\n') +
      completedTasks.join('\n')
  );

  const savedPercent =
    rawTranscriptTokens > compressedMemoryTokens
      ? Math.min(
          94,
          Math.max(
            12,
            Math.round(
              ((rawTranscriptTokens - compressedMemoryTokens) /
                Math.max(1, rawTranscriptTokens)) *
                100
            )
          )
        )
      : 0;

  return {
    generatedAt: Date.now(),
    activeRuleFiles,
    constitutionalRuleCount: ruleLines.length,
    constitutionalRulesPreview: ruleLines.slice(0, 8),
    symbolIndex,
    totalSymbolsExtracted,
    completedTasks,
    pendingTasks,
    rawTranscriptTokens,
    compressedMemoryTokens,
    savedPercent,
  };
}

/**
 * Formats a compact, high-signal Compressed Cognitive State (CCS) block for LLM working memory.
 */
export function formatCognitiveStateForPrompt(
  ccs: CompressedCognitiveState
): string {
  const symbolLines =
    ccs.symbolIndex.length > 0
      ? ccs.symbolIndex
          .map((s) => {
            const parts: string[] = [`${s.lineCount} lines`];
            if (s.functions.length > 0) {
              parts.push(`fn: ${s.functions.slice(0, 8).join(', ')}`);
            }
            if (s.classesAndComponents.length > 0) {
              parts.push(
                `components/types: ${s.classesAndComponents.slice(0, 6).join(', ')}`
              );
            }
            if (s.domIdsAndSelectors.length > 0) {
              parts.push(`DOM: ${s.domIdsAndSelectors.slice(0, 8).join(', ')}`);
            }
            return `- ${s.path} (${parts.join(' | ')})`;
          })
          .join('\n')
      : '- (empty workspace — 0 code files)';

  const taskSummary =
    ccs.completedTasks.length + ccs.pendingTasks.length > 0
      ? `Completed (${ccs.completedTasks.length}): ${
          ccs.completedTasks.slice(0, 5).join('; ') || 'none'
        }\nPending (${ccs.pendingTasks.length}): ${
          ccs.pendingTasks.slice(0, 6).join('; ') || 'none'
        }`
      : 'No active ARCHITECTURE.md checklist items yet.';

  return `=== COMPRESSED COGNITIVE STATE (ACC WORKING MEMORY) ===
Symbol & AST Index (${ccs.totalSymbolsExtracted} symbols across ${ccs.symbolIndex.length} files):
${symbolLines}
Task Graph Progress:
${taskSummary}`;
}

/**
 * Compresses older tool-output and conversation messages in an autonomous agent loop
 * so the context window never overflows while ALWAYS pinning the agent initialization
 * message (tool protocol, objective, constitution, skills catalog) verbatim alongside
 * the latest 4 steps and optional Compressed Cognitive State (CCS).
 */
export function compressAgentTranscript(
  messages: ChatMessage[],
  maxTokenEstimate = 24000,
  cognitiveState?: CompressedCognitiveState
): ChatMessage[] {
  const estimateTokens = (text: string) => Math.ceil(text.length / 4);
  const totalTokens = messages.reduce(
    (sum, m) => sum + estimateTokens(m.llmPromptOverride || m.content),
    0
  );

  if (totalTokens <= maxTokenEstimate || messages.length <= 6) {
    return messages;
  }

  // Locate the pinned agent initialization message (contains protocol, constitution, skills, objective).
  const pinnedInitIndex = messages.findIndex((m) =>
    m.id.startsWith('msg_agent_init_')
  );
  const effectivePinIndex = pinnedInitIndex >= 0 ? pinnedInitIndex : 0;
  const pinnedInitMessage = messages[effectivePinIndex];

  const tailStartIndex = Math.max(effectivePinIndex + 1, messages.length - 4);
  const tail = messages.slice(tailStartIndex);

  // Compress any prior chat history before pinnedInitMessage and any older loop steps between pinnedInitMessage and tail
  const beforeInit = messages.slice(0, effectivePinIndex);
  const betweenInitAndTail = messages.slice(
    effectivePinIndex + 1,
    tailStartIndex
  );

  const result: ChatMessage[] = [];

  if (beforeInit.length > 0) {
    const priorLines = beforeInit.map((m, idx) => {
      const raw = (m.llmPromptOverride || m.content)
        .replace(/\s+/g, ' ')
        .trim();
      return `[Prior Chat ${idx + 1} ${m.role.toUpperCase()}]: ${raw.slice(
        0,
        200
      )}${raw.length > 200 ? '...' : ''}`;
    });
    result.push({
      id: `msg_compressed_chat_${Date.now()}`,
      role: 'user',
      content: `[Compressed Prior Conversation History (${beforeInit.length} messages)]:\n${priorLines.join('\n')}`,
      timestamp: Date.now(),
      modelCustomName: 'Context Compressor',
    });
  }

  // Always preserve the pinned init message 100% verbatim
  result.push(pinnedInitMessage);

  if (betweenInitAndTail.length > 0) {
    const digestLines = betweenInitAndTail.map((m, idx) => {
      const raw = (m.llmPromptOverride || m.content)
        .replace(/\s+/g, ' ')
        .trim();
      return `[Step ${idx + 1} ${m.role.toUpperCase()}]: ${raw.slice(0, 220)}${
        raw.length > 220 ? '...' : ''
      }`;
    });

    const ccsBlock = cognitiveState
      ? `\n\n${formatCognitiveStateForPrompt(cognitiveState)}`
      : '';

    result.push({
      id: `msg_compressed_steps_${Date.now()}`,
      role: 'user',
      content: `[Agent Cognitive Compressor — Condensed ${betweenInitAndTail.length} Earlier ReAct Steps]:\n${digestLines.join('\n')}${ccsBlock}`,
      timestamp: Date.now(),
      modelCustomName: 'Agent Cognitive Compressor',
    });
  }

  result.push(...tail);
  return result;
}
