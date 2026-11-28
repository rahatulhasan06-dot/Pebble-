import { ProjectFileItem } from '@/components/workspaces/CodeChatIdeStudio';
import {
  AgentEvent,
  AgentEventType,
  Approval,
  Checkpoint,
  Environment,
  FileDiffEntry,
  GatewayClient,
  Project,
  RUNTIME_CAPABILITIES,
  RuntimeConnection,
  RuntimeProvider,
  Session,
} from './gateway-types';

const STORAGE_KEYS = {
  CONNECTIONS: 'pebble_chat_code_gateway_connections_v1',
  PROJECTS: 'pebble_chat_code_gateway_projects_v1',
  SESSIONS: 'pebble_chat_code_gateway_sessions_v1',
};

const DEFAULT_STARTER_FILES: ProjectFileItem[] = [
  {
    path: 'index.html',
    content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Pebble Task Tracker</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main class="shell">
    <header class="top-header">
      <div>
        <span class="eyebrow">Hive Worktree · main</span>
        <h1>Sprint Release Board</h1>
      </div>
      <span id="counter-badge" class="badge">2 open</span>
    </header>
    <form id="task-form" class="composer">
      <input id="task-input" type="text" placeholder="Add a release milestone..." required />
      <button type="submit">Add Task</button>
    </form>
    <ul id="task-list" class="task-list"></ul>
  </main>
  <script src="app.js"></script>
</body>
</html>`,
  },
  {
    path: 'styles.css',
    content: `:root {
  --bg: #FFF8F3;
  --surface: #FFFFFF;
  --border: #F0DED2;
  --ink: #30251F;
  --muted: #7A6459;
  --accent: #F47F55;
}
* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  background: var(--bg);
  color: var(--ink);
  font-family: system-ui, -apple-system, sans-serif;
  padding: 20px;
}
.shell {
  max-width: 540px;
  margin: 0 auto;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 18px;
  padding: 20px;
}
.top-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
}
.eyebrow {
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--muted);
  font-weight: 600;
}
h1 { font-size: 20px; margin-top: 2px; }
.badge {
  background: #FFE1D0;
  color: #783D28;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
}
.composer {
  display: flex;
  gap: 8px;
  margin-bottom: 16px;
}
.composer input {
  flex: 1;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--bg);
}
.composer button {
  padding: 10px 16px;
  border: none;
  border-radius: 10px;
  background: var(--accent);
  color: var(--ink);
  font-weight: 600;
  cursor: pointer;
}
.task-list {
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.task-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--bg);
  border: 1px solid var(--border);
}
.task-item.done span {
  text-decoration: line-through;
  color: var(--muted);
}`,
  },
  {
    path: 'app.js',
    content: `const state = {
  tasks: [
    { id: 1, title: 'Verify Git worktree isolation per session', done: false },
    { id: 2, title: 'Wire capability-driven approval cards', done: false },
  ],
};

function render() {
  const list = document.getElementById('task-list');
  const badge = document.getElementById('counter-badge');
  if (!list || !badge) return;
  const openCount = state.tasks.filter((t) => !t.done).length;
  badge.textContent = openCount + ' open';
  list.innerHTML = '';
  state.tasks.forEach((task) => {
    const li = document.createElement('li');
    li.className = 'task-item' + (task.done ? ' done' : '');
    const label = document.createElement('span');
    label.textContent = task.title;
    const btn = document.createElement('button');
    btn.textContent = task.done ? 'Undo' : 'Complete';
    btn.onclick = () => {
      task.done = !task.done;
      render();
    };
    li.appendChild(label);
    li.appendChild(btn);
    list.appendChild(li);
  });
}

document.getElementById('task-form')?.addEventListener('submit', (e) => {
  e.preventDefault();
  const input = document.getElementById('task-input');
  if (!input || !input.value.trim()) return;
  state.tasks.unshift({ id: Date.now(), title: input.value.trim(), done: false });
  input.value = '';
  render();
});

render();`,
  },
];

function computeDiffs(
  beforeFiles: ProjectFileItem[],
  afterFiles: ProjectFileItem[]
): FileDiffEntry[] {
  const diffs: FileDiffEntry[] = [];
  const allPaths = Array.from(
    new Set([
      ...beforeFiles.map((f) => f.path),
      ...afterFiles.map((f) => f.path),
    ])
  );

  for (const path of allPaths) {
    const before = beforeFiles.find((f) => f.path === path)?.content ?? '';
    const after = afterFiles.find((f) => f.path === path)?.content ?? '';
    if (before === after) continue;

    const beforeLines = before ? before.split('\n') : [];
    const afterLines = after ? after.split('\n') : [];
    const beforeSet = new Set(beforeLines);
    const afterSet = new Set(afterLines);

    let addedLines = 0;
    let removedLines = 0;
    for (const l of afterLines) {
      if (!beforeSet.has(l)) addedLines += 1;
    }
    for (const l of beforeLines) {
      if (!afterSet.has(l)) removedLines += 1;
    }

    diffs.push({
      path,
      beforeContent: before,
      afterContent: after,
      addedLines: Math.max(1, addedLines),
      removedLines,
    });
  }
  return diffs;
}

const DEFAULT_CONNECTIONS: RuntimeConnection[] = [
  {
    provider: 'codex',
    displayName: 'OpenAI Codex',
    vendorLabel: 'OpenAI Cloud Runner',
    tagline:
      'Deterministic worktree patching, progress maps, and approval-gated shell execution.',
    connected: true,
    environment: 'cloud',
    credentialType: 'api_key',
    accountHint: 'Gateway Vault · codex-runner-us-east',
    capabilities: RUNTIME_CAPABILITIES.codex,
    runtimeStatus: 'online',
  },
  {
    provider: 'claude',
    displayName: 'Claude Code',
    vendorLabel: 'Anthropic Agent Runtime',
    tagline:
      'Progressive SKILL.md disclosure, constitutional CLAUDE.md memory, and interactive tool approvals.',
    connected: true,
    environment: 'cloud',
    credentialType: 'account_signin',
    accountHint: 'Gateway OAuth · claude-code-max',
    capabilities: RUNTIME_CAPABILITIES.claude,
    runtimeStatus: 'online',
  },
  {
    provider: 'antigravity',
    displayName: 'Google Antigravity',
    vendorLabel: 'Google Headless Sandbox',
    tagline:
      'Parallel sub-agent manager running inside a strict isolated sandbox (headless mode — no interactive approvals).',
    connected: false,
    environment: 'cloud',
    credentialType: 'account_signin',
    accountHint: 'Strict Headless Sandbox',
    capabilities: RUNTIME_CAPABILITIES.antigravity,
    runtimeStatus: 'online',
    sandboxNotice:
      'Antigravity runs in a strict headless sandbox. Interactive Approve/Reject prompts are disabled by capability policy.',
  },
];

export class MockGatewayClient implements GatewayClient {
  private connections: RuntimeConnection[] = [];
  private projects: Project[] = [];
  private sessions: Map<string, Session> = new Map();
  private subscribers: Map<string, Set<(e: AgentEvent) => void>> = new Map();
  private timers: Map<string, ReturnType<typeof setTimeout>[]> = new Map();

  constructor() {
    this.hydrateFromStorage();
  }

  private hydrateFromStorage(): void {
    if (typeof window === 'undefined') {
      this.connections = [...DEFAULT_CONNECTIONS];
      return;
    }

    try {
      const rawConn = window.localStorage.getItem(STORAGE_KEYS.CONNECTIONS);
      if (rawConn) {
        const parsed = JSON.parse(rawConn) as RuntimeConnection[];
        if (Array.isArray(parsed) && parsed.length === 3) {
          this.connections = parsed.map((c) => ({
            ...c,
            capabilities: RUNTIME_CAPABILITIES[c.provider],
          }));
        }
      }
      if (this.connections.length === 0) {
        this.connections = [...DEFAULT_CONNECTIONS];
      }

      const rawProjects = window.localStorage.getItem(STORAGE_KEYS.PROJECTS);
      if (rawProjects) {
        const parsedProj = JSON.parse(rawProjects) as Project[];
        if (Array.isArray(parsedProj) && parsedProj.length > 0) {
          this.projects = parsedProj;
        }
      }
      if (this.projects.length === 0) {
        this.projects = [
          {
            id: 'proj_pebble_starter',
            name: 'pebble-sprint-tracker',
            sourceType: 'git',
            gitUrl: 'https://github.com/pebble-org/pebble-sprint-tracker.git',
            defaultBranch: 'main',
            createdAt: new Date().toISOString(),
            files: DEFAULT_STARTER_FILES,
          },
        ];
      }

      const rawSessions = window.localStorage.getItem(STORAGE_KEYS.SESSIONS);
      if (rawSessions) {
        const parsedSess = JSON.parse(rawSessions) as Session[];
        if (Array.isArray(parsedSess)) {
          for (const s of parsedSess) {
            this.sessions.set(s.id, {
              ...s,
              capabilities: RUNTIME_CAPABILITIES[s.provider],
            });
          }
        }
      }
    } catch {
      this.connections = [...DEFAULT_CONNECTIONS];
    }
  }

  private persistToStorage(): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        STORAGE_KEYS.CONNECTIONS,
        JSON.stringify(this.connections)
      );
      window.localStorage.setItem(
        STORAGE_KEYS.PROJECTS,
        JSON.stringify(this.projects)
      );
      window.localStorage.setItem(
        STORAGE_KEYS.SESSIONS,
        JSON.stringify(Array.from(this.sessions.values()))
      );
    } catch {
      // ignore storage quota errors
    }
  }

  async listConnections(): Promise<RuntimeConnection[]> {
    return this.connections.map((c) => ({ ...c }));
  }

  async toggleConnectionMock(
    provider: RuntimeProvider,
    options?: {
      connected?: boolean;
      environment?: Environment;
      credentialType?: 'api_key' | 'account_signin';
      runtimeStatus?: 'online' | 'offline';
    }
  ): Promise<RuntimeConnection[]> {
    this.connections = this.connections.map((c) => {
      if (c.provider !== provider) return c;
      return {
        ...c,
        connected: options?.connected ?? !c.connected,
        environment: options?.environment ?? c.environment,
        credentialType: options?.credentialType ?? c.credentialType,
        runtimeStatus: options?.runtimeStatus ?? c.runtimeStatus,
      };
    });
    this.persistToStorage();
    return this.listConnections();
  }

  async listProjects(): Promise<Project[]> {
    return this.projects.map((p) => ({ ...p }));
  }

  async createProject(input: {
    gitUrl?: string;
    zipName?: string;
    initialFiles?: ProjectFileItem[];
  }): Promise<Project> {
    const cleanGit = input.gitUrl?.trim();
    const cleanZip = input.zipName?.trim();
    const repoName = cleanGit
      ? cleanGit
          .replace(/\.git$/i, '')
          .split('/')
          .filter(Boolean)
          .pop() || 'git-repository'
      : cleanZip
      ? cleanZip.replace(/\.zip$/i, '')
      : `workspace-${this.projects.length + 1}`;

    const project: Project = {
      id: `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: repoName,
      sourceType: cleanGit ? 'git' : cleanZip ? 'zip' : 'starter',
      gitUrl: cleanGit,
      zipName: cleanZip,
      defaultBranch: 'main',
      createdAt: new Date().toISOString(),
      files:
        input.initialFiles && input.initialFiles.length > 0
          ? input.initialFiles
          : DEFAULT_STARTER_FILES.map((f) => ({ ...f })),
    };

    this.projects = [project, ...this.projects];
    this.persistToStorage();
    return project;
  }

  private clearSessionTimers(sessionId: string): void {
    const list = this.timers.get(sessionId) || [];
    for (const t of list) clearTimeout(t);
    this.timers.delete(sessionId);
  }

  private scheduleStep(
    sessionId: string,
    delayMs: number,
    fn: () => void
  ): void {
    const list = this.timers.get(sessionId) || [];
    const timer = setTimeout(fn, delayMs);
    list.push(timer);
    this.timers.set(sessionId, list);
  }

  private emitEvent(
    session: Session,
    type: AgentEventType,
    payload: Record<string, unknown>,
    raw?: unknown
  ): AgentEvent {
    const nextSeq = session.lastSeq + 1;
    session.lastSeq = nextSeq;
    session.updatedAt = new Date().toISOString();

    const event: AgentEvent = {
      id: `evt_${session.id}_${nextSeq}`,
      sessionId: session.id,
      seq: nextSeq,
      type,
      ts: session.updatedAt,
      payload,
      raw: raw ?? {
        nativeProvider: session.provider,
        nativeEvent: type,
        seq: nextSeq,
        payload,
      },
    };

    session.events.push(event);
    this.persistToStorage();

    const subs = this.subscribers.get(session.id);
    if (subs) {
      subs.forEach((cb) => cb(event));
    }
    return event;
  }

  async startSession(input: {
    projectId: string;
    provider: RuntimeProvider;
    prompt: string;
  }): Promise<Session> {
    const project =
      this.projects.find((p) => p.id === input.projectId) || this.projects[0];
    const conn = this.connections.find((c) => c.provider === input.provider);
    const capabilities = RUNTIME_CAPABILITIES[input.provider];
    const now = new Date().toISOString();
    const shortId = Math.random().toString(36).slice(2, 7);

    const initialFiles = (project?.files || DEFAULT_STARTER_FILES).map((f) => ({
      ...f,
    }));

    const initialCheckpoint: Checkpoint = {
      id: `chk_${shortId}_0`,
      sessionId: `sess_${shortId}`,
      turnNumber: 0,
      commitHash: `7f3a${shortId.slice(0, 3)}`,
      title: 'Initial worktree checkout (HEAD)',
      createdAt: now,
      filesSnapshot: initialFiles.map((f) => ({ ...f })),
      diffs: [],
    };

    const session: Session = {
      id: `sess_${shortId}`,
      projectId: project.id,
      provider: input.provider,
      environment: conn?.environment || 'cloud',
      worktreeBranch: `hive/${input.provider}/${shortId}`,
      title:
        input.prompt.trim().slice(0, 56) +
        (input.prompt.trim().length > 56 ? '...' : ''),
      prompt: input.prompt.trim(),
      status: 'running',
      createdAt: now,
      updatedAt: now,
      lastSeq: 0,
      capabilities,
      events: [],
      approvals: [],
      checkpoints: [initialCheckpoint],
      files: initialFiles,
      diffs: [],
      terminalLines: [
        `$ git worktree add -b hive/${input.provider}/${shortId} /worktrees/sess_${shortId} main`,
        `HEAD is now at ${initialCheckpoint.commitHash} Initial worktree checkout`,
      ],
    };

    this.sessions.set(session.id, session);
    this.persistToStorage();

    // Check if runtime is marked offline or user requested a simulated failure
    const isFailureCase =
      conn?.runtimeStatus === 'offline' ||
      input.prompt.toLowerCase().includes('[fail]') ||
      input.prompt.toLowerCase().includes('simulate failure');

    this.emitEvent(session, 'session_started', {
      stepKind: 'plan',
      title: `Session attached to ${
        conn?.displayName || input.provider
      } (${session.worktreeBranch})`,
      detail: `Capabilities: streaming=${capabilities.streaming}, approvals=${capabilities.approvals}, subagents=${capabilities.nativeSubagents}`,
    });

    this.scheduleStep(session.id, 380, () => {
      if (session.status !== 'running') return;
      this.emitEvent(session, 'thinking', {
        stepKind: 'plan',
        title: 'Planning execution steps',
        detail: `1. Inspect index.html, styles.css, and app.js\n2. Implement requested task: "${session.prompt}"\n3. Run test suite and commit worktree turn`,
      });
    });

    this.scheduleStep(session.id, 820, () => {
      if (session.status !== 'running') return;
      this.emitEvent(session, 'tool_started', {
        stepKind: 'file_read',
        tool: 'read_file',
        path: 'app.js',
        title: 'Reading app.js & index.html',
      });
    });

    this.scheduleStep(session.id, 1250, () => {
      if (session.status !== 'running') return;
      this.emitEvent(session, 'tool_finished', {
        stepKind: 'file_read',
        tool: 'read_file',
        path: 'app.js',
        title: 'Read 3 files (index.html, styles.css, app.js)',
        detail: 'Mapped task list state, header badge, and form handlers.',
      });

      if (isFailureCase) {
        session.status = 'failed';
        session.errorMessage =
          conn?.runtimeStatus === 'offline'
            ? `Runtime "${conn.displayName}" is currently offline. Reconnect in Connected Agents or retry.`
            : 'Simulated runner failure: Upstream container exited with code 137 (sandbox timeout).';
        session.terminalLines.push(
          `[ERROR] ${session.errorMessage}`,
          `worktree preserved at ${session.worktreeBranch} (last clean commit ${session.checkpoints[0].commitHash})`
        );
        this.emitEvent(session, 'session_failed', {
          stepKind: 'message',
          title: 'Session failed safely',
          detail: session.errorMessage,
        });
        return;
      }

      // If runtime supports approvals (Codex & Claude Code), pause on an approval card!
      // If Antigravity (approvals: false), run directly in strict sandbox without approval pause.
      if (capabilities.approvals) {
        const approval: Approval = {
          id: `appr_${session.id}_${session.lastSeq + 1}`,
          sessionId: session.id,
          seq: session.lastSeq + 1,
          actionTitle:
            'Apply multi-file worktree patch & run headless verification check',
          commandOrPath:
            'git apply --index .hive/turn-1.patch && npm run test:smoke',
          reason:
            'Modifies index.html, styles.css, and app.js and executes verification command in worktree.',
          riskTier: 'ask',
          status: 'pending',
          requestedAt: new Date().toISOString(),
        };
        session.approvals.push(approval);
        session.status = 'waiting_approval';
        session.terminalLines.push(
          `[GATEWAY] Paused awaiting user approval (${approval.riskTier.toUpperCase()}): ${approval.commandOrPath}`
        );
        this.emitEvent(session, 'approval_required', {
          stepKind: 'command',
          approvalId: approval.id,
          actionTitle: approval.actionTitle,
          commandOrPath: approval.commandOrPath,
          riskTier: approval.riskTier,
          reason: approval.reason,
        });
        this.emitEvent(session, 'session_paused', {
          stepKind: 'message',
          reason: 'waiting_approval',
          title: 'Waiting for approval on phone/web client',
        });
      } else {
        // Antigravity strict headless sandbox path (no approval required/supported)
        session.terminalLines.push(
          `[ANTIGRAVITY SANDBOX] Executing in strict isolated sandbox (connect-src 'none', non-interactive)...`
        );
        this.continueWithFilePatchAndCompletion(
          session,
          session.prompt,
          'Turn 1'
        );
      }
    });

    return { ...session };
  }

  private continueWithFilePatchAndCompletion(
    session: Session,
    promptLabel: string,
    turnPrefix: string
  ): void {
    const beforeSnapshot = session.files.map((f) => ({ ...f }));

    this.scheduleStep(session.id, 420, () => {
      if (session.status !== 'running') return;

      const updatedFiles = this.applyTaskMutationToFiles(
        session.files,
        promptLabel,
        session.provider
      );
      const diffs = computeDiffs(beforeSnapshot, updatedFiles);
      session.files = updatedFiles;
      session.diffs = diffs;

      for (const d of diffs) {
        this.emitEvent(session, 'file_changed', {
          stepKind: 'file_edit',
          path: d.path,
          addedLines: d.addedLines,
          removedLines: d.removedLines,
          title: `Edited ${d.path} (+${d.addedLines} / -${d.removedLines})`,
        });
      }
    });

    this.scheduleStep(session.id, 900, () => {
      if (session.status !== 'running') return;
      const cmdLine = `$ npm run test:smoke && git status --short`;
      const outLine = `PASS  worktree smoke suite (3 assertions passed in 140ms)\n M index.html\n M styles.css\n M app.js`;
      session.terminalLines.push(cmdLine, outLine);

      this.emitEvent(session, 'command_output', {
        stepKind: 'test',
        command: 'npm run test:smoke',
        output: outLine,
        title: 'Ran smoke verification in worktree (3/3 passed)',
      });
    });

    this.scheduleStep(session.id, 1380, () => {
      if (session.status !== 'running') return;

      const turnNum = session.checkpoints.length;
      const commitHash = Math.random().toString(16).slice(2, 9);
      const turnDiffs = computeDiffs(beforeSnapshot, session.files);

      const checkpoint: Checkpoint = {
        id: `chk_${session.id}_${turnNum}`,
        sessionId: session.id,
        turnNumber: turnNum,
        commitHash,
        title: `${turnPrefix}: ${promptLabel.slice(0, 48)}`,
        createdAt: new Date().toISOString(),
        filesSnapshot: session.files.map((f) => ({ ...f })),
        diffs: turnDiffs,
      };

      session.checkpoints.push(checkpoint);
      session.status = 'completed';
      session.terminalLines.push(
        `$ git commit -am "${checkpoint.title.replace(/"/g, "'")}"`,
        `[${session.worktreeBranch} ${commitHash}] ${checkpoint.title}`
      );

      this.emitEvent(session, 'assistant_message', {
        stepKind: 'message',
        title: `Committed turn #${turnNum} (${commitHash})`,
        detail: `Updated ${turnDiffs.map((d) => d.path).join(', ') || 'worktree files'} and verified live preview.`,
      });

      this.emitEvent(session, 'session_completed', {
        stepKind: 'message',
        commitHash,
        turnNumber: turnNum,
        title: `Turn #${turnNum} completed · Commit ${commitHash}`,
      });
    });
  }

  private applyTaskMutationToFiles(
    currentFiles: ProjectFileItem[],
    promptText: string,
    provider: RuntimeProvider
  ): ProjectFileItem[] {
    const cleanPrompt = promptText.trim();
    const providerTag =
      provider === 'codex'
        ? 'OpenAI Codex'
        : provider === 'claude'
        ? 'Claude Code'
        : 'Google Antigravity';

    return currentFiles.map((file) => {
      if (file.path === 'index.html') {
        const bannerHtml = `    <div class="agent-banner" data-provider="${provider}">
      <strong>${providerTag} Update:</strong> ${cleanPrompt
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .slice(0, 80)}
    </div>`;
        if (file.content.includes('class="agent-banner"')) {
          return {
            ...file,
            content: file.content.replace(
              /<div class="agent-banner"[\s\S]*?<\/div>/,
              bannerHtml.trim()
            ),
          };
        }
        return {
          ...file,
          content: file.content.replace(
            '</header>',
            `</header>\n${bannerHtml}`
          ),
        };
      }

      if (file.path === 'styles.css' && !file.content.includes('.agent-banner')) {
        return {
          ...file,
          content: `${file.content}\n.agent-banner {\n  background: #FFF0E5;\n  border: 1px solid #F47F55;\n  color: #783D28;\n  padding: 10px 12px;\n  border-radius: 12px;\n  font-size: 12.5px;\n  margin-bottom: 14px;\n}\n`,
        };
      }

      if (file.path === 'app.js') {
        const escapedTask = cleanPrompt.replace(/'/g, "\\'").slice(0, 72);
        const newEntry = `    { id: ${Date.now()}, title: '${escapedTask}', done: false },`;
        if (file.content.includes('tasks: [')) {
          return {
            ...file,
            content: file.content.replace('tasks: [', `tasks: [\n${newEntry}`),
          };
        }
      }

      return file;
    });
  }

  async sendMessage(sessionId: string, message: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error(`Session ${sessionId} not found.`);

    const clean = message.trim();
    if (!clean) return;

    const wasRunning = session.status === 'running';
    session.status = 'running';
    session.errorMessage = undefined;
    session.terminalLines.push(
      `$ hive steer --session ${session.id} "${clean.replace(/"/g, "'")}"`
    );

    this.emitEvent(session, 'assistant_message', {
      stepKind: 'message',
      role: 'user_steer',
      title: wasRunning
        ? `Steering instruction received while running`
        : `Follow-up turn started`,
      detail: clean,
    });

    if (clean.toLowerCase().includes('[fail]')) {
      session.status = 'failed';
      session.errorMessage =
        'Simulated failure triggered by steering message.';
      this.emitEvent(session, 'session_failed', {
        stepKind: 'message',
        title: 'Session failed',
        detail: session.errorMessage,
      });
      return;
    }

    this.continueWithFilePatchAndCompletion(
      session,
      clean,
      `Turn ${session.checkpoints.length}`
    );
  }

  async approve(
    sessionId: string,
    approvalId: string,
    approved: boolean
  ): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error(`Session ${sessionId} not found.`);

    const approval = session.approvals.find((a) => a.id === approvalId);
    if (!approval) return;

    approval.status = approved ? 'approved' : 'rejected';
    approval.resolvedAt = new Date().toISOString();

    this.emitEvent(session, 'approval_resolved', {
      stepKind: 'command',
      approvalId: approval.id,
      approved,
      title: approved
        ? `Approved: ${approval.actionTitle}`
        : `Rejected: ${approval.actionTitle}`,
      detail: approval.commandOrPath,
    });

    if (!approved) {
      session.status = 'paused';
      session.terminalLines.push(
        `[GATEWAY] Action rejected by user. Worktree left untouched at commit ${
          session.checkpoints[session.checkpoints.length - 1]?.commitHash ||
          'HEAD'
        }.`
      );
      this.emitEvent(session, 'session_paused', {
        stepKind: 'message',
        reason: 'approval_rejected',
        title: 'Action rejected · Session paused for steering',
      });
      return;
    }

    session.status = 'running';
    session.terminalLines.push(
      `[GATEWAY] Approval granted. Applying patch and running smoke check...`
    );
    this.continueWithFilePatchAndCompletion(
      session,
      session.prompt,
      `Turn ${session.checkpoints.length}`
    );
  }

  async stop(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    this.clearSessionTimers(sessionId);

    if (session.status === 'paused') {
      // Resume if currently paused
      session.status = 'running';
      session.terminalLines.push(`[GATEWAY] Session resumed by user.`);
      this.emitEvent(session, 'assistant_message', {
        stepKind: 'message',
        title: 'Session resumed',
        detail: 'Continuing execution in worktree.',
      });
      this.continueWithFilePatchAndCompletion(
        session,
        session.prompt,
        `Turn ${session.checkpoints.length}`
      );
      return;
    }

    session.status = 'paused';
    session.terminalLines.push(`[GATEWAY] Session paused/stopped by user.`);
    this.emitEvent(session, 'session_paused', {
      stepKind: 'message',
      reason: 'user_stopped',
      title: 'Session paused by user',
      detail: 'You can send a steering message, resume, or undo the last turn.',
    });
  }

  async undo(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    this.clearSessionTimers(sessionId);

    if (session.checkpoints.length <= 1) {
      return;
    }

    const popped = session.checkpoints.pop()!;
    const targetCheckpoint =
      session.checkpoints[session.checkpoints.length - 1];

    session.files = targetCheckpoint.filesSnapshot.map((f) => ({ ...f }));
    session.diffs = targetCheckpoint.diffs.map((d) => ({ ...d }));
    session.status = 'completed';
    session.terminalLines.push(
      `$ git reset --hard ${targetCheckpoint.commitHash}`,
      `HEAD is now at ${targetCheckpoint.commitHash} (reverted turn #${popped.turnNumber})`
    );

    this.emitEvent(session, 'file_changed', {
      stepKind: 'file_edit',
      title: `Reverted last turn (#${popped.turnNumber}) to commit ${targetCheckpoint.commitHash}`,
      detail: `Restored ${session.files.length} files from checkpoint "${targetCheckpoint.title}".`,
    });
  }

  async getSession(sessionId: string): Promise<Session> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session ${sessionId} not found.`);
    }
    return { ...session };
  }

  async listSessions(projectId: string): Promise<Session[]> {
    const all = Array.from(this.sessions.values());
    const filtered = projectId
      ? all.filter((s) => s.projectId === projectId)
      : all;
    return filtered.sort(
      (a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }

  subscribe(
    sessionId: string,
    afterSeq: number,
    onEvent: (e: AgentEvent) => void
  ): () => void {
    const session = this.sessions.get(sessionId);
    if (session) {
      // Replay any missed events with seq > afterSeq
      const missed = session.events.filter((e) => e.seq > afterSeq);
      for (const ev of missed) {
        onEvent(ev);
      }
    }

    const set = this.subscribers.get(sessionId) || new Set();
    set.add(onEvent);
    this.subscribers.set(sessionId, set);

    return () => {
      const currentSet = this.subscribers.get(sessionId);
      if (currentSet) {
        currentSet.delete(onEvent);
      }
    };
  }
}

let sharedMockGatewayInstance: MockGatewayClient | null = null;

export function getSharedMockGatewayClient(): MockGatewayClient {
  if (!sharedMockGatewayInstance) {
    sharedMockGatewayInstance = new MockGatewayClient();
  }
  return sharedMockGatewayInstance;
}
