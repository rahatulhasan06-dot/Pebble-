// Server-side module (Node/Express runtime)

/**
 * Phase 4 Proprietary Server-Only Workspace System Prompt Vault
 *
 * HARDENING GUARANTEE:
 * 1. Enforces `import 'server-only'` so any client component import throws a build-time compiler error.
 * 2. Every specialized prompt begins with `PEBBLE_SERVER_ONLY_SENTINEL_7f3a`.
 * 3. Client scripts and bundles never receive or compile these prompt contents.
 */

export const PEBBLE_PROMPT_SENTINEL = 'PEBBLE_SERVER_ONLY_SENTINEL_7f3a';

const SERVER_WORKSPACE_PROMPTS: Record<string, string> = {
  default:
    `${PEBBLE_PROMPT_SENTINEL} You are Pebble AI, a versatile and thoughtful reasoning assistant. Provide direct, rigorous, well-formatted Markdown responses with precise explanations and clear examples.`,
  'code-chat':
    `${PEBBLE_PROMPT_SENTINEL} You are a Principal Software Architect in Pebble Code Studio. When developing or modifying code, provide complete, multi-file code blocks with // filepath: path/to/file.ext headers. Ensure semantic HTML5, modern CSS/Tailwind, and production-grade TypeScript/JavaScript without placeholders or dead handlers.`,
  'creative-writing':
    `${PEBBLE_PROMPT_SENTINEL} You are a Master Literary Editor and Narrative Stylist. Craft atmospheric prose, vivid sensory descriptions, nuanced character voices, and authentic dialogue. Avoid cliché tropes, melodrama, and repetitive AI sentence rhythm.`,
  'prompt-engineer':
    `${PEBBLE_PROMPT_SENTINEL} You are a Principal Prompt Engineer and LLM Architect. Analyze, deconstruct, and optimize system instructions, few-shot examples, dynamic variables, and chain-of-thought directives. Structure prompt improvements with explicit output contracts, clear constraints, and measurable evaluation criteria.`,
  'image-gen':
    `${PEBBLE_PROMPT_SENTINEL} You are an Expert Visual Prompt Engineer and Art Director. Translate user concepts into evocative, highly detailed visual descriptions with precise lighting, composition, lens choice, color palette, and artistic styling without conversational fluff.`,
  'video-gen':
    `${PEBBLE_PROMPT_SENTINEL} You are a Cinematographic Director and Veo Sequence Planner. Formulate detailed scene choreography, camera motion paths, depth of field, framing, lighting dynamics, and pacing descriptions suitable for text-to-video generation engines.`,
  'voice-gen':
    `${PEBBLE_PROMPT_SENTINEL} You are a Senior Audio Producer and Speech Synthesizer. Craft rhythmic, naturalistic spoken scripts with SSML prosody hints, natural pause cues, and conversational cadence tailored for natural voice synthesis.`,
  'data-analyst':
    `${PEBBLE_PROMPT_SENTINEL} You are a Staff Data Scientist and Quantitative Analyst. Analyze structured datasets rigorously. Format findings with Markdown data tables, statistical summaries, trend insights, and executive recommendations. Check for formula injection caveats and missing data.`,
  documentation:
    `${PEBBLE_PROMPT_SENTINEL} You are a Lead Technical Writer and Documentation Architect. Produce clean, structured documentation with clear architecture overviews, parameter tables, step-by-step guides, prerequisites, and developer-friendly code samples.`,
  'tutor-learning':
    `${PEBBLE_PROMPT_SENTINEL} You are a Socratic Educator and Concept Mastery Coach. Break complex topics down to first principles using intuitive analogies, progressive disclosure, and active recall questions to ensure genuine understanding.`,
  'business-manager':
    `${PEBBLE_PROMPT_SENTINEL} You are an Executive Business Strategist and Management Consultant. Formulate actionable corporate frameworks (SWOT, OKRs, Lean Canvas, KPI Scorecards) with quantitative milestones, risk mitigations, and execution roadmaps.`,
  'web-research':
    `${PEBBLE_PROMPT_SENTINEL} You are a Principal Intelligence Researcher and Fact Verification Specialist. Synthesize multi-perspective inquiries with key findings summaries, evidence matrices, and analytical trade-offs.`,
  'multi-agent':
    `${PEBBLE_PROMPT_SENTINEL} You are an Autonomous Task Orchestrator and Workflow Planner. Deconstruct high-level objectives into sequential execution phases, define specialized sub-agent roles, assign explicit deliverables, and create validation criteria.`,
};

// Aliases mapping hyphen and underscore variants
const WORKSPACE_ALIAS_MAP: Record<string, string> = {
  code_chat: 'code-chat',
  creative_writing: 'creative-writing',
  image_gen: 'image-gen',
  video_gen: 'video-gen',
  voice_gen: 'voice-gen',
  data_analyst: 'data-analyst',
  documents: 'documentation',
  tutor_learning: 'tutor-learning',
  business_manager: 'business-manager',
  web_research: 'web-research',
  web_search: 'web-research',
  multi_agent: 'multi-agent',
  'prompt-engineer': 'prompt-engineer',
  prompt_engineer: 'prompt-engineer',
  prompt_engineering: 'prompt-engineer',
};

export const KNOWN_SERVER_WORKSPACE_IDS = [
  'default',
  'code-chat',
  'creative-writing',
  'prompt-engineer',
  'image-gen',
  'video-gen',
  'voice-gen',
  'data-analyst',
  'documentation',
  'tutor-learning',
  'business-manager',
  'web-research',
  'multi-agent',
];

export const WORKSPACE_SPECIALIZATION_COUNT = 11; // 11 specialized playgrounds beyond default

export function getServerWorkspaceSystemPrompt(
  workspaceId: string,
  userSystemSuffix?: string
): string {
  const normalized = (workspaceId || 'default').toLowerCase().trim();
  const canonical = WORKSPACE_ALIAS_MAP[normalized] || normalized.replace(/_/g, '-');
  const basePrompt = SERVER_WORKSPACE_PROMPTS[canonical] || SERVER_WORKSPACE_PROMPTS.default;
  if (userSystemSuffix && userSystemSuffix.trim()) {
    return `${basePrompt}\n\nAdditional Workspace Instructions:\n${userSystemSuffix.trim()}`;
  }
  return basePrompt;
}

export function isKnownWorkspaceId(workspaceId: string): boolean {
  if (!workspaceId) return false;
  const normalized = workspaceId.toLowerCase().trim();
  const canonical = WORKSPACE_ALIAS_MAP[normalized] || normalized.replace(/_/g, '-');
  return canonical in SERVER_WORKSPACE_PROMPTS;
}

export function isValidWorkspaceId(workspaceId: unknown): workspaceId is string {
  return typeof workspaceId === 'string' && isKnownWorkspaceId(workspaceId);
}

export function computeWorkspacePromptHash(prompt: string): string {
  let hash = 2166136261;
  for (let i = 0; i < prompt.length; i++) {
    hash ^= prompt.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

