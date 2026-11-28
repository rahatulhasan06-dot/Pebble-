import { ProjectFileItem } from './project-files';

export interface ParsedAgentSkill {
  id: string;
  name: string;
  description: string;
  sourceFile: string;
  ecosystem: 'claude' | 'codex' | 'antigravity' | 'builtin';
  triggerCommand?: string; // e.g., "/review" or "/init"
  fullInstructions: string;
}

export interface ConstitutionalContext {
  combinedRulesMarkdown: string;
  activeRuleFiles: string[];
  totalBytes: number;
}

const CONSTITUTIONAL_FILENAMES = new Set([
  'agents.md',
  'agents.override.md',
  'claude.md',
  'gemini.md',
  '.cursorrules',
  '.antigravity/rules.md',
]);

/**
 * Built-in Universal Skills combining Claude Code, Codex, and Antigravity capabilities
 * so the solo workspace has full agentic skills even on a brand-new empty project.
 */
export const BUILTIN_UNIVERSAL_SKILLS: ParsedAgentSkill[] = [
  {
    id: 'skill-init-constitution',
    name: 'Initialize Agent Constitution (/init)',
    description:
      'Generates a unified AGENTS.md & CLAUDE.md constitutional file documenting tech stack, conventions, and verification rules.',
    sourceFile: 'builtin://init',
    ecosystem: 'claude',
    triggerCommand: '/init',
    fullInstructions: `Analyze all files in the workspace. Create or update "AGENTS.md" (which also serves as CLAUDE.md) containing:
1. Project Overview & Tech Stack
2. File Structure & Module Boundaries
3. Coding Conventions & Warm Apricot UI Rules
4. Verification & Shadow Sandbox Testing Checklist`,
  },
  {
    id: 'skill-codex-patch-review',
    name: 'Staff Security & Bug Audit (/review)',
    description:
      'Executes a Codex/Claude-style line-by-line bug, XSS, accessibility, and race-condition review across all project files.',
    sourceFile: 'builtin://review',
    ecosystem: 'codex',
    triggerCommand: '/review',
    fullInstructions: `Perform a rigorous Staff Engineer code review:
1. Call list_files and read_file on all key modules.
2. Check for broken event handlers, missing null checks, layout overflow at 390px, and XSS risks.
3. Fix any defects found using edit_file or apply_patch and verify with verify_preview.`,
  },
  {
    id: 'skill-antigravity-parallel-architect',
    name: 'Antigravity Multi-Agent Full-Stack Builder (/architect)',
    description:
      'Decomposes a complex feature into UI, State/Logic, and QA sub-tasks, delegating to parallel sub-agents and syncing ARCHITECTURE.md.',
    sourceFile: 'builtin://architect',
    ecosystem: 'antigravity',
    triggerCommand: '/architect',
    fullInstructions: `Operate as Google Antigravity Manager View:
1. First update ARCHITECTURE.md with a numbered Execution Plan and task checklist via todo_write or write_file.
2. Use spawn_subagent or sequential tool calls to build the HTML structure, CSS design system, and JS state logic.
3. Run verify_preview to confirm zero runtime errors.`,
  },
  {
    id: 'skill-tdd-self-heal',
    name: 'Autonomous Self-Healing Test Loop (/fix)',
    description:
      'Runs Shadow Sandbox verification, inspects console/runtime stack traces, and patches bugs until 0 errors remain.',
    sourceFile: 'builtin://fix',
    ecosystem: 'claude',
    triggerCommand: '/fix',
    fullInstructions: `1. Immediately invoke verify_preview to capture any SyntaxError or runtime console.error.
2. Read the offending file around the line number.
3. Apply a minimal surgical fix via edit_file or apply_patch.
4. Re-run verify_preview until it passes with 0 errors.`,
  },
  {
    id: 'skill-security-audit',
    name: 'Security & Trust-Boundary Audit (/security-audit)',
    description:
      'Audits code for trust-boundary violations, DOM XSS, unsafe storage, and missing input validation, applying minimal fixes.',
    sourceFile: 'builtin://security-audit',
    ecosystem: 'codex',
    triggerCommand: '/security-audit',
    fullInstructions: `Perform a defensive, source-first security review:
1. Inspect all files for untrusted inputs reaching innerHTML, eval, URL redirects, or unvalidated storage reads.
2. Verify that every state-changing action validates inputs and escapes output safely.
3. Patch any confirmed trust-boundary defect with the smallest effective fix and run verify_preview.`,
  },
  {
    id: 'skill-context-compact',
    name: 'Cascade Context & Architecture Compactor (/compact)',
    description:
      'Summarizes active project state, completed milestones, and architectural invariants into AGENTS.md and ARCHITECTURE.md.',
    sourceFile: 'builtin://compact',
    ecosystem: 'antigravity',
    triggerCommand: '/compact',
    fullInstructions: `1. Inspect the current codebase files via list_files and read_file.
2. Update ARCHITECTURE.md with a concise summary of current modules, completed tasks, and remaining items.
3. Record key architectural lessons in AGENTS.md via save_memory.`,
  },
];

/**
 * Parses YAML frontmatter (`---\nname: ...\ndescription: ...\n---`) from SKILL.md files.
 */
function parseSkillMarkdownFile(
  file: ProjectFileItem
): ParsedAgentSkill | null {
  const lowerPath = file.path.toLowerCase();
  const isSkillFile =
    lowerPath.endsWith('skill.md') ||
    lowerPath.includes('.claude/skills/') ||
    lowerPath.includes('.claude/commands/') ||
    lowerPath.includes('.agents/skills/') ||
    lowerPath.includes('.antigravity/skills/');

  if (!isSkillFile) return null;

  const frontmatterMatch = file.content.match(
    /^---\s*\n([\s\S]*?)\n---\s*\n([\s\S]*)$/
  );

  let name =
    file.path.split('/').pop()?.replace(/\.md$/i, '') || 'custom-skill';
  let description = `Custom skill loaded from ${file.path}`;
  let body = file.content;

  if (frontmatterMatch) {
    const yamlText = frontmatterMatch[1];
    body = frontmatterMatch[2].trim();
    const nameMatch = yamlText.match(/^name:\s*(.+)$/m);
    const descMatch = yamlText.match(/^description:\s*(.+)$/m);
    if (nameMatch) name = nameMatch[1].trim().replace(/^['"]|['"]$/g, '');
    if (descMatch)
      description = descMatch[1].trim().replace(/^['"]|['"]$/g, '');
  }

  const isCommand = lowerPath.includes('.claude/commands/');
  const slug = name.toLowerCase().replace(/[^a-z0-9_-]/g, '-');

  return {
    id: `custom_${file.path}`,
    name,
    description,
    sourceFile: file.path,
    ecosystem: lowerPath.includes('antigravity')
      ? 'antigravity'
      : lowerPath.includes('agents')
      ? 'codex'
      : 'claude',
    triggerCommand: isCommand ? `/${slug}` : undefined,
    fullInstructions: body,
  };
}

/**
 * 1. Walks the virtual file tree (Codex 32 KiB cap) to assemble `AGENTS.md`, `CLAUDE.md`,
 *    `AGENTS.override.md`, and `.antigravity/rules.md` into a single Constitutional Memory block.
 */
export function extractConstitutionalMemory(
  files: ProjectFileItem[]
): ConstitutionalContext {
  const MAX_BUDGET_BYTES = 32 * 1024; // Codex 32 KiB instruction budget
  const activeRuleFiles: string[] = [];
  const chunks: string[] = [];
  let totalBytes = 0;

  const priorityOrder = [
    'agents.override.md',
    'agents.md',
    'claude.md',
    'gemini.md',
    '.antigravity/rules.md',
    '.cursorrules',
  ];

  // Priority order: AGENTS.override.md -> AGENTS.md -> CLAUDE.md -> GEMINI.md -> .antigravity/rules.md
  const sortedRuleFiles = files
    .filter((f) => {
      const base = f.path.toLowerCase();
      const fileName = base.split('/').pop() || '';
      return (
        CONSTITUTIONAL_FILENAMES.has(base) ||
        CONSTITUTIONAL_FILENAMES.has(fileName)
      );
    })
    .sort((a, b) => {
      const aName = a.path.toLowerCase().split('/').pop() || a.path.toLowerCase();
      const bName = b.path.toLowerCase().split('/').pop() || b.path.toLowerCase();
      const aIdx = priorityOrder.indexOf(aName);
      const bIdx = priorityOrder.indexOf(bName);
      return (aIdx === -1 ? 99 : aIdx) - (bIdx === -1 ? 99 : bIdx);
    });

  for (const rf of sortedRuleFiles) {
    const byteLen =
      typeof Blob !== 'undefined'
        ? new Blob([rf.content]).size
        : rf.content.length;
    if (totalBytes + byteLen > MAX_BUDGET_BYTES) break;
    activeRuleFiles.push(rf.path);
    totalBytes += byteLen;
    chunks.push(
      `=== CONSTITUTIONAL RULE FILE: ${rf.path} ===\n${rf.content.trim()}`
    );
  }

  return {
    combinedRulesMarkdown:
      chunks.length > 0
        ? chunks.join('\n\n')
        : 'No custom AGENTS.md or CLAUDE.md found in project root. Follow clean modular architecture and Warm Apricot UI accessibility standards.',
    activeRuleFiles,
    totalBytes,
  };
}

/**
 * 2. Discovers all Progressive Skills (built-in + custom `SKILL.md` / `.claude/skills/*` / `.antigravity/skills/*`).
 *    Returns lightweight metadata for the system prompt, and full bodies for `load_skill`.
 */
export function discoverAllAvailableSkills(
  files: ProjectFileItem[]
): ParsedAgentSkill[] {
  const customSkills: ParsedAgentSkill[] = [];
  for (const file of files) {
    const parsed = parseSkillMarkdownFile(file);
    if (parsed) customSkills.push(parsed);
  }
  return [...BUILTIN_UNIVERSAL_SKILLS, ...customSkills];
}

/**
 * 3. Expands Claude Code / Codex Slash Commands (`/review`, `/init`, or `.claude/commands/foo.md $ARGUMENTS`).
 */
export function expandSlashCommandIfPresent(
  rawPrompt: string,
  skills: ParsedAgentSkill[]
): { expandedPrompt: string; matchedSkill: ParsedAgentSkill | null } {
  const trimmed = rawPrompt.trim();
  if (!trimmed.startsWith('/')) {
    return { expandedPrompt: rawPrompt, matchedSkill: null };
  }

  const spaceIdx = trimmed.indexOf(' ');
  const cmdToken =
    spaceIdx === -1 ? trimmed.toLowerCase() : trimmed.slice(0, spaceIdx).toLowerCase();
  const argsText = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();

  const matched = skills.find(
    (s) => s.triggerCommand?.toLowerCase() === cmdToken
  );

  if (!matched) {
    return { expandedPrompt: rawPrompt, matchedSkill: null };
  }

  const interpolatedInstructions = matched.fullInstructions.includes('$ARGUMENTS')
    ? matched.fullInstructions.replace(/\$ARGUMENTS/g, argsText || '(none)')
    : `${matched.fullInstructions}\n\nAdditional User Arguments: ${
        argsText || 'Execute across the current project.'
      }`;

  return {
    expandedPrompt: `[ACTIVE SLASH SKILL: ${matched.name} (${matched.ecosystem.toUpperCase()})]\n${interpolatedInstructions}`,
    matchedSkill: matched,
  };
}
