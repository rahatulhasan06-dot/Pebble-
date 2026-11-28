import { ProjectFileItem } from '@/components/workspaces/CodeChatIdeStudio';

export type RuntimeProvider = 'codex' | 'claude' | 'antigravity';
export type Environment = 'cloud' | 'desktop';

export type AgentEventType =
  | 'session_started'
  | 'assistant_message'
  | 'thinking'
  | 'tool_started'
  | 'tool_finished'
  | 'command_output'
  | 'file_changed'
  | 'approval_required'
  | 'approval_resolved'
  | 'session_paused'
  | 'session_completed'
  | 'session_failed';

export interface AgentEvent {
  id: string;
  sessionId: string;
  seq: number;
  type: AgentEventType;
  ts: string;
  payload: Record<string, unknown>;
  raw?: unknown;
}

export interface RuntimeCapabilities {
  streaming: boolean;
  sessionResume: boolean;
  fileEditing: boolean;
  terminal: boolean;
  browser: boolean;
  approvals: boolean;
  remoteExecution: boolean;
  nativeSubagents: boolean;
}

export type CredentialType = 'api_key' | 'account_signin';

export interface RuntimeConnection {
  provider: RuntimeProvider;
  displayName: string;
  vendorLabel: string;
  tagline: string;
  connected: boolean;
  environment: Environment;
  credentialType: CredentialType;
  accountHint?: string;
  capabilities: RuntimeCapabilities;
  runtimeStatus: 'online' | 'offline';
  sandboxNotice?: string;
}

export interface Project {
  id: string;
  name: string;
  sourceType: 'git' | 'zip' | 'starter';
  gitUrl?: string;
  zipName?: string;
  defaultBranch: string;
  createdAt: string;
  files: ProjectFileItem[];
}

export type RiskTier = 'allow' | 'ask' | 'block';

export interface Approval {
  id: string;
  sessionId: string;
  seq: number;
  actionTitle: string;
  commandOrPath: string;
  reason: string;
  riskTier: RiskTier;
  status: 'pending' | 'approved' | 'rejected';
  requestedAt: string;
  resolvedAt?: string;
}

export interface FileDiffEntry {
  path: string;
  beforeContent: string;
  afterContent: string;
  addedLines: number;
  removedLines: number;
}

export interface Checkpoint {
  id: string;
  sessionId: string;
  turnNumber: number;
  commitHash: string;
  title: string;
  createdAt: string;
  filesSnapshot: ProjectFileItem[];
  diffs: FileDiffEntry[];
}

export type SessionStatus =
  | 'running'
  | 'waiting_approval'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'stopped';

export interface Session {
  id: string;
  projectId: string;
  provider: RuntimeProvider;
  environment: Environment;
  worktreeBranch: string;
  title: string;
  prompt: string;
  status: SessionStatus;
  createdAt: string;
  updatedAt: string;
  lastSeq: number;
  capabilities: RuntimeCapabilities;
  events: AgentEvent[];
  approvals: Approval[];
  checkpoints: Checkpoint[];
  files: ProjectFileItem[];
  diffs: FileDiffEntry[];
  terminalLines: string[];
  errorMessage?: string;
}

export interface GatewayClient {
  listConnections(): Promise<RuntimeConnection[]>;
  createProject(input: {
    gitUrl?: string;
    zipName?: string;
    initialFiles?: ProjectFileItem[];
  }): Promise<Project>;
  startSession(input: {
    projectId: string;
    provider: RuntimeProvider;
    prompt: string;
  }): Promise<Session>;
  sendMessage(sessionId: string, message: string): Promise<void>;
  approve(
    sessionId: string,
    approvalId: string,
    approved: boolean
  ): Promise<void>;
  stop(sessionId: string): Promise<void>;
  undo(sessionId: string): Promise<void>;
  getSession(sessionId: string): Promise<Session>;
  listSessions(projectId: string): Promise<Session[]>;
  subscribe(
    sessionId: string,
    afterSeq: number,
    onEvent: (e: AgentEvent) => void
  ): () => void;
}

export const RUNTIME_CAPABILITIES: Record<
  RuntimeProvider,
  RuntimeCapabilities
> = {
  codex: {
    streaming: true,
    sessionResume: true,
    fileEditing: true,
    terminal: true,
    browser: false,
    approvals: true,
    remoteExecution: true,
    nativeSubagents: false,
  },
  claude: {
    streaming: true,
    sessionResume: true,
    fileEditing: true,
    terminal: true,
    browser: true,
    approvals: true,
    remoteExecution: true,
    nativeSubagents: true,
  },
  antigravity: {
    streaming: true,
    sessionResume: true,
    fileEditing: true,
    terminal: true,
    browser: true,
    approvals: false, // Headless strict sandbox mode — approvals are not available
    remoteExecution: true,
    nativeSubagents: true,
  },
};
