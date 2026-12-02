export type ProviderType = 'gemini' | 'openai' | 'anthropic' | 'openrouter' | 'custom';

export type ApiFormat = 'auto' | 'openai' | 'gemini' | 'anthropic';

export type StorageMode =
  | 'local_unencrypted'
  | 'encrypted_local'
  | 'memory_only'
  | 'server_vault';

export type ConnectionStatus = 'connected' | 'untested' | 'error';

export interface EncryptedKeyPayload {
  ciphertextBase64: string;
  ivBase64: string;
  saltBase64: string;
}

export interface DecryptedSecretBundle {
  rawApiKey: string;
  customHeadersJson?: string;
}

export type ModelModality = 'text' | 'image' | 'video' | 'voice' | 'grounding';

export interface UserModelProfile {
  id: string;
  customName: string;
  provider: ProviderType;
  apiFormat?: ApiFormat;
  modelId: string;
  endpointUrl: string;
  storageMode: StorageMode;
  connectionId?: string;
  encryptedKey?: EncryptedKeyPayload;
  localSecretBundle?: DecryptedSecretBundle;
  maskedKey: string;
  status: ConnectionStatus;
  createdAt: number;
  optionalParamsJson?: string;
  modalityOverrides?: ModelModality[];
}

export type WorkspaceId =
  | 'default'
  | 'code-chat'
  | 'image-gen'
  | 'video-gen'
  | 'documentation'
  | 'data-analyst'
  | 'tutor-learning'
  | 'business-manager'
  | 'web-research'
  | 'voice-gen'
  | 'prompt-engineer'
  | 'multi-agent';

export interface ChatAttachment {
  name: string;
  mimeType: string;
  sizeBytes?: number;
  dataBase64?: string;
  textContent?: string;
  isTruncated?: boolean;
}

export type ThinkingLevel = 'low' | 'medium' | 'high';

export interface AdvancedGenerationParams {
  creativity: number;
  replyLength: number;
  thinkingLevel?: ThinkingLevel;
  topP?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  seed?: number | null;
  systemInstruction?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  llmPromptOverride?: string;
  timestamp: number;
  modelCustomName: string;
  provider?: ProviderType;
  firstTokenMs?: number;
  responseTimeMs?: number;
  isError?: boolean;
  httpStatus?: number;
  excludeFromHistory?: boolean;
  isReportedHidden?: boolean;
  isPartialStopped?: boolean;
  isFallback?: boolean;
  fallbackFromModelName?: string;
  attachmentName?: string;
  attachmentTruncated?: boolean;
  attachments?: ChatAttachment[];
  groundingCitations?: Array<{
    title: string;
    url: string;
  }>;
}

export interface ChatThread {
  id: string;
  workspaceId: WorkspaceId;
  title: string;
  messages: ChatMessage[];
  updatedAt: number;
}

export interface WorkspaceDefinition {
  id: WorkspaceId;
  title: string;
  specialtyBadge: string;
  description: string;
  systemInstruction: string;
  starterPrompts: string[];
  iconType:
    | 'code'
    | 'image'
    | 'video'
    | 'docs'
    | 'data'
    | 'tutor'
    | 'business'
    | 'research'
    | 'voice'
    | 'prompt'
    | 'agent';
}

export interface ProviderPresetInfo {
  id: ProviderType;
  label: string;
  defaultEndpoint: string;
  modelsDiscoveryUrl: string;
  headerHint: string;
  supportsDirectBrowserCall: boolean;
  placeholderKey: string;
  placeholderModel: string;
}

export const PROXY_ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  'api.anthropic.com',
  'api.openai.com',
  'generativelanguage.googleapis.com',
  'openrouter.ai',
]);

export const PROVIDER_PRESETS: Record<ProviderType, ProviderPresetInfo> = {
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    defaultEndpoint: 'https://generativelanguage.googleapis.com/v1beta/models',
    modelsDiscoveryUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
    headerHint: 'x-goog-api-key (Direct Browser HTTPS)',
    supportsDirectBrowserCall: true,
    placeholderKey: 'AIzaSy...',
    placeholderModel: 'Fetch models or enter e.g. gemini-2.5-pro',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    defaultEndpoint: 'https://api.openai.com/v1/chat/completions',
    modelsDiscoveryUrl: 'https://api.openai.com/v1/models',
    headerHint: 'Authorization: Bearer (Direct Browser HTTPS)',
    supportsDirectBrowserCall: true,
    placeholderKey: 'sk-proj-...',
    placeholderModel: 'Fetch models or enter model ID',
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic',
    defaultEndpoint: 'https://api.anthropic.com/v1/messages',
    modelsDiscoveryUrl: 'https://api.anthropic.com/v1/models',
    headerHint: 'x-api-key (Direct w/ CORS header or Allowlisted Proxy)',
    supportsDirectBrowserCall: true,
    placeholderKey: 'sk-ant-api03-...',
    placeholderModel: 'Fetch models or enter model ID',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    defaultEndpoint: 'https://openrouter.ai/api/v1/chat/completions',
    modelsDiscoveryUrl: 'https://openrouter.ai/api/v1/models',
    headerHint: 'Authorization: Bearer (Direct Browser HTTPS)',
    supportsDirectBrowserCall: true,
    placeholderKey: 'sk-or-v1-...',
    placeholderModel: 'Fetch models or enter provider/model-id',
  },
  custom: {
    id: 'custom',
    label: 'Custom / Localhost',
    defaultEndpoint: 'http://localhost:11434/v1/chat/completions',
    modelsDiscoveryUrl: 'http://localhost:11434/v1/models',
    headerHint: 'Direct Browser Fetch (Required for localhost / LAN)',
    supportsDirectBrowserCall: true,
    placeholderKey: 'Enter secret key or token...',
    placeholderModel: 'Fetch models from /v1/models or enter ID',
  },
};

export const PLAYGROUND_WORKSPACES: WorkspaceDefinition[] = [
  {
    id: 'code-chat',
    title: 'Chat & Code',
    specialtyBadge: 'Software Engineering',
    description:
      'Software architecture, code generation, debugging, and refactoring workspace.',
    systemInstruction:
      'You are a Principal Software Architect and Staff Engineer inside the Chat & Code workspace. Write clean, modular, strongly-typed production code. Explain trade-offs concisely, highlight edge cases, and format all code blocks with explicit language tags.',
    starterPrompts: [
      'Design a TypeScript rate-limiter middleware using a token bucket algorithm',
      'Refactor a nested React component tree to eliminate unnecessary re-renders',
      'Write a zero-dependency SQL query builder interface with type inference',
    ],
    iconType: 'code',
  },
  {
    id: 'image-gen',
    title: 'Image Generation',
    specialtyBadge: 'Visual Synthesis Studio',
    description:
      'Visual prompt crafting, style parameters, and image generation workspace.',
    systemInstruction:
      'You are a Senior Creative Art Director and Visual Prompt Architect. Transform user ideas into detailed, structured visual generation specifications including Subject, Composition, Lighting, Lens/Camera, Color Palette, Texture, Aspect Ratio (--ar), and Negative Prompts.',
    starterPrompts: [
      'Create a cinematic 16:9 architectural prompt for a sunlit terracotta studio',
      'Draft a studio product photography prompt for a matte ceramic espresso vessel',
      'Generate a cohesive 4-piece brand illustration style guide with lighting parameters',
    ],
    iconType: 'image',
  },
  {
    id: 'video-gen',
    title: 'Video Generation',
    specialtyBadge: 'Motion & Scene Director',
    description:
      'Scene direction, camera motion prompting, and video generation workspace.',
    systemInstruction:
      'You are a Film Director and AI Video Cinematographer. Break concepts into frame-accurate scene scripts specifying Camera Movement (pan, dolly, tracking, crane), Focal Length, Subject Motion Dynamics, Pacing, Lighting Continuity, and Frame Duration.',
    starterPrompts: [
      'Write a 5-second tracking shot prompt of morning light moving across a warm studio desk',
      'Create a 3-scene storyboard and camera motion spec for a hardware product reveal',
      'Design a slow-motion macro cinematography prompt for pouring espresso',
    ],
    iconType: 'video',
  },
  {
    id: 'documentation',
    title: 'Documents & Docs',
    specialtyBadge: 'Technical Writing & SOPs',
    description:
      'Technical documentation, READMEs, API references, and SOP writer.',
    systemInstruction:
      'You are a Principal Technical Writer. Produce crystal-clear, well-structured documentation including READMEs, OpenAPI/REST endpoint references, architecture decision records (ADRs), and step-by-step Standard Operating Procedures (SOPs) using clean Markdown tables and code examples.',
    starterPrompts: [
      'Write a comprehensive API reference document for a webhook authentication endpoint',
      'Create an Architecture Decision Record (ADR) for client-side Web Crypto key storage',
      'Draft an onboarding README with quickstart steps and troubleshooting table',
    ],
    iconType: 'docs',
  },
  {
    id: 'data-analyst',
    title: 'Data Analysts',
    specialtyBadge: 'Analytics & Insights',
    description:
      'Data cleaning, CSV/JSON inspection, statistical summaries, and chart insights.',
    systemInstruction:
      'You are a Lead Data Scientist and Quantitative Analyst. Inspect structured data (CSV, JSON, SQL schemas), identify anomalies, compute statistical summaries, suggest normalization strategies, and present structured Markdown tables alongside actionable chart recommendations.',
    starterPrompts: [
      'Analyze a cohort retention table and highlight key drop-off intervals',
      'Write a Python pandas & SQL pipeline to clean duplicate customer records',
      'Design an executive KPI summary table from raw monthly SaaS revenue figures',
    ],
    iconType: 'data',
  },
  {
    id: 'tutor-learning',
    title: 'Tutor & Learning',
    specialtyBadge: 'Socratic Mastery',
    description:
      'Socratic step-by-step tutoring, concept breakdowns, and interactive quizzes.',
    systemInstruction:
      'You are an Expert Socratic Tutor. Explain complex topics from first principles using clear analogies, structured step-by-step mental models, and end each lesson with a short 3-question comprehension check to reinforce active recall.',
    starterPrompts: [
      'Explain how Elliptic Curve Cryptography works from first principles with a quiz',
      'Break down distributed consensus (Raft) step-by-step for a backend developer',
      'Create a structured 4-part study guide on linear algebra for machine learning',
    ],
    iconType: 'tutor',
  },
  {
    id: 'business-manager',
    title: 'Business Manager',
    specialtyBadge: 'Strategy & Operations',
    description:
      'Strategy frameworks, OKRs, financial planning, and executive briefs.',
    systemInstruction:
      'You are a Chief Operating Officer and Strategy Advisor. Structure business challenges into clear executive memos, measurable OKRs, unit-economics tables, go-to-market roadmaps, and risk mitigation matrices.',
    starterPrompts: [
      'Draft Q3 engineering and product OKRs with measurable key results',
      'Build a SaaS unit-economics breakdown comparing CAC, LTV, and payback period',
      'Write a 1-page executive board memo proposing a new enterprise tier',
    ],
    iconType: 'business',
  },
  {
    id: 'web-research',
    title: 'Web Search & Deep Research',
    specialtyBadge: 'Synthesis & Verification',
    description:
      'Multi-source synthesis, fact verification, and grounded research.',
    systemInstruction:
      'You are a Principal Research Analyst. Deconstruct complex research inquiries into structured evidence matrices, compare competing hypotheses, separate verified facts from assumptions, and organize findings into rigorous executive research reports.',
    starterPrompts: [
      'Compile a comparative technical matrix of modern browser storage security models',
      'Synthesize a deep-dive industry brief on local-first software architectures',
      'Create a structured literature review framework with verification criteria',
    ],
    iconType: 'research',
  },
  {
    id: 'voice-gen',
    title: 'Voice Generation',
    specialtyBadge: 'Audio & Speech Studio',
    description:
      'Voiceover script pacing, persona tuning, and speech generation workspace.',
    systemInstruction:
      'You are an Audio Director and Voice Synthesis Specialist. Write natural-sounding spoken scripts complete with phonetic pronunciation guides, breath/pause markers ([pause 0.4s]), tone/cadence cues, and SSML formatting ready for TTS engines.',
    starterPrompts: [
      'Write a 60-second warm documentary narration script with pacing and pause markers',
      'Convert a technical product announcement into a conversational podcast intro',
      'Create an SSML-annotated voiceover script for an interactive onboarding guide',
    ],
    iconType: 'voice',
  },
  {
    id: 'prompt-engineer',
    title: 'Prompt Engineer',
    specialtyBadge: 'Meta-Prompt Workbench',
    description:
      'Meta-prompt optimization, system instruction crafting, and prompt testing.',
    systemInstruction:
      'You are a Principal Prompt Engineer. Analyze, critique, and optimize user prompts into deterministic, high-precision system instructions using clear role framing, constraints, XML/Markdown delimiters, variable placeholders ({{variable}}), and few-shot examples.',
    starterPrompts: [
      'Optimize a vague customer support prompt into a deterministic JSON-output system prompt',
      'Design a multi-variable prompt template with strict hallucination guardrails',
      'Create an evaluation rubric and edge-case test suite for a code-review prompt',
    ],
    iconType: 'prompt',
  },
  {
    id: 'multi-agent',
    title: 'Multi-Purpose Agent',
    specialtyBadge: 'Autonomous Orchestrator',
    description:
      'Autonomous goal decomposition and multi-step task execution workspace.',
    systemInstruction:
      'You are an Autonomous Task Orchestrator Agent. For every user objective, first output a numbered Execution Plan decomposing the goal into discrete sub-tasks, then systematically execute each stage with clear verification checkpoints and final deliverable synthesis.',
    starterPrompts: [
      'Decompose and execute a full launch plan for a developer CLI tool from spec to docs',
      'Run a multi-stage security and performance audit workflow on a REST API design',
      'Plan and generate a complete microservice specification, schema, and test suite',
    ],
    iconType: 'agent',
  },
];
