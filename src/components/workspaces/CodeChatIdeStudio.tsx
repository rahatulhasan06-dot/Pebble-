'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3RippleButton,
  M3Slider,
  M3WavyProgress,
  M3WavySpinner,
} from '@/components/m3/M3ExpressivePrimitives';
import {
  FileCode2,
  Plus,
  PlusCircle,
  Trash2,
  Edit3,
  Download,
  RefreshCw,
  Monitor,
  Tablet,
  Smartphone,
  ArrowUp,
  ArrowLeft,
  ArrowRight,
  Zap,
  Hammer,
  Square,
  Check,
  CheckCircle2,
  X,
  Code2,
  Eye,
  Info,
  MessageSquare,
  Folder,
  FolderOpen,
  MoreHorizontal,
  MoreVertical,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  SlidersHorizontal,
  Layers,
  ListTodo,
  FileText,
  RotateCcw,
  Paperclip,
  Camera,
  HardDrive,
  Mic,
  MicOff,
  Image as ImageIcon,
  Search,
  Settings,
  Braces,
  Pencil,
  Copy,
  IndentDecrease,
  IndentIncrease,
  Sparkles,
  PanelLeft,
  Upload,
  Flag,
  ThumbsUp,
  ThumbsDown,
  Lightbulb,
  Terminal,
  AlignLeft,
  BookOpen,
} from 'lucide-react';
import JSZip from 'jszip';
import {
  UserModelProfile,
  ChatThread,
  ChatMessage,
  ChatAttachment,
  DecryptedSecretBundle,
  ThinkingLevel,
} from '@/lib/types';
import {
  createSanitizedProjectZip,
  sanitizeZipFilePath,
} from '@/lib/phase2-security';
import {
  persistWorkspaceArtifactToIndexedDb,
  loadWorkspaceArtifactsFromIndexedDb,
} from '@/lib/indexeddb-manager';
import { SandboxedPreviewIframe } from './SandboxedPreviewIframe';
import { AgentTraceCard } from './AgentTraceCard';
import { SanitizedMarkdownRenderer } from '@/lib/markdown-sanitizer';
import { StreamingBubble } from '@/components/StreamingBubble';
import { ReportFlagButton } from '@/components/ReportContentDialog';
import {
  runAutonomousCodingAgentLoop,
  AgentStepTrace,
} from '@/lib/coding-agent/agent-loop';
import {
  runProjectTestsInSandbox,
  SandboxTestSuiteResult,
} from '@/lib/coding-agent/shadow-verifier';
import {
  extractConstitutionalMemory,
  discoverAllAvailableSkills,
} from '@/lib/coding-agent/universal-skills';
import {
  ProjectFileItem,
  StagedFileDiffItem,
  extractFilepathBlocksFromMarkdown,
  computeProjectFileDiffs,
} from '@/lib/coding-agent/project-files';
import {
  buildCompressedCognitiveState,
  CompressedCognitiveState,
} from '@/lib/coding-agent/context-compressor';
import {
  STUDIO_MODE_OPTIONS,
  STUDIO_PREVIEW_TIPS,
  STUDIO_CHAT_SUGGESTIONS,
  StudioSettingsTabId,
  buildInstantStarterFilesForPrompt,
} from './CodeChatStudioData';
import {
  CodeChatStudioSheetAndTray,
  AppVersionHistoryItem,
} from './CodeChatStudioSheetAndTray';

export type { ProjectFileItem };
export { extractFilepathBlocksFromMarkdown };

export interface ArchitectureTaskItem {
  id: string;
  title: string;
  category: 'Core UI' | 'State & Logic' | 'QA & Polish';
  completed: boolean;
}

interface FileTreeNode {
  name: string;
  path: string;
  type: 'folder' | 'file';
  children?: FileTreeNode[];
  file?: ProjectFileItem;
}

const DEFAULT_SYSTEM_INSTRUCTION =
  'You are a senior full-stack software architect and UI engineer. Write clean, modular, accessible code with zero dead UI or placeholder debris. Always output full file contents with a `// filepath: filename.ext` comment on line 1 of every code block.';

const STACK_OPTIONS = [
  {
    id: 'HTML/CSS/JS Website',
    label: 'HTML/CSS/JS Website',
    desc: 'Zero-build multi-file web app with instant live preview',
  },
  {
    id: 'React + Tailwind',
    label: 'React + Tailwind',
    desc: 'Component-driven UI with utility classes and interactive state',
  },
  {
    id: 'TypeScript',
    label: 'TypeScript',
    desc: 'Strictly typed application architecture and modules',
  },
  {
    id: 'Python',
    label: 'Python',
    desc: 'Backend scripts, FastAPI/Flask services, and data pipelines',
  },
  {
    id: 'Node.js',
    label: 'Node.js',
    desc: 'Server-side JavaScript APIs, CLI tools, and microservices',
  },
] as const;

const MODE_OPTIONS = STUDIO_MODE_OPTIONS;

type StudioSection = 'chat' | 'preview' | 'codebase' | 'architecture';

/**
 * Parses markdown checklist items `- [ ] Task` or `- [x] Task` from ARCHITECTURE.md
 */
function parseChecklistFromArchitectureMd(
  md: string
): ArchitectureTaskItem[] {
  if (!md.trim()) return [];
  const lines = md.split('\n');
  const tasks: ArchitectureTaskItem[] = [];
  lines.forEach((line, idx) => {
    const match = line.match(/^\s*-\s*\[([ xX])\]\s*(.+)$/);
    if (match) {
      const completed = match[1].toLowerCase() === 'x';
      const title = match[2].trim();
      const category: ArchitectureTaskItem['category'] =
        title.toLowerCase().includes('style') ||
        title.toLowerCase().includes('html') ||
        title.toLowerCase().includes('ui') ||
        title.toLowerCase().includes('layout')
          ? 'Core UI'
          : title.toLowerCase().includes('verify') ||
            title.toLowerCase().includes('test') ||
            title.toLowerCase().includes('responsive')
          ? 'QA & Polish'
          : 'State & Logic';
      tasks.push({
        id: `arch-task-${idx}`,
        title,
        category,
        completed,
      });
    }
  });
  return tasks;
}

/**
 * Parses structured sections (Product Brief, Technical Architecture, Execution Flow steps, and Planned Files)
 * from ARCHITECTURE.md so the Planning Architecture visual cards stay 100% synced with AI-generated plans.
 */
function parseStructuredPlanFromArchitectureMd(md: string): {
  productBrief: string;
  techSpec: string;
  executionSteps: string[];
  plannedFiles: string[];
} {
  if (!md.trim()) {
    return {
      productBrief: '',
      techSpec: '',
      executionSteps: [],
      plannedFiles: [],
    };
  }

  const sections = md.split(/^##\s+/m);
  let productBrief = '';
  let techSpec = '';
  const executionSteps: string[] = [];

  for (const rawSec of sections) {
    const lines = rawSec.split('\n');
    const header = (lines[0] || '').trim().toLowerCase();
    const bodyLines = lines
      .slice(1)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('```'));

    if (
      header.includes('product brief') ||
      header.includes('overview') ||
      header.includes('objective') ||
      header.includes('how the prompt works')
    ) {
      productBrief = bodyLines
        .map((l) => l.replace(/^[-*]\s+/, '').replace(/\*\*/g, ''))
        .join('\n');
    } else if (
      header.includes('technical') ||
      header.includes('file') ||
      header.includes('architecture')
    ) {
      techSpec = bodyLines
        .filter((l) => !/^\s*-\s*\[[ xX]\]/.test(l))
        .map((l) => l.replace(/^[-*]\s+/, ''))
        .join('\n');
    } else if (
      header.includes('execution') ||
      header.includes('flow') ||
      header.includes('how it works') ||
      header.includes('step')
    ) {
      for (const line of bodyLines) {
        if (/^\s*-\s*\[[ xX]\]/.test(line)) continue;
        const cleaned = line
          .replace(/^(?:\d+[.)]|[-*])\s+/, '')
          .replace(/\*\*/g, '')
          .trim();
        if (cleaned) {
          executionSteps.push(cleaned);
        }
      }
    }
  }

  // Extract referenced file paths in backticks (e.g., `app/page.tsx`, `index.html`)
  const fileSet = new Set<string>();
  const fileTickRegex = /`([a-zA-Z0-9_./-]+\.[a-zA-Z0-9]+)`/g;
  let match: RegExpExecArray | null;
  while ((match = fileTickRegex.exec(md)) !== null) {
    const candidate = sanitizeZipFilePath(match[1]);
    if (candidate && candidate.includes('.')) {
      fileSet.add(candidate);
    }
  }

  return {
    productBrief,
    techSpec,
    executionSteps,
    plannedFiles: Array.from(fileSet),
  };
}

/**
 * Builds a hierarchical folder/file tree from flat project file paths.
 */
function buildHierarchicalFileTree(files: ProjectFileItem[]): FileTreeNode[] {
  const root: FileTreeNode[] = [];

  for (const file of files) {
    const parts = file.path.split('/').filter(Boolean);
    let currentLevel = root;
    let currentPath = '';

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      const isLast = i === parts.length - 1;

      if (isLast) {
        currentLevel.push({
          name: part,
          path: file.path,
          type: 'file',
          file,
        });
      } else {
        let folderNode = currentLevel.find(
          (n) => n.type === 'folder' && n.name === part
        );
        if (!folderNode) {
          folderNode = {
            name: part,
            path: currentPath,
            type: 'folder',
            children: [],
          };
          currentLevel.push(folderNode);
        }
        currentLevel = folderNode.children!;
      }
    }
  }

  const sortNodes = (nodes: FileTreeNode[]): FileTreeNode[] => {
    return nodes
      .map((n) =>
        n.type === 'folder' && n.children
          ? { ...n, children: sortNodes(n.children) }
          : n
      )
      .sort((a, b) => {
        if (a.type !== b.type) {
          return a.type === 'folder' ? -1 : 1;
        }
        return a.name.localeCompare(b.name);
      });
  };

  return sortNodes(root);
}

/**
 * Returns the file-type icon matching the user's IDE screenshot:
 * - .css -> Red/coral Pencil icon
 * - .ts / .tsx / .js / .jsx -> Sky-blue AlignLeft code-lines icon
 * - .json -> Yellow Braces {} icon
 * - Other -> Soft gray FileText icon
 */
function renderIdeFileTypeIcon(filePath: string) {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.css') || lower.endsWith('.scss')) {
    return <Pencil className="w-3.5 h-3.5 text-[#F87171] shrink-0" />;
  }
  if (lower.endsWith('.json')) {
    return <Braces className="w-3.5 h-3.5 text-[#FACC15] shrink-0" />;
  }
  if (
    lower.endsWith('.tsx') ||
    lower.endsWith('.ts') ||
    lower.endsWith('.jsx') ||
    lower.endsWith('.js')
  ) {
    return <AlignLeft className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />;
  }
  return <FileText className="w-3.5 h-3.5 text-[#D4D4D8] shrink-0" />;
}

/**
 * Lightweight syntax highlighter for a single line of code, matching the exact VS Code Dark+ / Studio palette
 * in the user's screenshot (blue keywords, coral strings, mint identifiers, gold braces, green comments).
 */
function renderSyntaxHighlightedLine(line: string): React.ReactNode {
  if (!line) return '\u00A0';

  const trimmed = line.trimStart();
  if (trimmed.startsWith('//') || trimmed.startsWith('#')) {
    return <span className="text-[#6A9955]">{line}</span>;
  }

  const tokenRegex =
    /('[^']*'|"[^"]*"|`[^`]*`|\b(?:import|from|export|default|const|let|var|function|return|if|else|async|await|type|interface|extends|implements|new|try|catch|finally|for|while|switch|case|break|continue|boolean|string|number|true|false|null|undefined)\b|[{}()[\].,:;]|\/\/.*$|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyCounter = 0;

  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parts.push(line.slice(lastIndex, match.index));
    }

    const token = match[0];
    keyCounter += 1;

    if (token.startsWith('//')) {
      parts.push(
        <span key={keyCounter} className="text-[#6A9955]">
          {token}
        </span>
      );
    } else if (
      token.startsWith("'") ||
      token.startsWith('"') ||
      token.startsWith('`')
    ) {
      const isExternalModule = token === "'lucide-react'";
      parts.push(
        <span
          key={keyCounter}
          className={`text-[#CE9178] ${
            isExternalModule
              ? 'underline decoration-wavy decoration-[#F87171]'
              : ''
          }`}
        >
          {token}
        </span>
      );
    } else if (
      /^(?:import|from|export|default|const|let|var|function|return|if|else|async|await|type|interface|extends|implements|new|try|catch|finally|for|while|switch|case|break|continue|boolean|string|number|true|false|null|undefined)$/.test(
        token
      )
    ) {
      parts.push(
        <span key={keyCounter} className="text-[#569CD6]">
          {token}
        </span>
      );
    } else if (/^[{}()[\]]$/.test(token)) {
      parts.push(
        <span key={keyCounter} className="text-[#FFD700]">
          {token}
        </span>
      );
    } else if (/^[.,:;]$/.test(token)) {
      parts.push(
        <span key={keyCounter} className="text-[#D4D4D8]">
          {token}
        </span>
      );
    } else {
      parts.push(
        <span key={keyCounter} className="text-[#4EC9B0]">
          {token}
        </span>
      );
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < line.length) {
    parts.push(line.slice(lastIndex));
  }

  return parts;
}

/**
 * Strips any legacy `[Stack: ... | Mode: ... | Current Project Files: ...]`
 * and `System Instruction:` engineering preamble so user chat bubbles only
 * display the user's actual typed prompt.
 */
function formatCleanUserBubbleText(rawContent: string): string {
  const trimmed = rawContent.trim();
  if (!trimmed.startsWith('[Stack:')) {
    return rawContent;
  }

  const userReqMarker = 'User Request:';
  const markerIdx = trimmed.indexOf(userReqMarker);
  if (markerIdx !== -1) {
    const extracted = trimmed.slice(markerIdx + userReqMarker.length).trim();
    if (extracted) {
      return extracted;
    }
  }

  // Fallback for older stored messages without a "User Request:" delimiter:
  // remove the [Stack: ...] header, System Instruction line, and standard mode boilerplate
  const cleanedLines = trimmed
    .split('\n')
    .filter((line) => {
      const l = line.trim();
      if (!l) return false;
      if (l.startsWith('[Stack:') && l.endsWith(']')) return false;
      if (l.startsWith('System Instruction:')) return false;
      if (l.startsWith('Neutral Default Mode:')) return false;
      if (l.startsWith('Generate the complete multi-file application (')) return false;
      if (l.startsWith('PLAN MODE (Architecture Blueprint First):')) return false;
      if (l.startsWith('Diagnose the root cause of the bug,')) return false;
      return true;
    });

  return cleanedLines.length > 0 ? cleanedLines.join('\n').trim() : rawContent;
}

export function CodeChatIdeStudio({
  currentThread,
  workspaceThreads = [],
  onSelectThread,
  onStartNewChat,
  profiles = [],
  activeModelId = null,
  onSelectModelId,
  activeProfile,
  unlockedSecretsMap,
  isGenerating,
  streamingPreviewText,
  initialPromptHandoff,
  onClearPromptHandoff,
  onSendMessage,
  onStopGenerating,
  onOpenModelsManager,
  onBackToPlayground,
  onHideAssistantMessage,
  onAppendCompletedTurn,
  onToggleSidePanel,
  thinkingLevel: externalThinkingLevel,
  onChangeThinkingLevel,
}: {
  currentThread: ChatThread;
  workspaceThreads?: ChatThread[];
  onSelectThread?: (tId: string) => void;
  onStartNewChat?: () => void;
  profiles?: UserModelProfile[];
  activeModelId?: string | null;
  onSelectModelId?: (id: string) => void;
  activeProfile: UserModelProfile | null;
  unlockedSecretsMap: Record<string, DecryptedSecretBundle>;
  isGenerating: boolean;
  streamingPreviewText: string;
  initialPromptHandoff?: string | null;
  onClearPromptHandoff?: () => void;
  onSendMessage: (
    promptText: string,
    attachments?: ChatAttachment[],
    llmPromptOverride?: string
  ) => void;
  onStopGenerating: () => void;
  onOpenModelsManager: () => void;
  onBackToPlayground?: () => void;
  onHideAssistantMessage?: (msgId: string) => void;
  onAppendCompletedTurn?: (
    userMsg: ChatMessage,
    assistantMsg: ChatMessage
  ) => void;
  onToggleSidePanel?: () => void;
  thinkingLevel?: ThinkingLevel;
  onChangeThinkingLevel?: (level: ThinkingLevel) => void;
}) {
  // Agent Execution Autonomy Mode: 'full_auto' (auto-commits verified changes) | 'supervised' (stages changes for manual approval)
  const [agentAutonomyMode, setAgentAutonomyMode] = useState<
    'full_auto' | 'supervised'
  >('full_auto');

  // Codebase IDE View Mode: 'code' (editable syntax editor) | 'diff' (inline green/red Myers/LCS diff viewer)
  const [codebaseEditorMode, setCodebaseEditorMode] = useState<'code' | 'diff'>(
    'code'
  );
  const [lastCommittedDiffs, setLastCommittedDiffs] = useState<
    StagedFileDiffItem[]
  >([]);

  useEffect(() => {
    try {
      window.localStorage.removeItem('pebble_chat_code_top_mode_v1');
      const savedAutonomy = window.localStorage.getItem(
        'pebble_agent_autonomy_mode_v1'
      );
      if (savedAutonomy === 'full_auto' || savedAutonomy === 'supervised') {
        setAgentAutonomyMode(savedAutonomy);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleSwitchAgentAutonomyMode = (
    nextMode: 'full_auto' | 'supervised'
  ) => {
    setAgentAutonomyMode(nextMode);
    try {
      window.localStorage.setItem('pebble_agent_autonomy_mode_v1', nextMode);
    } catch {
      // ignore storage errors
    }
  };

  // Low / Medium / Max Token & Step Budget State (6 / 12 / 20 steps)
  const [localThinkingLevel, setLocalThinkingLevel] =
    useState<ThinkingLevel>('medium');
  const effectiveThinkingLevel: ThinkingLevel =
    externalThinkingLevel || localThinkingLevel;
  const maxAgentSteps =
    effectiveThinkingLevel === 'low'
      ? 6
      : effectiveThinkingLevel === 'high'
      ? 20
      : 12;

  const handleSelectThinkingLevel = (level: ThinkingLevel) => {
    setLocalThinkingLevel(level);
    onChangeThinkingLevel?.(level);
  };

  // Autonomous Agent Loop, Staged Approval Gate & Universal Skills State (Classic BYOK Studio)
  const [agentTraces, setAgentTraces] = useState<AgentStepTrace[]>([]);
  const [isAgentLoopRunning, setIsAgentLoopRunning] = useState(false);
  const [stagedAgentFiles, setStagedAgentFiles] = useState<
    ProjectFileItem[] | null
  >(null);
  const [previewStagedChanges, setPreviewStagedChanges] = useState(false);
  const [expandedStagedDiffs, setExpandedStagedDiffs] = useState<
    Record<string, boolean>
  >({});
  const [checkpointFiles, setCheckpointFiles] = useState<
    ProjectFileItem[] | null
  >(null);
  const agentAbortRef = useRef<AbortController | null>(null);
  const [skillsMenuOpen, setSkillsMenuOpen] = useState(false);
  const skillsMenuRef = useRef<HTMLDivElement | null>(null);
  const zipProjectInputRef = useRef<HTMLInputElement | null>(null);

  // Bottom 4-Section Switcher State: Chat, Preview, Codebase, Planning Architecture
  const [activeSection, setActiveSection] = useState<StudioSection>('chat');

  // Chat Bar Mode Slider ('Default' | 'Plan' | 'Max')
  const [selectedMode, setSelectedMode] = useState<string>('Default');
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const modeMenuRef = useRef<HTMLDivElement | null>(null);

  // Lower-Left Plus (+) Attachment Menu & Attachments State
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const attachMenuRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraFallbackInputRef = useRef<HTMLInputElement | null>(null);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);

  // Instant Camera Modal State
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);

  // Google Drive Import Modal State
  const [driveModalOpen, setDriveModalOpen] = useState(false);
  const [driveUrlInput, setDriveUrlInput] = useState('');
  const [driveTitleInput, setDriveTitleInput] = useState('');
  const [driveNotesInput, setDriveNotesInput] = useState('');

  // Voice Dictation (Microphone) State
  const [isListening, setIsListening] = useState(false);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const recognitionRef = useRef<any>(null);

  // Right / Bottom Settings Sheet & More Tray State (opened via bottom-right 3-dot button)
  const [moreTrayOpen, setMoreTrayOpen] = useState(false);
  const [settingsSidebarOpen, setSettingsSidebarOpen] = useState(false);
  const [settingsActiveTab, setSettingsActiveTab] =
    useState<StudioSettingsTabId>('chat');
  const [previewTipsOpen, setPreviewTipsOpen] = useState<boolean>(true);
  const [previewTipIndex, setPreviewTipIndex] = useState<number>(0);
  const [chatThreadMenuOpen, setChatThreadMenuOpen] = useState<boolean>(false);
  const chatThreadMenuRef = useRef<HTMLDivElement | null>(null);
  const [suggestionsStripVisible, setSuggestionsStripVisible] =
    useState<boolean>(true);
  const [collapsedActionHistoryByMsgId, setCollapsedActionHistoryByMsgId] =
    useState<Record<string, boolean>>({});
  const [versionHistory, setVersionHistory] = useState<AppVersionHistoryItem[]>(
    []
  );
  const [feedbackByMsgId, setFeedbackByMsgId] = useState<
    Record<string, 'up' | 'down' | null>
  >({});
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [customSystemInstruction, setCustomSystemInstruction] = useState(
    DEFAULT_SYSTEM_INSTRUCTION
  );
  const [selectedStack, setSelectedStack] = useState<string>(
    STACK_OPTIONS[0].id
  );

  // Prompt Composer Input
  const [chatInput, setChatInput] = useState('');
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Project File Tree & IDE State: starts completely empty until user generates or creates files
  const [files, setFiles] = useState<ProjectFileItem[]>([]);
  const hydratedTreeRef = useRef<boolean>(false);
  const [activeFilePath, setActiveFilePath] = useState<string>('');
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [explorerOpen, setExplorerOpen] = useState(true);
  const [fileSearchOpen, setFileSearchOpen] = useState(false);
  const [fileSearchQuery, setFileSearchQuery] = useState('');
  const [expandedFolders, setExpandedFolders] = useState<
    Record<string, boolean>
  >({});
  const [fileActionMenuPath, setFileActionMenuPath] = useState<string | null>(
    null
  );
  const [editorSettingsOpen, setEditorSettingsOpen] = useState(false);
  const [editorWordWrap, setEditorWordWrap] = useState(false);
  const [editorShowLineNumbers, setEditorShowLineNumbers] = useState(true);
  const [editorFontSize, setEditorFontSize] = useState<number>(13);
  const [copiedCodeNotice, setCopiedCodeNotice] = useState(false);

  const [newFileName, setNewFileName] = useState('');
  const [isAddingFile, setIsAddingFile] = useState(false);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameInput, setRenameInput] = useState('');
  const [isExportingZip, setIsExportingZip] = useState(false);

  // Planning Architecture Tab State: starts empty until a plan is created
  const [archViewMode, setArchViewMode] = useState<'structured' | 'markdown'>(
    'structured'
  );
  const [newTaskInput, setNewTaskInput] = useState('');
  const [newStepInput, setNewStepInput] = useState('');
  const [productBriefDraft, setProductBriefDraft] = useState('');
  const [techSpecDraft, setTechSpecDraft] = useState('');
  const [executionStepsDraft, setExecutionStepsDraft] = useState<string[]>([]);
  const [lastPlannedPrompt, setLastPlannedPrompt] = useState<string | null>(
    null
  );
  const pendingPlanTransitionRef = useRef<boolean>(false);
  const processedMsgCountRef = useRef<number>(currentThread.messages.length);

  // Live Preview Viewport & Sandbox Test Runner State
  const [viewportMode, setViewportMode] = useState<
    'desktop' | 'tablet' | 'mobile'
  >('desktop');
  const [previewKey, setPreviewKey] = useState(0);
  const [isRunningSandboxTests, setIsRunningSandboxTests] = useState(false);
  const [sandboxTestResult, setSandboxTestResult] =
    useState<SandboxTestSuiteResult | null>(null);
  const [sandboxConsoleOpen, setSandboxConsoleOpen] = useState(false);

  const handleRunSandboxTests = async () => {
    if (isRunningSandboxTests) return;
    setIsRunningSandboxTests(true);
    setSandboxConsoleOpen(true);
    try {
      const result = await runProjectTestsInSandbox(activePreviewFiles);
      setSandboxTestResult(result);
    } catch (err) {
      setSandboxTestResult({
        status: 'failed',
        passedCount: 0,
        failedCount: 1,
        totalCount: 1,
        testResults: [
          {
            name: 'Sandbox runner error',
            passed: false,
            error:
              err instanceof Error ? err.message : 'Failed to execute tests.',
          },
        ],
        consoleLogs: [],
        compileDiagnostics: [],
        durationMs: 0,
      });
    } finally {
      setIsRunningSandboxTests(false);
    }
  };

  const recordVersionSnapshot = (
    label: string,
    snapshotFiles: ProjectFileItem[]
  ) => {
    if (!snapshotFiles || snapshotFiles.length === 0) return;
    setVersionHistory((prev) => [
      {
        id: `ver_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        promptTitle: label,
        timestamp: Date.now(),
        fileCount: snapshotFiles.length,
        isCurrent: true,
        snapshotFiles: snapshotFiles.map((f) => ({ ...f })),
      },
      ...prev.slice(0, 19).map((v) => ({ ...v, isCurrent: false })),
    ]);
  };

  const selectedModeIndex = useMemo(() => {
    const idx = MODE_OPTIONS.findIndex((m) => m.id === selectedMode);
    return idx >= 0 ? idx : 0;
  }, [selectedMode]);

  const activeModeObj = MODE_OPTIONS[selectedModeIndex] || MODE_OPTIONS[0];

  const focusChatComposer = (modeToSet?: string) => {
    if (modeToSet) {
      setSelectedMode(modeToSet);
    }
    setActiveSection('chat');
    setTimeout(() => {
      composerTextareaRef.current?.focus();
    }, 60);
  };

  const stopCameraStream = () => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
  };

  // Close popovers on outside click or Escape
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        modeMenuRef.current &&
        !modeMenuRef.current.contains(e.target as Node)
      ) {
        setModeMenuOpen(false);
      }
      if (
        attachMenuRef.current &&
        !attachMenuRef.current.contains(e.target as Node)
      ) {
        setAttachMenuOpen(false);
      }
      if (
        skillsMenuRef.current &&
        !skillsMenuRef.current.contains(e.target as Node)
      ) {
        setSkillsMenuOpen(false);
      }
      if (
        chatThreadMenuRef.current &&
        !chatThreadMenuRef.current.contains(e.target as Node)
      ) {
        setChatThreadMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setModeMenuOpen(false);
        setAttachMenuOpen(false);
        setSkillsMenuOpen(false);
        setChatThreadMenuOpen(false);
        setSettingsSidebarOpen(false);
        setDriveModalOpen(false);
        setFileActionMenuPath(null);
        setEditorSettingsOpen(false);
        stopCameraStream();
        setCameraModalOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  // Cleanup camera & speech on unmount
  useEffect(() => {
    return () => {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  // Hydrate Chat & Code project tree from IndexedDB on workspace open
  useEffect(() => {
    let mounted = true;
    loadWorkspaceArtifactsFromIndexedDb('code_chat')
      .then((records) => {
        if (!mounted) return;
        const treeRecord = records.find(
          (r) => r.id === 'code_chat_project_tree_v2'
        );
        const savedFiles = treeRecord?.payload?.files as
          | ProjectFileItem[]
          | undefined;
        if (Array.isArray(savedFiles) && savedFiles.length > 0) {
          setFiles(savedFiles);
          const firstCodeFile =
            savedFiles.find(
              (f) => f.path.toLowerCase() !== 'architecture.md'
            ) || savedFiles[0];
          if (firstCodeFile) {
            setActiveFilePath(firstCodeFile.path);
            setOpenTabs([firstCodeFile.path]);
          }
          const archFile = savedFiles.find(
            (f) => f.path.toLowerCase() === 'architecture.md'
          );
          if (archFile) {
            const parsed = parseStructuredPlanFromArchitectureMd(
              archFile.content
            );
            setProductBriefDraft(parsed.productBrief);
            setTechSpecDraft(parsed.techSpec);
            setExecutionStepsDraft(parsed.executionSteps);
          }
        }
        hydratedTreeRef.current = true;
      })
      .catch(() => {
        hydratedTreeRef.current = true;
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Persist Chat & Code project tree to IndexedDB whenever files change
  useEffect(() => {
    if (!hydratedTreeRef.current) return;
    persistWorkspaceArtifactToIndexedDb({
      id: 'code_chat_project_tree_v2',
      workspaceId: 'code_chat',
      title: 'Chat & Code Project Tree',
      updatedAt: new Date().toISOString(),
      payload: {
        files,
      },
    }).catch(() => {});
  }, [files]);

  // Real-time Constitutional Memory, Progressive Skills & Compressed Cognitive State (CCS)
  const constitutionalContext = useMemo(
    () => extractConstitutionalMemory(files),
    [files]
  );
  const availableSkills = useMemo(
    () => discoverAllAvailableSkills(files),
    [files]
  );
  const liveCognitiveState = useMemo<CompressedCognitiveState>(
    () =>
      buildCompressedCognitiveState({
        files,
        messages: currentThread.messages,
        activeRuleFiles: constitutionalContext.activeRuleFiles,
        combinedRulesMarkdown: constitutionalContext.combinedRulesMarkdown,
      }),
    [files, currentThread.messages, constitutionalContext]
  );

  const handleImportZipRepository = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const zip = await JSZip.loadAsync(file);
      const imported: ProjectFileItem[] = [];
      for (const [rawRelPath, entry] of Object.entries(zip.files)) {
        if (entry.dir) continue;
        const safePath = sanitizeZipFilePath(rawRelPath);
        if (!safePath) continue;
        if (
          /\.(png|jpg|jpeg|gif|webp|ico|woff|woff2|ttf|eot|mp4|mp3|pdf|zip)$/i.test(
            safePath
          )
        ) {
          continue;
        }
        const text = await entry.async('string');
        imported.push({ path: safePath, content: text });
      }
      if (imported.length > 0) {
        setFiles((prev) => {
          const map = new Map(prev.map((f) => [f.path, f.content]));
          for (const item of imported) {
            map.set(item.path, item.content);
          }
          return Array.from(map.entries()).map(([path, content]) => ({
            path,
            content,
          }));
        });
        selectAndOpenFile(imported[0].path);
        setPreviewKey((k) => k + 1);
      }
    } catch {
      // ignore invalid zip
    } finally {
      e.target.value = '';
    }
  };

  // Consume cross-workspace prompt handoff if provided
  useEffect(() => {
    if (initialPromptHandoff) {
      setChatInput(initialPromptHandoff);
      onClearPromptHandoff?.();
    }
  }, [initialPromptHandoff, onClearPromptHandoff]);

  // Helper to select a file and ensure its parent folders and tab are open
  const selectAndOpenFile = (filePath: string) => {
    setActiveFilePath(filePath);
    setOpenTabs((prev) =>
      prev.includes(filePath) ? prev : [...prev, filePath]
    );
    const segments = filePath.split('/');
    if (segments.length > 1) {
      setExpandedFolders((prev) => {
        const next = { ...prev };
        let curr = '';
        for (let i = 0; i < segments.length - 1; i++) {
          curr = curr ? `${curr}/${segments[i]}` : segments[i];
          next[curr] = true;
        }
        return next;
      });
    }
  };

  // Automatically parse any new assistant message for `// filepath: ...` blocks and merge into file tree.
  // If the prompt was sent in Plan mode, sync the plan into ARCHITECTURE.md and auto-open Planning Architecture!
  useEffect(() => {
    const assistantMessages = currentThread.messages.filter(
      (m) => m.role === 'assistant' && !m.isError
    );
    if (assistantMessages.length === 0) return;

    const isNewMessage =
      currentThread.messages.length > processedMsgCountRef.current;
    processedMsgCountRef.current = currentThread.messages.length;

    const latestMsg = assistantMessages[assistantMessages.length - 1];
    const extracted = extractFilepathBlocksFromMarkdown(latestMsg.content);

    let updatedArchMd: string | null = null;

    if (extracted.length > 0) {
      const archBlock = extracted.find(
        (f) => f.path.toLowerCase() === 'architecture.md'
      );
      if (archBlock) {
        updatedArchMd = archBlock.content;
      }

      setFiles((prev) => {
        const map = new Map(prev.map((f) => [f.path, f.content]));
        for (const item of extracted) {
          map.set(
            item.path.toLowerCase() === 'architecture.md'
              ? 'ARCHITECTURE.md'
              : item.path,
            item.content
          );
        }
        return Array.from(map.entries()).map(([path, content]) => ({
          path,
          content,
        }));
      });
      const firstCodeFile =
        extracted.find((f) => f.path.toLowerCase() !== 'architecture.md') ||
        extracted[0];
      selectAndOpenFile(firstCodeFile.path);
    } else if (pendingPlanTransitionRef.current && latestMsg.content.trim()) {
      // Fallback: if the model wrote a markdown plan directly without `// filepath: ARCHITECTURE.md`,
      // wrap and store it in ARCHITECTURE.md so Planning Architecture still displays the full structure.
      const fallbackMd = latestMsg.content.includes('## ')
        ? latestMsg.content
        : `# Planning Architecture\n\n## 1. Product Brief\n${latestMsg.content}\n\n## 2. Technical Architecture & File Specification\n- \`index.html\`, \`styles.css\`, \`app.js\`\n\n## 3. Execution Flow\n1. Parse user input and initialize component state.\n2. Render updated UI components and interactive handlers.\n3. Verify layout responsiveness and state persistence.\n\n## 4. Implementation Task Checklist\n- [ ] Implement core UI layout and styling for the planned prompt\n- [ ] Wire interactive state and event handlers\n- [ ] Verify end-to-end behavior in Live Preview`;
      updatedArchMd = fallbackMd;
      setFiles((prev) => {
        const exists = prev.some(
          (f) => f.path.toLowerCase() === 'architecture.md'
        );
        if (exists) {
          return prev.map((f) =>
            f.path.toLowerCase() === 'architecture.md'
              ? { ...f, path: 'ARCHITECTURE.md', content: fallbackMd }
              : f
          );
        }
        return [...prev, { path: 'ARCHITECTURE.md', content: fallbackMd }];
      });
    }

    if (updatedArchMd) {
      const parsed = parseStructuredPlanFromArchitectureMd(updatedArchMd);
      setProductBriefDraft(parsed.productBrief);
      setTechSpecDraft(parsed.techSpec);
      setExecutionStepsDraft(parsed.executionSteps);
    }

    if (pendingPlanTransitionRef.current && isNewMessage) {
      pendingPlanTransitionRef.current = false;
      setArchViewMode('structured');
      setActiveSection('architecture');
    }
  }, [currentThread.messages]);

  const activeFile =
    files.find((f) => f.path === activeFilePath) || files[0] || null;

  // Source files used by Live Preview: stagedAgentFiles when "Preview staged changes" is active, otherwise committed `files`
  const activePreviewFiles = useMemo(
    () =>
      previewStagedChanges && stagedAgentFiles && stagedAgentFiles.length > 0
        ? stagedAgentFiles
        : files,
    [previewStagedChanges, stagedAgentFiles, files]
  );

  const hasPreviewableFiles = useMemo(
    () =>
      activePreviewFiles.some(
        (f) => f.path.toLowerCase() !== 'architecture.md'
      ),
    [activePreviewFiles]
  );

  const filteredFilesForTree = useMemo(() => {
    const q = fileSearchQuery.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.path.toLowerCase().includes(q));
  }, [files, fileSearchQuery]);

  const hierarchicalTree = useMemo(
    () => buildHierarchicalFileTree(filteredFilesForTree),
    [filteredFilesForTree]
  );

  const handleToggleCollapseAllFolders = () => {
    const anyExpanded = Object.values(expandedFolders).some(Boolean);
    if (anyExpanded) {
      setExpandedFolders({});
    } else {
      const allFolders: Record<string, boolean> = {};
      files.forEach((f) => {
        const parts = f.path.split('/');
        let curr = '';
        for (let i = 0; i < parts.length - 1; i++) {
          curr = curr ? `${curr}/${parts[i]}` : parts[i];
          allFolders[curr] = true;
        }
      });
      setExpandedFolders(allFolders);
    }
  };

  const existingArchitectureFile = useMemo(
    () =>
      stagedAgentFiles?.find(
        (f) => f.path.toLowerCase() === 'architecture.md'
      ) ||
      files.find((f) => f.path.toLowerCase() === 'architecture.md') ||
      null,
    [stagedAgentFiles, files]
  );

  const architectureFile = useMemo(
    () =>
      existingArchitectureFile || {
        path: 'ARCHITECTURE.md',
        content: '',
      },
    [existingArchitectureFile]
  );

  const architectureTasks = useMemo(
    () => parseChecklistFromArchitectureMd(architectureFile.content),
    [architectureFile.content]
  );

  const parsedArchDetails = useMemo(
    () => parseStructuredPlanFromArchitectureMd(architectureFile.content),
    [architectureFile.content]
  );

  const updateArchitectureMarkdown = (nextMd: string) => {
    setFiles((prev) => {
      const exists = prev.some(
        (f) => f.path.toLowerCase() === 'architecture.md'
      );
      if (exists) {
        return prev.map((f) =>
          f.path.toLowerCase() === 'architecture.md'
            ? { ...f, content: nextMd }
            : f
        );
      }
      return [...prev, { path: 'ARCHITECTURE.md', content: nextMd }];
    });
    const parsed = parseStructuredPlanFromArchitectureMd(nextMd);
    setProductBriefDraft(parsed.productBrief);
    setTechSpecDraft(parsed.techSpec);
    setExecutionStepsDraft(parsed.executionSteps);
  };

  const handleToggleArchitectureTask = (taskTitle: string) => {
    const lines = architectureFile.content.split('\n');
    const updatedLines = lines.map((line) => {
      const match = line.match(/^(\s*-\s*\[)([ xX])(\]\s*)(.+)$/);
      if (match && match[4].trim() === taskTitle) {
        const nextCheck = match[2].toLowerCase() === 'x' ? ' ' : 'x';
        return `${match[1]}${nextCheck}${match[3]}${match[4]}`;
      }
      return line;
    });
    updateArchitectureMarkdown(updatedLines.join('\n'));
  };

  const handleAddArchitectureTask = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newTaskInput.trim();
    if (!clean) return;
    const nextMd = `${architectureFile.content.trimEnd()}\n- [ ] ${clean}\n`;
    updateArchitectureMarkdown(nextMd);
    setNewTaskInput('');
  };

  const handleDeleteArchitectureTask = (taskTitle: string) => {
    const lines = architectureFile.content.split('\n');
    const filtered = lines.filter((line) => {
      const match = line.match(/^\s*-\s*\[[ xX]\]\s*(.+)$/);
      return !(match && match[1].trim() === taskTitle);
    });
    updateArchitectureMarkdown(filtered.join('\n'));
  };

  // Assemble isolated HTML document for `<iframe sandbox="allow-scripts">`
  // Renders from `stagedAgentFiles` when "Preview staged changes" is toggled on, without committing them.
  const compiledPreviewSrcDoc = useMemo(() => {
    const htmlFile =
      activePreviewFiles.find((f) => f.path === 'index.html')?.content ||
      activePreviewFiles.find((f) => f.path.endsWith('.html'))?.content ||
      '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><div id="app"></div></body></html>';
    const cssFiles = activePreviewFiles
      .filter((f) => f.path === 'styles.css' || f.path.endsWith('.css'))
      .map((f) => f.content.replace(/<\/style/gi, '<\\/style'))
      .join('\n');
    const jsFiles = activePreviewFiles
      .filter(
        (f) =>
          (f.path === 'app.js' || f.path.endsWith('.js')) &&
          !/\.(test|spec)\.js$/i.test(f.path)
      )
      .map((f) => f.content.replace(/<\/script/gi, '<\\/script'))
      .join('\n');

    const virtualPaths = new Set(
      activePreviewFiles.map((f) => f.path.replace(/^\.\//, '').replace(/^\//, ''))
    );
    const normalizeRef = (raw: string) =>
      raw.trim().replace(/^\.\//, '').replace(/^\//, '').split('?')[0].split('#')[0];

    let doc = htmlFile
      .replace(
        /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*\/?>/gi,
        (match, href) => (virtualPaths.has(normalizeRef(href)) ? '' : match)
      )
      .replace(
        /<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']stylesheet["'][^>]*\/?>/gi,
        (match, href) => (virtualPaths.has(normalizeRef(href)) ? '' : match)
      )
      .replace(
        /<script\b[^>]*src=["']([^"']+)["'][^>]*>\s*<\/script>/gi,
        (match, src) => (virtualPaths.has(normalizeRef(src)) ? '' : match)
      );

    if (cssFiles) {
      if (/<\/head>/i.test(doc)) {
        doc = doc.replace(/<\/head>/i, () => `<style>\n${cssFiles}\n</style>\n</head>`);
      } else {
        doc = `<style>\n${cssFiles}\n</style>\n` + doc;
      }
    }
    if (jsFiles) {
      if (/<\/body>/i.test(doc)) {
        doc = doc.replace(/<\/body>/i, () => `<script>\n${jsFiles}\n</script>\n</body>`);
      } else {
        doc = doc + `\n<script>\n${jsFiles}\n</script>`;
      }
    }
    return doc;
  }, [activePreviewFiles]);

  // =========================================================================
  // ATTACHMENT HANDLERS: Local Files, Instant Camera Photo, and Google Drive
  // =========================================================================
  const handleFilesSelected = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const selectedList = e.target.files;
    if (!selectedList || selectedList.length === 0) return;

    const newItems: ChatAttachment[] = [];

    for (let i = 0; i < selectedList.length; i++) {
      const file = selectedList[i];
      const mimeType = file.type || 'application/octet-stream';

      if (mimeType.startsWith('image/')) {
        const base64 = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => {
            const res = String(reader.result || '');
            const commaIdx = res.indexOf(',');
            resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
          };
          reader.onerror = () => resolve('');
          reader.readAsDataURL(file);
        });
        newItems.push({
          name: file.name,
          mimeType,
          sizeBytes: file.size,
          dataBase64: base64,
        });
      } else {
        const rawText = await file.text().catch(() => '');
        const isTruncated = rawText.length > 24000;
        newItems.push({
          name: file.name,
          mimeType,
          sizeBytes: file.size,
          textContent: isTruncated ? rawText.slice(0, 24000) : rawText,
          isTruncated,
        });
      }
    }

    setAttachments((prev) => [...prev, ...newItems]);
    setAttachMenuOpen(false);
    e.target.value = '';
  };

  const handleOpenInstantCamera = async () => {
    setAttachMenuOpen(false);
    setCameraError(null);
    setCameraModalOpen(true);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      setCameraError(
        'Direct camera stream is unavailable in this browser context. Use the "Choose Camera / Photo" button below.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      mediaStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
    } catch {
      setCameraError(
        'Camera permission was denied or no camera device was found. You can still attach a photo using the button below.'
      );
    }
  };

  const handleSnapInstantPhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/png');
    const commaIdx = dataUrl.indexOf(',');
    const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;

    const fileName = `Photo_${new Date()
      .toISOString()
      .replace(/[:.]/g, '-')
      .slice(0, 19)}.png`;

    setAttachments((prev) => [
      ...prev,
      {
        name: fileName,
        mimeType: 'image/png',
        dataBase64: base64,
      },
    ]);

    stopCameraStream();
    setCameraModalOpen(false);
  };

  const handleConfirmDriveAttachment = (e: React.FormEvent) => {
    e.preventDefault();
    const url = driveUrlInput.trim();
    if (!url) return;

    const cleanName =
      driveTitleInput.trim() ||
      `Drive_Attachment_${attachments.length + 1}.txt`;
    const notesBlock = driveNotesInput.trim()
      ? `\nNotes / Extracted Content:\n${driveNotesInput.trim()}`
      : '';

    setAttachments((prev) => [
      ...prev,
      {
        name: cleanName,
        mimeType: 'text/plain',
        textContent: `Google Drive Reference URL: ${url}${notesBlock}`,
      },
    ]);

    setDriveUrlInput('');
    setDriveTitleInput('');
    setDriveNotesInput('');
    setDriveModalOpen(false);
  };

  const handleRemoveAttachment = (indexToRemove: number) => {
    setAttachments((prev) => prev.filter((_, idx) => idx !== indexToRemove));
  };

  // =========================================================================
  // MICROPHONE VOICE DICTATION HANDLER
  // =========================================================================
  const handleToggleVoiceDictation = () => {
    setSpeechError(null);
    if (isListening && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      setIsListening(false);
      return;
    }

    const SpeechRecognitionApi =
      typeof window !== 'undefined'
        ? (window as any).SpeechRecognition ||
          (window as any).webkitSpeechRecognition
        : null;

    if (!SpeechRecognitionApi) {
      setSpeechError('Voice dictation is not supported in this browser.');
      return;
    }

    try {
      const recognition = new SpeechRecognitionApi();
      recognition.lang = 'en-US';
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        setIsListening(true);
      };

      recognition.onresult = (event: any) => {
        const transcript = event?.results?.[0]?.[0]?.transcript || '';
        if (transcript) {
          setChatInput((prev) =>
            prev.trim() ? `${prev.trim()} ${transcript}` : transcript
          );
        }
      };

      recognition.onerror = () => {
        setIsListening(false);
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setIsListening(false);
    }
  };

  // =========================================================================
  // SEND PROMPT & AUTONOMOUS REACT AGENT LOOP (WITH MODE-ADAPTIVE BEHAVIOR)
  // =========================================================================
  const sendStructuredCodePrompt = async (
    rawUserPrompt: string,
    modeOverride?: string,
    attachedItems?: ChatAttachment[]
  ) => {
    if (
      (!rawUserPrompt.trim() &&
        (!attachedItems || attachedItems.length === 0)) ||
      isGenerating ||
      isAgentLoopRunning
    ) {
      return;
    }
    const activeMode = modeOverride || selectedMode;
    const fileListSummary =
      files.length > 0 ? files.map((f) => f.path).join(', ') : 'none yet';
    const sysInstructionBlock = customSystemInstruction.trim()
      ? `System Instruction: ${customSystemInstruction.trim()}\n`
      : '';

    const attachmentContextText =
      attachedItems && attachedItems.length > 0
        ? `\nAttached Context Files (${attachedItems
            .map((a) => a.name)
            .join(', ')}):\n` +
          attachedItems
            .filter((a) => a.textContent)
            .map((a) => `--- ${a.name} ---\n${a.textContent}`)
            .join('\n\n')
        : '';

    const promptBody =
      rawUserPrompt.trim() ||
      `Inspect the attached ${attachedItems?.length || 1} file(s) and implement the corresponding UI or code updates.`;

    if (activeMode === 'Plan') {
      pendingPlanTransitionRef.current = true;
      setLastPlannedPrompt(promptBody);
    } else {
      pendingPlanTransitionRef.current = false;
    }

    // The autonomous agent loop runs on EVERY prompt in ALL four modes whenever a model profile is connected and unlocked.
    // The single-shot path remains only as the fallback when no model is connected or the vault is locked.
    const secretBundle = activeProfile
      ? unlockedSecretsMap[activeProfile.id]
      : undefined;

    if (
      activeProfile &&
      secretBundle?.rawApiKey &&
      onAppendCompletedTurn
    ) {
      setCheckpointFiles(files.map((f) => ({ ...f })));
      setStagedAgentFiles(null);
      setPreviewStagedChanges(false);
      setAgentTraces([]);
      setIsAgentLoopRunning(true);
      const abortController = new AbortController();
      agentAbortRef.current = abortController;

      const userMsg: ChatMessage = {
        id: `msg_u_${Date.now()}`,
        role: 'user',
        content: promptBody,
        modelCustomName: activeProfile.customName,
        provider: activeProfile.provider,
        attachments:
          attachedItems && attachedItems.length > 0 ? attachedItems : undefined,
        timestamp: Date.now(),
      };

      let latestWorkingFiles = files.map((f) => ({ ...f }));

      try {
        const result = await runAutonomousCodingAgentLoop({
          userPrompt: `${promptBody}${attachmentContextText}`,
          initialFiles: files,
          activeProfile,
          secretBundle,
          conversationHistory: currentThread.messages,
          selectedStack,
          selectedMode: activeMode,
          customSystemInstruction: customSystemInstruction.trim(),
          maxSteps: maxAgentSteps,
          depth: 0,
          signal: abortController.signal,
          onStepUpdate: (traces, nextStagedFiles) => {
            setAgentTraces(traces);
            latestWorkingFiles = nextStagedFiles;
            // Stage the agent's changes instead of applying them live to `files`
            setStagedAgentFiles(nextStagedFiles);
          },
        });

        latestWorkingFiles = result.finalFiles;

        // If Plan mode finished, sync structured plan state and switch to the Architecture section
        if (activeMode === 'Plan') {
          let stagedArch = latestWorkingFiles.find(
            (f) => f.path.toLowerCase() === 'architecture.md'
          );
          if (!stagedArch && result.finalSummaryMarkdown.includes('## ')) {
            const fallbackArchContent = result.finalSummaryMarkdown;
            latestWorkingFiles = [
              ...latestWorkingFiles,
              { path: 'ARCHITECTURE.md', content: fallbackArchContent },
            ];
            stagedArch = {
              path: 'ARCHITECTURE.md',
              content: fallbackArchContent,
            };
          }
          if (stagedArch) {
            const parsed = parseStructuredPlanFromArchitectureMd(
              stagedArch.content
            );
            setProductBriefDraft(parsed.productBrief);
            setTechSpecDraft(parsed.techSpec);
            setExecutionStepsDraft(parsed.executionSteps);
          }
          pendingPlanTransitionRef.current = false;
          setArchViewMode('structured');
          setActiveSection('architecture');
        }

        const pendingDiffs = computeProjectFileDiffs(files, latestWorkingFiles);
        let turnActionNote = '';

        if (pendingDiffs.length > 0) {
          if (agentAutonomyMode === 'full_auto') {
            // Full Auto Mode: Auto-commit verified changes directly to live files, save lastCommittedDiffs + checkpointFiles
            setCheckpointFiles(files.map((f) => ({ ...f })));
            setLastCommittedDiffs(pendingDiffs);
            syncMergedFilesState(latestWorkingFiles);
            setStagedAgentFiles(null);
            setPreviewStagedChanges(false);
            turnActionNote = `\n\n---\n**Full Auto Applied & Verified:** ${pendingDiffs.length} file(s) updated (${pendingDiffs
              .map(
                (d) =>
                  `\`${d.path}\` (+${d.linesAdded}/-${d.linesRemoved})`
              )
              .join(', ')}). Inspect inline green/red diffs in the **Codebase** tab or use **1-Click Revert** anytime.`;
          } else {
            // Supervised Mode: Hold in stagedAgentFiles for explicit user approval
            setStagedAgentFiles(latestWorkingFiles);
            setLastCommittedDiffs(pendingDiffs);
            const initialExpanded: Record<string, boolean> = {};
            pendingDiffs.forEach((d, idx) => {
              initialExpanded[d.path] = idx < 3;
            });
            setExpandedStagedDiffs(initialExpanded);
            turnActionNote = `\n\n---\n**Staged Changes Ready for Review (Supervised Mode):** ${pendingDiffs.length} file(s) staged (${pendingDiffs
              .map((d) => `\`${d.path}\``)
              .join(', ')}). Use **Approve all**, **Reject all**, **Preview staged changes**, or per-file approval below before changes merge into the project.`;
          }
        } else {
          setStagedAgentFiles(null);
        }

        const assistantMsg: ChatMessage = {
          id: `msg_a_${Date.now()}`,
          role: 'assistant',
          content: `${result.finalSummaryMarkdown}${turnActionNote}`,
          modelCustomName: `${activeProfile.customName} · Autonomous Agent (${activeMode} · ${
            agentAutonomyMode === 'full_auto' ? 'Full Auto' : 'Supervised'
          })`,
          provider: activeProfile.provider,
          timestamp: Date.now(),
        };

        processedMsgCountRef.current = currentThread.messages.length + 2;
        onAppendCompletedTurn(userMsg, assistantMsg);
      } catch (err: any) {
        const isAbort =
          err?.name === 'AbortError' || abortController.signal.aborted;
        const pendingDiffs = computeProjectFileDiffs(files, latestWorkingFiles);
        if (pendingDiffs.length > 0) {
          setStagedAgentFiles(latestWorkingFiles);
        }
        const assistantMsg: ChatMessage = {
          id: `msg_err_${Date.now()}`,
          role: 'assistant',
          content: isAbort
            ? `Autonomous agent turn stopped by user.${
                pendingDiffs.length > 0
                  ? ` Partial changes to ${pendingDiffs.length} file(s) remain staged below for your review.`
                  : ''
              }`
            : `Autonomous Agent Error: ${
                err?.message || 'Unexpected agent loop error'
              }`,
          modelCustomName: activeProfile.customName,
          provider: activeProfile.provider,
          isError: !isAbort,
          timestamp: Date.now(),
        };
        processedMsgCountRef.current = currentThread.messages.length + 2;
        onAppendCompletedTurn(userMsg, assistantMsg);
      } finally {
        setIsAgentLoopRunning(false);
        agentAbortRef.current = null;
      }
      return;
    }

    // If the user is in Default, Build, Max, or Agent mode and has no files yet, synthesize an instant working starter app
    // so Preview and Code tabs work immediately even before or without an external API key response.
    if (
      (activeMode === 'Default' ||
        activeMode === 'Build' ||
        activeMode === 'Max' ||
        activeMode === 'Agent') &&
      files.length === 0
    ) {
      const starterFiles = buildInstantStarterFilesForPrompt(
        promptBody,
        selectedStack
      );
      syncMergedFilesState(starterFiles, `Starter App: ${promptBody.slice(0, 38)}`);
    }

    // Fallback when no model profile is connected or vault is locked (triggers standard prompt/unlock flow)
    const modeGuidance =
      activeMode === 'Ask'
        ? 'ASK MODE: Answer engineering questions, explain architecture, or provide targeted code snippets. Include `// filepath: filename.ext` on line 1 inside fenced code blocks when proposing file updates.'
        : activeMode === 'Bug Fix'
        ? 'BUG FIX MODE: Diagnose the root cause of the reported bug, layout misalignment, or runtime error, explain the cause concisely, and output the fixed files with `// filepath: filename.ext` on line 1 of each fenced code block.'
        : activeMode === 'Default' ||
          activeMode === 'Build' ||
          activeMode === 'Max' ||
          activeMode === 'Build Full App'
        ? 'DEFAULT / BUILD MODE: Generate the complete multi-file application (`index.html`, `styles.css`, `src/App.tsx`, or Next.js components) with `// filepath: filename.ext` on line 1 of each fenced code block, plus an updated `// filepath: ARCHITECTURE.md` block with Product Brief, Technical Architecture, Execution Flow, and `- [ ]` Task Checklist.'
        : activeMode === 'Plan'
        ? `PLAN MODE (Architecture Blueprint First): Do NOT write application code files yet. First design a clear, comprehensive plan for how the user's prompt is supposed to work. Give a short summary in chat, and output a complete fenced markdown block starting with \`// filepath: ARCHITECTURE.md\` on line 1. Inside \`ARCHITECTURE.md\`, include these exact 4 sections:
## 1. Product Brief
Explain the user goal, target workflow, and how the requested prompt/feature works.
## 2. Technical Architecture & File Specification
List each file to create or update (in backticks, e.g. \`index.html\`, \`styles.css\`, \`app.js\`) and its responsibility.
## 3. Execution Flow
Provide a numbered step-by-step sequence (1., 2., 3., 4.) explaining how the feature works at runtime from user interaction to output.
## 4. Implementation Task Checklist
Provide actionable markdown checklist items (\`- [ ] Task description\`) covering Core UI, State & Logic, and QA & Polish.`
        : 'AGENT MODE: Autonomously inspect, build, and verify the multi-file codebase (`index.html`, `styles.css`, `app.js`, `ARCHITECTURE.md`) with `// filepath: filename.ext` on line 1 inside each fenced code block.';

    const structuredDirective = `[Stack: ${selectedStack} | Mode: ${activeMode} | Current Project Files: ${fileListSummary}]\n${sysInstructionBlock}${modeGuidance}${attachmentContextText}\n\nUser Request:\n${promptBody}`;

    onSendMessage(
      promptBody,
      attachedItems && attachedItems.length > 0 ? attachedItems : undefined,
      structuredDirective
    );
  };

  const handleBuildInstantStarterApp = (customPrompt?: string) => {
    const promptToUse =
      customPrompt?.trim() ||
      chatInput.trim() ||
      'Interactive Task & Habit Tracker Studio with live metrics and filters';
    const starterFiles = buildInstantStarterFilesForPrompt(
      promptToUse,
      selectedStack
    );
    syncMergedFilesState(
      starterFiles,
      `Built Starter App: ${promptToUse.slice(0, 36)}`
    );
    setActiveSection('preview');
  };

  const handleStopAgentOrGeneration = () => {
    if (isAgentLoopRunning && agentAbortRef.current) {
      agentAbortRef.current.abort();
    }
    onStopGenerating();
  };

  // Compute per-file diffs between committed `files` and `stagedAgentFiles`
  const stagedFileDiffs = useMemo<StagedFileDiffItem[]>(() => {
    if (!stagedAgentFiles) return [];
    return computeProjectFileDiffs(files, stagedAgentFiles);
  }, [files, stagedAgentFiles]);

  // Active turn diffs displayed in the Codebase tab (either pending staged diffs or the latest Full Auto committed diffs)
  const activeTurnDiffs = useMemo<StagedFileDiffItem[]>(
    () => (stagedFileDiffs.length > 0 ? stagedFileDiffs : lastCommittedDiffs),
    [stagedFileDiffs, lastCommittedDiffs]
  );

  const activeFileDiff = useMemo<StagedFileDiffItem | null>(
    () =>
      activeFile
        ? activeTurnDiffs.find(
            (d) => d.path.toLowerCase() === activeFile.path.toLowerCase()
          ) || null
        : null,
    [activeFile, activeTurnDiffs]
  );

  const handleRevertLastAgentTurn = () => {
    if (!checkpointFiles) return;
    syncMergedFilesState(checkpointFiles, 'Reverted to pre-turn checkpoint');
    setCheckpointFiles(null);
    setStagedAgentFiles(null);
    setLastCommittedDiffs([]);
    setPreviewStagedChanges(false);
    setCodebaseEditorMode('code');
  };

  const handleInitializeOrSyncConstitutionAndArchitecture = () => {
    setFiles((prev) => {
      let next = prev.map((f) => ({ ...f }));
      const hasAgentsMd = next.some(
        (f) => f.path.toLowerCase() === 'agents.md'
      );
      if (!hasAgentsMd) {
        const defaultAgentsMd = `# AGENTS.md: Constitutional Project Memory\n\n## Stack & Environment\n- Target Stack: ${selectedStack}\n- Verification: Always validate HTML/DOM tag balance, JS syntax, and CSS braces in the Shadow Sandbox before completing a task.\n- Diff Protocol: Use surgical \`edit_file\` or \`apply_patch\` mutations for existing files over 150 lines.\n\n## Architectural Invariants\n- Preserve clean modular separation across HTML structure, CSS styling, and interactive application state.\n- Maintain \`ARCHITECTURE.md\` task checklist synchronization via \`todo_write\`.\n`;
        next = [...next, { path: 'AGENTS.md', content: defaultAgentsMd }];
      }

      const ccs = buildCompressedCognitiveState({
        files: next,
        activeRuleFiles: ['AGENTS.md'],
      });
      const fileLines =
        ccs.symbolIndex.length > 0
          ? ccs.symbolIndex
              .map(
                (s) =>
                  `- \`${s.path}\` (${s.lineCount} lines${
                    s.functions.length > 0
                      ? ` · fn: ${s.functions.slice(0, 6).join(', ')}`
                      : ''
                  })`
              )
              .join('\n')
          : '- `index.html`, `styles.css`, `app.js` (ready to scaffold)';

      const existingArch = next.find(
        (f) => f.path.toLowerCase() === 'architecture.md'
      );
      if (!existingArch) {
        const autoArch = `# Planning Architecture\n\n## 1. Product Brief\nAutonomous ${selectedStack} workspace managed by Pebble ReAct Coding Agent with Constitutional Memory (\`AGENTS.md\`) and Shadow Sandbox verification.\n\n## 2. Technical Architecture & File Specification\n${fileLines}\n\n## 3. Execution Flow\n1. Inspect workspace symbol index and constitutional rules.\n2. Apply surgical file patches via ACI tools (\`edit_file\` / \`apply_patch\`).\n3. Run Shadow Sandbox verification and auto-repair any syntax or runtime diagnostics.\n\n## 4. Implementation Task Checklist\n- [x] Initialize Constitutional Memory (\`AGENTS.md\`) and Architecture Blueprint (\`ARCHITECTURE.md\`)\n- [ ] Implement core interactive application features\n- [ ] Verify zero syntax or runtime errors in Shadow Sandbox\n`;
        next = [...next, { path: 'ARCHITECTURE.md', content: autoArch }];
        const parsed = parseStructuredPlanFromArchitectureMd(autoArch);
        setProductBriefDraft(parsed.productBrief);
        setTechSpecDraft(parsed.techSpec);
        setExecutionStepsDraft(parsed.executionSteps);
      } else {
        const updatedArch = existingArch.content.includes(
          '## 2. Technical Architecture & File Specification'
        )
          ? existingArch.content.replace(
              /## 2\. Technical Architecture & File Specification[\s\S]*?(?=\n## 3\.|\n## 4\.|$)/i,
              () =>
                `## 2. Technical Architecture & File Specification\n${fileLines}\n`
            )
          : `${existingArch.content.trimEnd()}\n\n## 2. Technical Architecture & File Specification\n${fileLines}\n`;
        next = next.map((f) =>
          f.path.toLowerCase() === 'architecture.md'
            ? { ...f, path: 'ARCHITECTURE.md', content: updatedArch }
            : f
        );
        const parsed = parseStructuredPlanFromArchitectureMd(updatedArch);
        setTechSpecDraft(parsed.techSpec);
      }
      return next;
    });
  };

  const syncMergedFilesState = (
    mergedFiles: ProjectFileItem[],
    versionLabel?: string
  ) => {
    setFiles(mergedFiles);
    setPreviewKey((k) => k + 1);
    recordVersionSnapshot(
      versionLabel || `Updated ${mergedFiles.length} project files`,
      mergedFiles
    );
    const archFile = mergedFiles.find(
      (f) => f.path.toLowerCase() === 'architecture.md'
    );
    if (archFile) {
      const parsed = parseStructuredPlanFromArchitectureMd(archFile.content);
      setProductBriefDraft(parsed.productBrief);
      setTechSpecDraft(parsed.techSpec);
      setExecutionStepsDraft(parsed.executionSteps);
    }
    const firstCode =
      mergedFiles.find((f) => f.path.toLowerCase() !== 'architecture.md') ||
      mergedFiles[0];
    if (firstCode && !activeFilePath) {
      selectAndOpenFile(firstCode.path);
    }
  };

  const handleApproveAllStagedChanges = () => {
    if (!stagedAgentFiles) return;
    const committedDiffs = computeProjectFileDiffs(files, stagedAgentFiles);
    setCheckpointFiles(files.map((f) => ({ ...f })));
    setLastCommittedDiffs(committedDiffs);
    syncMergedFilesState(
      stagedAgentFiles,
      `Approved ${committedDiffs.length} staged file(s)`
    );
    setStagedAgentFiles(null);
    setPreviewStagedChanges(false);
  };

  const handleRejectAllStagedChanges = () => {
    setStagedAgentFiles(null);
    setPreviewStagedChanges(false);
  };

  const handleApproveSingleStagedFile = (diffItem: StagedFileDiffItem) => {
    if (!stagedAgentFiles) return;
    if (!checkpointFiles) {
      setCheckpointFiles(files.map((f) => ({ ...f })));
    }
    let nextCommitted: ProjectFileItem[];
    if (diffItem.status === 'deleted') {
      nextCommitted = files.filter((f) => f.path !== diffItem.path);
    } else if (diffItem.status === 'added') {
      nextCommitted = [
        ...files,
        { path: diffItem.path, content: diffItem.newContent },
      ];
    } else {
      nextCommitted = files.map((f) =>
        f.path === diffItem.path ? { ...f, content: diffItem.newContent } : f
      );
    }
    syncMergedFilesState(nextCommitted, `Approved ${diffItem.path}`);
    const remainingDiffs = computeProjectFileDiffs(
      nextCommitted,
      stagedAgentFiles
    );
    if (remainingDiffs.length === 0) {
      setStagedAgentFiles(null);
      setPreviewStagedChanges(false);
    }
  };

  const handleRejectSingleStagedFile = (diffItem: StagedFileDiffItem) => {
    if (!stagedAgentFiles) return;
    let nextStaged: ProjectFileItem[];
    if (diffItem.status === 'added') {
      nextStaged = stagedAgentFiles.filter((f) => f.path !== diffItem.path);
    } else if (diffItem.status === 'deleted') {
      nextStaged = [
        ...stagedAgentFiles,
        { path: diffItem.path, content: diffItem.oldContent },
      ];
    } else {
      nextStaged = stagedAgentFiles.map((f) =>
        f.path === diffItem.path ? { ...f, content: diffItem.oldContent } : f
      );
    }
    const remainingDiffs = computeProjectFileDiffs(files, nextStaged);
    if (remainingDiffs.length === 0) {
      setStagedAgentFiles(null);
      setPreviewStagedChanges(false);
    } else {
      setStagedAgentFiles(nextStaged);
    }
  };

  const handleSend = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (
      (!chatInput.trim() && attachments.length === 0) ||
      isGenerating ||
      isAgentLoopRunning
    )
      return;
    sendStructuredCodePrompt(chatInput, undefined, attachments);
    setChatInput('');
    setAttachments([]);
    if (composerTextareaRef.current) {
      composerTextareaRef.current.style.height = 'auto';
    }
  };

  const handleGenerateArchitectureWithAi = () => {
    if (isGenerating) return;
    const fileListSummary =
      files.length > 0 ? files.map((f) => f.path).join(', ') : 'new project';
    const archPrompt = `Create an updated Planning Architecture blueprint for our ${selectedStack} project (files: ${fileListSummary}). Include Product Brief, Technical Architecture & File Specification, numbered Execution Flow steps, and an actionable markdown task checklist (\`- [ ]\`). Output the complete file inside a fenced code block starting with \`// filepath: ARCHITECTURE.md\`.`;
    sendStructuredCodePrompt(archPrompt, 'Plan');
  };

  const handleApproveAndBuildPlan = () => {
    if (isGenerating) return;
    const uncheckedTasks = architectureTasks
      .filter((t) => !t.completed)
      .map((t) => `- ${t.title}`)
      .join('\n');
    const stepsText = executionStepsDraft
      .map((s, idx) => `${idx + 1}. ${s}`)
      .join('\n');

    const buildPrompt = `Execute and build the approved Planning Architecture blueprint${
      lastPlannedPrompt ? ` for: "${lastPlannedPrompt}"` : ''
    }.\n\nProduct Brief:\n${productBriefDraft}\n\nTechnical Specification:\n${techSpecDraft}\n\nExecution Flow:\n${stepsText}\n\nTasks to Implement:\n${
      uncheckedTasks || '- Implement all planned features and UI components'
    }\n\nGenerate the complete, working multi-file code (\`// filepath: ...\`) so it runs immediately in the Live Preview.`;

    setSelectedMode('Build');
    setActiveSection('chat');
    sendStructuredCodePrompt(buildPrompt, 'Build');
  };

  const handleAddExecutionStep = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newStepInput.trim();
    if (!clean) return;
    const nextSteps = [...executionStepsDraft, clean];
    setExecutionStepsDraft(nextSteps);
    setNewStepInput('');
  };

  const handleUpdateActiveFileContent = (nextContent: string) => {
    if (!activeFile) return;
    setFiles((prev) =>
      prev.map((f) =>
        f.path === activeFile.path ? { ...f, content: nextContent } : f
      )
    );
  };

  const handleAddNewFile = () => {
    const clean = sanitizeZipFilePath(newFileName.trim());
    if (!clean) return;
    if (!files.some((f) => f.path === clean)) {
      setFiles((prev) => [
        ...prev,
        { path: clean, content: `// filepath: ${clean}\n` },
      ]);
    }
    selectAndOpenFile(clean);
    setNewFileName('');
    setIsAddingFile(false);
  };

  const handleConfirmRename = (oldPath: string) => {
    const clean = sanitizeZipFilePath(renameInput.trim());
    if (!clean || clean === oldPath) {
      setRenamingPath(null);
      return;
    }
    setFiles((prev) =>
      prev.map((f) => (f.path === oldPath ? { ...f, path: clean } : f))
    );
    setOpenTabs((prev) => prev.map((t) => (t === oldPath ? clean : t)));
    if (activeFilePath === oldPath) {
      setActiveFilePath(clean);
    }
    setRenamingPath(null);
  };

  const handleDuplicateFile = (sourcePath: string) => {
    const src = files.find((f) => f.path === sourcePath);
    if (!src) return;
    const dotIdx = sourcePath.lastIndexOf('.');
    const dupPath =
      dotIdx > 0
        ? `${sourcePath.slice(0, dotIdx)}.copy${sourcePath.slice(dotIdx)}`
        : `${sourcePath}.copy`;
    const safeDup = sanitizeZipFilePath(dupPath);
    if (!files.some((f) => f.path === safeDup)) {
      setFiles((prev) => [...prev, { path: safeDup, content: src.content }]);
    }
    selectAndOpenFile(safeDup);
    setFileActionMenuPath(null);
  };

  const handleDownloadSingleFile = (targetPath: string) => {
    const target = files.find((f) => f.path === targetPath);
    if (!target) return;
    const blob = new Blob([target.content], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = target.path.split('/').pop() || 'file.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    setFileActionMenuPath(null);
  };

  const handleDeleteFile = (pathToDelete: string) => {
    const remaining = files.filter((f) => f.path !== pathToDelete);
    setFiles(remaining);
    setOpenTabs((prev) => {
      const next = prev.filter((t) => t !== pathToDelete);
      if (next.length > 0) return next;
      return remaining.length > 0 ? [remaining[0].path] : [];
    });
    if (activeFilePath === pathToDelete) {
      setActiveFilePath(remaining.length > 0 ? remaining[0].path : '');
    }
    setFileActionMenuPath(null);
  };

  const handleCloseTab = (tabPath: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const nextTabs = openTabs.filter((t) => t !== tabPath);
    setOpenTabs(nextTabs);
    if (activeFilePath === tabPath) {
      setActiveFilePath(
        nextTabs.length > 0 ? nextTabs[nextTabs.length - 1] : ''
      );
    }
  };

  const handleCycleNextTab = () => {
    if (openTabs.length <= 1) return;
    const idx = openTabs.indexOf(activeFilePath);
    const nextIdx = (idx + 1) % openTabs.length;
    setActiveFilePath(openTabs[nextIdx]);
  };

  const handleCopyActiveFileCode = async () => {
    if (!activeFile) return;
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopiedCodeNotice(true);
      setTimeout(() => setCopiedCodeNotice(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleDownloadWholeCodebaseZip = async () => {
    if (files.length === 0) return;
    setIsExportingZip(true);
    try {
      const { blob } = await createSanitizedProjectZip(files);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `pebble-codebase-${Date.now()}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } finally {
      setIsExportingZip(false);
    }
  };

  // Recursive renderer for hierarchical folder/file nodes in the Codebase Explorer
  const renderFileTreeNodes = (
    nodes: FileTreeNode[],
    depth = 0
  ): React.ReactNode => {
    return nodes.map((node) => {
      if (node.type === 'folder') {
        const isExpanded =
          Boolean(fileSearchQuery.trim()) ||
          Boolean(expandedFolders[node.path]);
        return (
          <div key={`folder-${node.path}`} className="select-none">
            <button
              type="button"
              onClick={() =>
                setExpandedFolders((prev) => ({
                  ...prev,
                  [node.path]: !prev[node.path],
                }))
              }
              style={{ paddingLeft: `${depth * 14 + 10}px` }}
              className="w-full py-1.5 pr-2.5 flex items-center gap-2.5 text-left text-[14px] text-[#D4D4D8] hover:bg-[#232329] rounded-lg transition-colors cursor-pointer"
            >
              {isExpanded ? (
                <FolderOpen className="w-4 h-4 text-[#C4C4CC] shrink-0" />
              ) : (
                <Folder className="w-4 h-4 text-[#C4C4CC] shrink-0" />
              )}
              <span className="truncate">{node.name}</span>
            </button>
            {isExpanded && node.children && node.children.length > 0 && (
              <div>{renderFileTreeNodes(node.children, depth + 1)}</div>
            )}
          </div>
        );
      }

      const isSelected = activeFile?.path === node.path;
      const isRenaming = renamingPath === node.path;
      const isMenuOpen = fileActionMenuPath === node.path;

      return (
        <div
          key={`file-${node.path}`}
          style={{ paddingLeft: `${depth * 14 + 10}px` }}
          className={`relative group my-0.5 py-1.5 pr-1.5 flex items-center justify-between gap-1 text-[14px] transition-colors ${
            isSelected
              ? 'bg-[#2A2A32] text-[#FFFFFF] rounded-[10px] font-medium'
              : 'text-[#D4D4D8] hover:bg-[#202026] rounded-[10px]'
          }`}
        >
          {isRenaming ? (
            <div className="flex items-center gap-1 w-full pr-1">
              <input
                type="text"
                value={renameInput}
                onChange={(e) => setRenameInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleConfirmRename(node.path);
                  } else if (e.key === 'Escape') {
                    setRenamingPath(null);
                  }
                }}
                className="flex-1 min-w-0 px-2 py-0.5 rounded bg-[#141416] border border-[#569CD6] text-[#FFFFFF] font-mono text-[12px] focus:outline-none"
                autoFocus
              />
              <button
                type="button"
                onClick={() => handleConfirmRename(node.path)}
                className="p-1 text-[#4EC9B0] hover:text-[#FFFFFF] cursor-pointer"
                title="Save filename"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setRenamingPath(null)}
                className="p-1 text-[#A1A1AA] hover:text-[#FFFFFF] cursor-pointer"
                title="Cancel"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => selectAndOpenFile(node.path)}
                className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
                title={node.path}
              >
                {renderIdeFileTypeIcon(node.path)}
                <span className="truncate">{node.name}</span>
                {(() => {
                  const fileDiff = activeTurnDiffs.find(
                    (d) => d.path.toLowerCase() === node.path.toLowerCase()
                  );
                  if (!fileDiff) return null;
                  return (
                    <span className="ml-auto mr-1 px-1.5 py-0.5 rounded bg-[#1F2937] font-mono text-[10px] inline-flex items-center gap-1 shrink-0">
                      <span className="text-[#4ADE80]">
                        +{fileDiff.linesAdded}
                      </span>
                      <span className="text-[#F87171]">
                        -{fileDiff.linesRemoved}
                      </span>
                    </span>
                  );
                })()}
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setFileActionMenuPath((prev) =>
                    prev === node.path ? null : node.path
                  );
                }}
                aria-label={`Actions for ${node.name}`}
                className={`w-6 h-6 rounded-[6px] flex items-center justify-center shrink-0 transition-opacity cursor-pointer ${
                  isSelected || isMenuOpen
                    ? 'opacity-100 text-[#E4E4E7] hover:bg-[#3A3A44]'
                    : 'opacity-0 group-hover:opacity-100 text-[#A1A1AA] hover:bg-[#2F2F37]'
                }`}
              >
                <MoreVertical className="w-3.5 h-3.5" />
              </button>

              {isMenuOpen && (
                <div className="absolute right-2 top-full mt-1 w-40 rounded-[14px] bg-[#232329] border border-[#383842] shadow-2xl py-1 z-30 text-[12px] text-[#E4E4E7]">
                  <button
                    type="button"
                    onClick={() => {
                      setRenamingPath(node.path);
                      setRenameInput(node.path);
                      setFileActionMenuPath(null);
                    }}
                    className="w-full px-3 py-1.5 hover:bg-[#2F2F38] flex items-center gap-2 text-left cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5 text-[#A1A1AA]" />
                    <span>Rename</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDuplicateFile(node.path)}
                    className="w-full px-3 py-1.5 hover:bg-[#2F2F38] flex items-center gap-2 text-left cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5 text-[#A1A1AA]" />
                    <span>Duplicate</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadSingleFile(node.path)}
                    className="w-full px-3 py-1.5 hover:bg-[#2F2F38] flex items-center gap-2 text-left cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-[#A1A1AA]" />
                    <span>Download</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteFile(node.path)}
                    className="w-full px-3 py-1.5 hover:bg-[#3A2020] text-[#F87171] flex items-center gap-2 text-left cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      );
    });
  };

  const completedTasksCount = architectureTasks.filter(
    (t) => t.completed
  ).length;

  const activeFileLines = useMemo(
    () => (activeFile?.content || '').split('\n'),
    [activeFile?.content]
  );

  const isDarkCodebaseActive = activeSection === 'codebase';

  return (
    <div
      className={`relative flex-1 flex flex-col h-full overflow-hidden ${
        isDarkCodebaseActive ? 'bg-[#141416]' : 'bg-[#FFF8F3]'
      }`}
    >
      {/* Hidden File, Camera Fallback & ZIP Project Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,text/*,.pdf,.json,.csv,.md,.html,.css,.js,.ts,.tsx,.py"
        onChange={handleFilesSelected}
        className="hidden"
      />
      <input
        ref={cameraFallbackInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFilesSelected}
        className="hidden"
      />
      <input
        ref={zipProjectInputRef}
        type="file"
        accept=".zip,application/zip"
        onChange={handleImportZipRepository}
        className="hidden"
      />

      {/* 1. FULL-SCREEN ACTIVE SECTION VIEWPORT (Chat / Preview / Code / Artifacts) */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* SECTION 1: CHAT (Matches Google AI Studio Build Chat View in Warm Apricot Theme) */}
        {activeSection === 'chat' && (
          <div className="pebble-view-enter flex-1 flex flex-col min-h-0 bg-[#FFF8F3] p-2 sm:p-3">
            <div className="flex-1 flex flex-col min-h-0 max-w-4xl w-full mx-auto rounded-[28px] border border-[#EBD6C8] bg-[#FFF8F3] shadow-2xs overflow-hidden">
              {isGenerating && (
                <M3WavyProgress
                  label="Coding agent generating updates"
                  className="rounded-none h-2"
                />
              )}
              {/* Top App Title & '+' Thread Menu Bar (Matches 00:00, 00:13, 01:08 of Recording) */}
              <div className="px-4 sm:px-5 py-3 border-b border-[#EBD6C8] bg-[#FFF8F3] flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles className="w-4 h-4 text-[#DF6842] shrink-0" />
                  <span className="font-heading font-semibold text-[15px] text-[#30251F] truncate">
                    {files.length > 0
                      ? currentThread.title &&
                        currentThread.title !== 'New Chat' &&
                        currentThread.title !== 'Code & Chat'
                        ? currentThread.title
                        : 'Studio App'
                      : 'Untitled'}
                  </span>
                </div>

                {/* Top-Right '+' Button & Thread Switcher Popover (Matches 01:08-01:09) */}
                <div className="relative" ref={chatThreadMenuRef}>
                  <M3RippleButton
                    type="button"
                    tone="warm"
                    morph="pill"
                    onClick={() => setChatThreadMenuOpen((v) => !v)}
                    ariaLabel="Start new chat or switch thread"
                    ariaExpanded={chatThreadMenuOpen}
                    title="Start new chat or switch thread"
                    className="w-9 h-9 rounded-[12px] hover:bg-[#FFF0E5] text-[#30251F] flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <Plus className="w-5 h-5" />
                  </M3RippleButton>

                  <AnimatePresence>
                    {chatThreadMenuOpen && (
                      <motion.div
                        key="chat-thread-menu"
                        initial={{ opacity: 0, scale: 0.94, y: -6 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95, y: -4 }}
                        transition={M3_SPRINGS.expressiveFastSpatial}
                        className="origin-top-right absolute right-0 top-full mt-1.5 w-64 rounded-[20px] bg-[#241B17] text-[#FFF4EC] border border-[#46372F] shadow-2xl p-1.5 z-30 space-y-1"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setChatThreadMenuOpen(false);
                            onStartNewChat?.();
                          }}
                          className="w-full px-3 py-2.5 rounded-[14px] hover:bg-[#362923] flex items-center gap-2.5 text-left text-[13px] font-medium text-[#FFF4EC] transition-colors cursor-pointer"
                        >
                          <Plus className="w-4 h-4 text-[#F47F55]" />
                          <span>Start new chat</span>
                        </button>

                        <div className="border-t border-[#3E3029] my-1" />

                        <div className="max-h-52 overflow-y-auto space-y-0.5">
                          {(workspaceThreads.length > 0
                            ? workspaceThreads
                            : [currentThread]
                          ).map((t) => {
                            const isCurrent = t.id === currentThread.id;
                            return (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() => {
                                  setChatThreadMenuOpen(false);
                                  onSelectThread?.(t.id);
                                }}
                                className={`w-full px-3 py-2 rounded-[14px] flex items-center justify-between gap-2 text-left text-[13px] transition-colors cursor-pointer ${
                                  isCurrent
                                    ? 'bg-[#362923] text-[#FFF4EC] font-semibold'
                                    : 'text-[#C8B7AD] hover:bg-[#2F241F] hover:text-[#FFF4EC]'
                                }`}
                              >
                                <span className="truncate">
                                  {t.title || 'Main Thread'}
                                </span>
                                {isCurrent && (
                                  <Check className="w-4 h-4 text-[#F47F55] shrink-0" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              {/* Scrollable Conversation Stream */}
              <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
                {/* Dedicated Info Pill for Local / Custom Endpoints */}
                {Boolean(
                  activeProfile &&
                    (activeProfile.provider === 'custom' ||
                      activeProfile.endpointUrl?.includes('localhost') ||
                      activeProfile.endpointUrl?.includes('127.0.0.1'))
                ) && (
                  <div
                    role="note"
                    className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-[12px] bg-[#FFF0E5] border border-[#F0DED2] text-[#7A6459] text-[13px] font-medium shadow-xs"
                  >
                    <Info className="w-3.5 h-3.5 text-[#DF6842] shrink-0" />
                    <span>
                      Workspace specialization is limited for local/custom
                      endpoints
                    </span>
                  </div>
                )}

                {currentThread.messages.map((m: ChatMessage, msgIdx: number) => {
                  if (m.role === 'assistant' && m.isReportedHidden) {
                    return (
                      <motion.div
                        key={m.id}
                        initial={{ opacity: 0, y: 8, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        transition={M3_SPRINGS.expressiveDefaultSpatial}
                        className="rounded-[18px] px-4 py-2.5 bg-[#FFF0E5]/70 border border-[#F0DED2] text-[13px] text-[#7A6459] italic"
                      >
                        This response was reported and hidden (excluded from
                        conversation history).
                      </motion.div>
                    );
                  }

                  const extractedFromMsg =
                    m.role === 'assistant' && !m.isError
                      ? extractFilepathBlocksFromMarkdown(m.content)
                      : [];
                  const isLastAssistantMsg =
                    m.role === 'assistant' &&
                    msgIdx === currentThread.messages.length - 1;
                  const actionHistoryFiles =
                    extractedFromMsg.length > 0
                      ? extractedFromMsg.map((f) => f.path)
                      : isLastAssistantMsg && files.length > 0
                      ? files.map((f) => f.path)
                      : [];
                  const isActionHistoryCollapsed =
                    collapsedActionHistoryByMsgId[m.id] ?? false;

                  if (m.role === 'user') {
                    return (
                      <motion.div
                        key={m.id}
                        initial={{ opacity: 0, y: 10, scale: 0.97 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        transition={M3_SPRINGS.expressiveDefaultSpatial}
                        className="rounded-[24px] px-4 py-3.5 text-[14px] bg-[#FFF0E5] border border-[#E5CFC0] text-[#30251F] ml-auto max-w-2xl shadow-2xs"
                      >
                        <div className="space-y-2">
                          {m.attachments && m.attachments.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pb-1">
                              {m.attachments.map((att, idx) => (
                                <span
                                  key={idx}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[10px] bg-[#FFFFFF] border border-[#E5CFC0] text-[#30251F] text-[12px] font-medium"
                                >
                                  <Paperclip className="w-3 h-3 text-[#DF6842]" />
                                  <span className="truncate max-w-[180px]">
                                    {att.name}
                                  </span>
                                </span>
                              ))}
                            </div>
                          )}
                          <div className="whitespace-pre-wrap leading-relaxed">
                            {formatCleanUserBubbleText(m.content)}
                          </div>
                        </div>
                      </motion.div>
                    );
                  }

                  return (
                    <motion.div
                      key={m.id}
                      initial={{ opacity: 0, y: 10, scale: 0.985 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={M3_SPRINGS.expressiveDefaultSpatial}
                      className={`space-y-3 text-[14px] ${
                        m.isError
                          ? 'rounded-[22px] p-4 bg-[#FBEAE5] text-[#A84436] border border-[#A84436]/30'
                          : 'text-[#30251F]'
                      }`}
                    >
                      {/* Top Model & Duration Metadata Line (Matches 00:13: "Gemini 3.0 Flash • Ran for 31s") */}
                      {!m.isError && (
                        <div className="flex items-center gap-1.5 text-[12px] text-[#7A6459] font-medium">
                          <span>
                            {m.modelCustomName ||
                              activeProfile?.customName ||
                              'Gemini 3.0 Flash'}
                          </span>
                          <span>•</span>
                          <span>Ran for 31s</span>
                        </div>
                      )}

                      {/* Collapsible "⚡ Action history" Card (Matches 00:13-00:15 of Screen Recording) */}
                      {!m.isError && actionHistoryFiles.length > 0 && (
                        <div className="rounded-[18px] border border-[#E5CFC0] bg-[#FFFFFF] overflow-hidden shadow-2xs">
                          <button
                            type="button"
                            onClick={() =>
                              setCollapsedActionHistoryByMsgId((prev) => ({
                                ...prev,
                                [m.id]: !isActionHistoryCollapsed,
                              }))
                            }
                            className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-[#FFF8F3] transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-2 text-[13px] font-semibold text-[#30251F]">
                              <Zap className="w-4 h-4 text-[#DF6842]" />
                              <span>Action history</span>
                            </div>
                            {isActionHistoryCollapsed ? (
                              <ChevronDown className="w-4 h-4 text-[#7A6459]" />
                            ) : (
                              <ChevronUp className="w-4 h-4 text-[#7A6459]" />
                            )}
                          </button>

                          {!isActionHistoryCollapsed && (
                            <div className="px-4 pb-3.5 pt-1 border-t border-[#F0DED2] space-y-2.5 text-[13px]">
                              <p className="text-[#7A6459]">
                                Here are key actions taken for the app:
                              </p>

                              <div className="flex items-center gap-2 text-[#30251F] font-medium">
                                <Pencil className="w-3.5 h-3.5 text-[#7A6459]" />
                                <span>
                                  Edited {actionHistoryFiles.length} file
                                  {actionHistoryFiles.length === 1 ? '' : 's'}
                                </span>
                              </div>

                              <div className="pl-5 space-y-1.5">
                                {actionHistoryFiles.map((filePath) => (
                                  <button
                                    key={filePath}
                                    type="button"
                                    onClick={() => {
                                      if (
                                        filePath.toLowerCase() ===
                                        'architecture.md'
                                      ) {
                                        setActiveSection('architecture');
                                      } else {
                                        selectAndOpenFile(filePath);
                                        setActiveSection('codebase');
                                      }
                                    }}
                                    className="w-full py-1 px-2 -mx-2 rounded-[10px] hover:bg-[#FFF0E5] flex items-center justify-between gap-2 text-left font-mono text-[12px] text-[#30251F] transition-colors cursor-pointer"
                                  >
                                    <span className="truncate">{filePath}</span>
                                    <Check className="w-4 h-4 text-[#2E6F4E] shrink-0" />
                                  </button>
                                ))}
                              </div>

                              <div className="flex items-center gap-2 text-[#30251F] font-medium pt-0.5">
                                <Hammer className="w-3.5 h-3.5 text-[#7A6459]" />
                                <span>Built</span>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Assistant Message Body */}
                      <div className="px-0.5">
                        <SanitizedMarkdownRenderer content={m.content} />
                      </div>

                      {/* Bottom Checkpoint, Thumbs Up/Down, View Changes & Restore Row (Matches 00:14-00:15) */}
                      {!m.isError && (
                        <div className="pt-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#7A6459]">
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-[10px] text-[#7A6459] font-medium">
                              <Flag className="w-3.5 h-3.5" />
                              <span>Checkpoint</span>
                            </span>

                            <button
                              type="button"
                              onClick={() =>
                                setFeedbackByMsgId((prev) => ({
                                  ...prev,
                                  [m.id]: prev[m.id] === 'up' ? null : 'up',
                                }))
                              }
                              aria-label="Helpful response"
                              title="Good response"
                              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                                feedbackByMsgId[m.id] === 'up'
                                  ? 'bg-[#E6F4EC] text-[#2E6F4E]'
                                  : 'hover:bg-[#FFF0E5] text-[#7A6459] hover:text-[#30251F]'
                              }`}
                            >
                              <ThumbsUp className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setFeedbackByMsgId((prev) => ({
                                  ...prev,
                                  [m.id]:
                                    prev[m.id] === 'down' ? null : 'down',
                                }))
                              }
                              aria-label="Not helpful response"
                              title="Needs improvement"
                              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                                feedbackByMsgId[m.id] === 'down'
                                  ? 'bg-[#FBEAE5] text-[#A84436]'
                                  : 'hover:bg-[#FFF0E5] text-[#7A6459] hover:text-[#30251F]'
                              }`}
                            >
                              <ThumbsDown className="w-3.5 h-3.5" />
                            </button>

                            {actionHistoryFiles.length > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  selectAndOpenFile(actionHistoryFiles[0]);
                                  setActiveSection('codebase');
                                }}
                                className="px-2.5 py-1 rounded-[10px] hover:bg-[#FFF0E5] text-[#30251F] font-medium transition-colors cursor-pointer"
                              >
                                View changes
                              </button>
                            )}

                            <ReportFlagButton
                              workspaceId="code-chat"
                              provider={
                                m.provider ||
                                activeProfile?.provider ||
                                'unknown'
                              }
                              modelId={
                                activeProfile?.modelId ||
                                m.modelCustomName ||
                                'unknown'
                              }
                              excerptText={m.content}
                              onHideReply={() =>
                                onHideAssistantMessage?.(m.id)
                              }
                            />
                          </div>

                          {(actionHistoryFiles.length > 0 ||
                            Boolean(checkpointFiles)) && (
                            <button
                              type="button"
                              onClick={() => {
                                if (checkpointFiles) {
                                  handleRevertLastAgentTurn();
                                } else if (extractedFromMsg.length > 0) {
                                  syncMergedFilesState(
                                    extractedFromMsg,
                                    'Restored checkpoint'
                                  );
                                }
                              }}
                              className="px-3 py-1.5 rounded-[10px] bg-[#FFF0E5] hover:bg-[#FFE1D0] border border-[#E5CFC0] text-[#30251F] text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                              title="Restore app to this checkpoint"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Restore</span>
                            </button>
                          )}
                        </div>
                      )}
                    </motion.div>
                  );
                })}

                {(isAgentLoopRunning || agentTraces.length > 0) && (
                  <AgentTraceCard
                    traces={agentTraces}
                    isRunning={isAgentLoopRunning}
                    maxSteps={maxAgentSteps}
                    canRollback={Boolean(checkpointFiles)}
                    onRollbackToCheckpoint={handleRevertLastAgentTurn}
                  />
                )}

                {/* Staged Per-File Diff Approval Gate (when Supervised mode is selected in Settings) */}
                {!isAgentLoopRunning && stagedFileDiffs.length > 0 && (
                  <div
                    role="region"
                    aria-label="Staged agent file changes approval gate"
                    className="rounded-[20px] bg-[#FFFFFF] border-2 border-[#F47F55] shadow-md overflow-hidden my-3"
                  >
                    <div className="px-4 py-3 bg-[#FFF0E5] border-b border-[#F0DED2] flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded-[6px] bg-[#F47F55] text-[#30251F] text-[11px] font-bold uppercase tracking-wider">
                            Approval Gate
                          </span>
                          <h3 className="font-heading font-bold text-[14px] text-[#30251F]">
                            Review Staged Agent Changes ({stagedFileDiffs.length}{' '}
                            file{stagedFileDiffs.length === 1 ? '' : 's'})
                          </h3>
                        </div>
                        <p className="text-[12px] text-[#7A6459]">
                          Changes are staged. Approve all, reject all, or preview staged changes.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={handleApproveAllStagedChanges}
                          className="min-h-[38px] px-3.5 py-1.5 rounded-[10px] bg-[#2E6F4E] hover:bg-[#24593E] text-[#FFFFFF] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <Check className="w-4 h-4" />
                          <span>Approve all ({stagedFileDiffs.length})</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleRejectAllStagedChanges}
                          className="min-h-[38px] px-3.5 py-1.5 rounded-[10px] bg-[#FBEAE5] hover:bg-[#F5C2B8] text-[#A84436] border border-[#A84436]/25 text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <X className="w-4 h-4" />
                          <span>Reject all</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {isGenerating && (
                  <StreamingBubble
                    activeProfile={activeProfile}
                    fallbackPreviewText={streamingPreviewText}
                    onStopGenerating={onStopGenerating}
                    onOpenModelsManager={onOpenModelsManager}
                  />
                )}
              </div>

              {/* Dismissible "✨ Suggestions" Strip above the Composer (Matches 00:14-00:15, 00:20-00:21) */}
              {suggestionsStripVisible && (
                <div className="px-4 pt-2.5 pb-1.5 border-t border-[#F0DED2] bg-[#FFF8F3] space-y-2 shrink-0">
                  <div className="flex items-center justify-between">
                    <div className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#783D28]">
                      <Sparkles className="w-3.5 h-3.5 text-[#DF6842]" />
                      <span>Suggestions</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSuggestionsStripVisible(false)}
                      aria-label="Dismiss suggestions"
                      className="w-6 h-6 rounded-[8px] hover:bg-[#FFF0E5] text-[#7A6459] hover:text-[#30251F] flex items-center justify-center cursor-pointer transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                    {STUDIO_CHAT_SUGGESTIONS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          if (item.mode) {
                            setSelectedMode(item.mode);
                          }
                          setChatInput(item.prompt);
                          composerTextareaRef.current?.focus();
                        }}
                        className="shrink-0 px-3.5 py-2 rounded-[12px] bg-[#FFFFFF] hover:bg-[#FFF0E5] border border-[#E5CFC0] text-[13px] font-medium text-[#30251F] transition-colors cursor-pointer"
                      >
                        {item.title}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Embedded Prompt Composer inside Chat Card (Matches 00:00, 00:07-00:11) */}
              <div className="p-2.5 sm:p-3 bg-[#FFF8F3] shrink-0">
                <form
                  onSubmit={handleSend}
                  className="rounded-[22px] bg-[#FFF0E5]/75 border border-[#E5CFC0] p-3 space-y-2.5"
                >
                  {/* Attached Files / Photos / Drive Chips Row */}
                  {attachments.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 pb-1">
                      {attachments.map((att, idx) => {
                        const isImg =
                          att.mimeType.startsWith('image/') &&
                          Boolean(att.dataBase64);
                        return (
                          <div
                            key={`${att.name}-${idx}`}
                            className="inline-flex items-center gap-2 pl-2 pr-2.5 py-1 rounded-[12px] bg-[#FFFFFF] border border-[#E5CFC0] text-[#30251F] text-[12px] font-medium max-w-full"
                          >
                            {isImg ? (
                              <div className="w-7 h-7 rounded-[6px] overflow-hidden bg-[#F3E6DE] shrink-0 border border-[#F0DED2]">
                                <img
                                  src={`data:${att.mimeType};base64,${att.dataBase64}`}
                                  alt={att.name}
                                  className="w-full h-full object-cover"
                                />
                              </div>
                            ) : (
                              <div className="w-7 h-7 rounded-[6px] bg-[#FFF0E5] text-[#A9532F] flex items-center justify-center shrink-0">
                                <FileText className="w-3.5 h-3.5" />
                              </div>
                            )}
                            <span className="truncate max-w-[200px]">
                              {att.name}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleRemoveAttachment(idx)}
                              className="p-1 rounded-[6px] hover:bg-[#FFE1D0] text-[#7A6459] hover:text-[#30251F] cursor-pointer"
                              aria-label={`Remove attachment ${att.name}`}
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Voice Dictation Status Notice */}
                  {(isListening || speechError) && (
                    <div className="flex items-center justify-between px-2.5 py-1 rounded-[10px] bg-[#FFFFFF] border border-[#E5CFC0] text-[12px] text-[#783D28]">
                      <span>
                        {isListening
                          ? 'Listening... Speak now to dictate into your prompt.'
                          : speechError}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSpeechError(null);
                          if (isListening) handleToggleVoiceDictation();
                        }}
                        className="font-semibold underline cursor-pointer ml-2"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}

                  {/* Prompt Textarea */}
                  <textarea
                    ref={composerTextareaRef}
                    rows={2}
                    enterKeyHint="enter"
                    value={chatInput}
                    onChange={(e) => {
                      setChatInput(e.target.value);
                      e.target.style.height = 'auto';
                      e.target.style.height = `${Math.min(
                        e.target.scrollHeight,
                        160
                      )}px`;
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        handleSend();
                      }
                    }}
                    placeholder="Make changes, add new features, ask for anything"
                    className="w-full max-h-40 px-1 py-0.5 bg-transparent text-[15px] text-[#30251F] placeholder:text-[#8C776B] focus:outline-none resize-none leading-relaxed overflow-y-auto"
                  />

                  {/* Bottom Control Row inside the Composer (Matches 00:00, 00:07-00:11) */}
                  <div className="relative flex items-center justify-between gap-2 pt-0.5">
                    {/* LOWER-LEFT: Plus (+) Attachment Button & Compact 3-Item Popover (Drive, Upload Files, Camera) */}
                    <div className="relative" ref={attachMenuRef}>
                      <M3RippleButton
                        type="button"
                        tone={attachMenuOpen ? 'light' : 'warm'}
                        morph="pill"
                        onClick={() => setAttachMenuOpen((v) => !v)}
                        ariaLabel="Add attachment from Drive, Upload Files, or Camera"
                        ariaExpanded={attachMenuOpen}
                        title="Add attachment"
                        className={`w-10 h-10 rounded-[12px] flex items-center justify-center transition-colors cursor-pointer ${
                          attachMenuOpen
                            ? 'bg-[#30251F] text-[#FFFFFF]'
                            : 'hover:bg-[#FFE1D0] text-[#30251F]'
                        }`}
                      >
                        <PlusCircle className="w-5 h-5" />
                      </M3RippleButton>

                      <AnimatePresence>
                        {attachMenuOpen && (
                          <motion.div
                            key="attach-menu-popover"
                            initial={{ opacity: 0, scale: 0.94, y: 6 }}
                            animate={{ opacity: 1, scale: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.95, y: 4 }}
                            transition={M3_SPRINGS.expressiveFastSpatial}
                            className="origin-bottom-left absolute left-0 bottom-full mb-2 w-48 rounded-[20px] bg-[#241B17] text-[#FFF4EC] border border-[#46372F] shadow-2xl p-1.5 z-30 space-y-0.5"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setAttachMenuOpen(false);
                                setDriveModalOpen(true);
                              }}
                              className="w-full px-3 py-2.5 rounded-[14px] hover:bg-[#362923] flex items-center gap-3 text-left text-[13px] font-medium text-[#FFF4EC] transition-colors cursor-pointer"
                            >
                              <HardDrive className="w-4 h-4 text-[#F47F55]" />
                              <span>Drive</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setAttachMenuOpen(false);
                                fileInputRef.current?.click();
                              }}
                              className="w-full px-3 py-2.5 rounded-[14px] hover:bg-[#362923] flex items-center gap-3 text-left text-[13px] font-medium text-[#FFF4EC] transition-colors cursor-pointer"
                            >
                              <Upload className="w-4 h-4 text-[#F47F55]" />
                              <span>Upload Files</span>
                            </button>

                            <button
                              type="button"
                              onClick={handleOpenInstantCamera}
                              className="w-full px-3 py-2.5 rounded-[14px] hover:bg-[#362923] flex items-center gap-3 text-left text-[13px] font-medium text-[#FFF4EC] transition-colors cursor-pointer"
                            >
                              <Camera className="w-4 h-4 text-[#F47F55]" />
                              <span>Camera</span>
                            </button>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>

                    {/* LOWER-RIGHT: Mode Slider Dropdown + Microphone + Circular Send Button */}
                    <div className="flex items-center gap-1.5">
                      {/* 4-Stop Mode Slider Popover Trigger (Default / Plan / Bug Fix / Build) */}
                      <div ref={modeMenuRef}>
                        <M3RippleButton
                          type="button"
                          tone="warm"
                          morph="pill"
                          onClick={() => setModeMenuOpen((v) => !v)}
                          ariaHasPopup="dialog"
                          ariaExpanded={modeMenuOpen}
                          title="Switch mode (Default, Plan, Bug Fix, Build)"
                          className="h-9 px-3 rounded-[10px] bg-[#FFFFFF] hover:bg-[#FFE1D0] border border-[#E5CFC0] text-[#30251F] text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <span>{activeModeObj.buttonLabel}</span>
                          <motion.span
                            animate={{ rotate: modeMenuOpen ? 180 : 0 }}
                            transition={M3_SPRINGS.expressiveFastSpatial}
                            className="inline-flex text-[#7A6459]"
                          >
                            <ChevronDown className="w-3.5 h-3.5" />
                          </motion.span>
                        </M3RippleButton>

                        <AnimatePresence>
                          {modeMenuOpen && (
                            <motion.div
                              key="coding-mode-popover"
                              role="dialog"
                              aria-label="Coding mode selector slider"
                              initial={{ opacity: 0, scale: 0.94, y: 8 }}
                              animate={{ opacity: 1, scale: 1, y: 0 }}
                              exit={{ opacity: 0, scale: 0.96, y: 4 }}
                              transition={M3_SPRINGS.expressiveFastSpatial}
                              className="origin-bottom absolute left-0 right-0 sm:left-auto sm:right-0 sm:w-[356px] bottom-full mb-3 rounded-[24px] bg-[#241B17] text-[#FFF4EC] border border-[#46372F] shadow-2xl p-4 z-30 space-y-3"
                            >
                              {activeModeObj.isMax && (
                                <div className="px-3 py-2 rounded-[14px] bg-[#362923] border border-[#524036] text-[11px] text-[#FFE1D0] flex items-center gap-1.5">
                                  <Sparkles className="w-3.5 h-3.5 text-[#F47F55] shrink-0" />
                                  <span>
                                    {files.length > 0
                                      ? 'Build (Max) mode works best when scaffolding a complete app or multi-file feature'
                                      : activeModeObj.noticeText}
                                  </span>
                                </div>
                              )}

                              {/* Top Row: DEFAULT | PLAN | BUG FIX | ✦ BUILD (4 equal columns aligned 1:1 with slider stops) */}
                              <div
                                className="grid text-center items-center"
                                style={{
                                  gridTemplateColumns: `repeat(${MODE_OPTIONS.length}, minmax(0, 1fr))`,
                                }}
                              >
                                {MODE_OPTIONS.map((m) => {
                                  const isCurrent = m.id === selectedMode;
                                  return (
                                    <button
                                      key={m.id}
                                      type="button"
                                      onClick={() => setSelectedMode(m.id)}
                                      className={`text-[10.5px] sm:text-[11px] font-bold tracking-wider uppercase py-1 px-0.5 whitespace-nowrap transition-colors cursor-pointer ${
                                        isCurrent
                                          ? 'text-[#F47F55]'
                                          : 'text-[#A8968B] hover:text-[#FFE1D0]'
                                      }`}
                                    >
                                      {m.shortHeader}
                                    </button>
                                  );
                                })}
                              </div>

                              {/* Material 3 Expressive Thick-Track Coding Mode Slider */}
                              <div className="px-1">
                                <M3Slider
                                  tone="dark"
                                  min={0}
                                  max={MODE_OPTIONS.length - 1}
                                  step={1}
                                  stops={MODE_OPTIONS.length}
                                  value={selectedModeIndex}
                                  onChange={(nextIdx) => {
                                    const nextMode = MODE_OPTIONS[nextIdx];
                                    if (nextMode) {
                                      setSelectedMode(nextMode.id);
                                    }
                                  }}
                                  formatValue={(idx) =>
                                    MODE_OPTIONS[idx]?.buttonLabel || ''
                                  }
                                  ariaLabel="Coding mode slider"
                                />
                              </div>

                              {/* Active Mode Title & Description */}
                              <div className="pt-1.5 border-t border-[#3E3029] px-1 space-y-0.5">
                                <div className="text-[12px] font-bold text-[#FFE1D0]">
                                  {activeModeObj.title}
                                </div>
                                <p className="text-[11px] text-[#C8B7AD] leading-snug">
                                  {activeModeObj.description}
                                </p>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>

                      {/* Microphone Voice Dictation Button */}
                      <button
                        type="button"
                        onClick={handleToggleVoiceDictation}
                        aria-label={
                          isListening
                            ? 'Stop voice dictation'
                            : 'Start voice dictation'
                        }
                        title={
                          isListening
                            ? 'Stop voice dictation'
                            : 'Dictate with microphone'
                        }
                        className={`w-10 h-10 rounded-[12px] flex items-center justify-center transition-colors cursor-pointer ${
                          isListening
                            ? 'bg-[#F47F55] text-[#30251F]'
                            : 'hover:bg-[#FFE1D0] text-[#30251F]'
                        }`}
                      >
                        {isListening ? (
                          <MicOff className="w-5 h-5" />
                        ) : (
                          <Mic className="w-5 h-5" />
                        )}
                      </button>

                      {/* Concentric Send or Stop Button */}
                      {isGenerating || isAgentLoopRunning ? (
                        <button
                          type="button"
                          onClick={handleStopAgentOrGeneration}
                          className="w-10 h-10 rounded-[12px] bg-[#30251F] hover:bg-[#46372F] text-[#FFFFFF] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                          aria-label="Stop generation"
                          title="Stop generation"
                        >
                          <Square className="w-4 h-4 fill-current" />
                        </button>
                      ) : (
                        <button
                          type="submit"
                          disabled={
                            !chatInput.trim() && attachments.length === 0
                          }
                          className="w-10 h-10 rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] disabled:bg-[#E5CFC0]/60 disabled:text-[#8C776B] text-[#30251F] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                          aria-label="Send coding instruction"
                          title="Send coding instruction"
                        >
                          <ArrowUp className="w-5 h-5" />
                        </button>
                      )}
                    </div>
                  </div>
                </form>
              </div>
            </div>
          </div>
        )}

        {/* SECTION 2: PREVIEW (Matches 00:02 & 00:12 Tips Carousel when loading/empty, Live Iframe when built) */}
        {activeSection === 'preview' && (
          <div className="pebble-view-enter flex-1 flex flex-col min-h-0 bg-[#FFF8F3]">
            {hasPreviewableFiles && (
              <div className="px-4 sm:px-6 py-2 bg-[#FFF0E5]/70 border-b border-[#F0DED2] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2">
                  <Eye className="w-4 h-4 text-[#DF6842]" />
                  <span className="font-heading font-bold text-[13px] text-[#30251F]">
                    Preview
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <div className="flex items-center bg-[#FFFFFF] p-0.5 rounded-[10px] border border-[#F0DED2]">
                    <button
                      type="button"
                      onClick={() => setViewportMode('desktop')}
                      className={`px-2.5 py-1 rounded-[8px] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                        viewportMode === 'desktop'
                          ? 'bg-[#FFE1D0] text-[#783D28] font-semibold'
                          : 'text-[#7A6459] hover:text-[#30251F]'
                      }`}
                      title="Desktop Viewport"
                    >
                      <Monitor className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Desktop</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewportMode('tablet')}
                      className={`px-2.5 py-1 rounded-[8px] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                        viewportMode === 'tablet'
                          ? 'bg-[#FFE1D0] text-[#783D28] font-semibold'
                          : 'text-[#7A6459] hover:text-[#30251F]'
                      }`}
                      title="Tablet Viewport"
                    >
                      <Tablet className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Tablet</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewportMode('mobile')}
                      className={`px-2.5 py-1 rounded-[8px] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                        viewportMode === 'mobile'
                          ? 'bg-[#FFE1D0] text-[#783D28] font-semibold'
                          : 'text-[#7A6459] hover:text-[#30251F]'
                      }`}
                      title="Mobile Viewport"
                    >
                      <Smartphone className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Mobile</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleRunSandboxTests}
                    disabled={isRunningSandboxTests}
                    className="px-2.5 py-1.5 rounded-[10px] bg-[#FFF0E5] hover:bg-[#FFE1D0] border border-[#E5CFC0] text-[#783D28] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
                    title="Compile & Run Sandboxed Tests"
                  >
                    <Terminal className="w-3.5 h-3.5 text-[#DF6842]" />
                    <span>
                      {isRunningSandboxTests ? 'Running...' : 'Run Tests'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPreviewKey((k) => k + 1)}
                    className="px-2.5 py-1.5 rounded-[10px] bg-[#FFFFFF] hover:bg-[#FFF0E5] border border-[#F0DED2] text-[#30251F] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    title="Reload Live Preview"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Reload</span>
                  </button>
                </div>
              </div>
            )}

            <div className="flex-1 p-4 sm:p-6 flex items-center justify-center overflow-auto">
              {!hasPreviewableFiles ? (
                /* Exact Match to 00:02 & 00:12 of Screen Recording: "Loading your app / Enjoy these tips while you wait" Carousel */
                (() => {
                  const activeTip =
                    STUDIO_PREVIEW_TIPS[
                      previewTipIndex % STUDIO_PREVIEW_TIPS.length
                    ] || STUDIO_PREVIEW_TIPS[0];
                  return (
                    <div className="w-full max-w-lg mx-auto flex flex-col items-center text-center space-y-6 py-4">
                      <div className="space-y-1.5">
                        <div className="inline-flex items-center gap-2 text-[13px] font-medium text-[#7A6459]">
                          {isGenerating ? (
                            <M3WavySpinner size="xs" />
                          ) : (
                            <RefreshCw className="w-3.5 h-3.5 text-[#DF6842]" />
                          )}
                          <span>
                            {isGenerating
                              ? 'Generating app'
                              : 'Loading your app'}
                          </span>
                        </div>
                        <h2 className="font-heading font-bold text-[20px] sm:text-[22px] text-[#30251F]">
                          Enjoy these tips while you wait
                        </h2>
                      </div>

                      {/* Carousel Row: [←] [Tip Card] [→] */}
                      <div className="w-full flex items-center justify-center gap-3 sm:gap-5">
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewTipIndex(
                              (prev) =>
                                (prev - 1 + STUDIO_PREVIEW_TIPS.length) %
                                STUDIO_PREVIEW_TIPS.length
                            )
                          }
                          aria-label="Previous tip"
                          className="w-11 h-11 rounded-[14px] border border-[#E5CFC0] bg-[#FFFFFF] hover:bg-[#FFF0E5] text-[#30251F] flex items-center justify-center shrink-0 transition-colors cursor-pointer shadow-2xs"
                        >
                          <ArrowLeft className="w-4 h-4" />
                        </button>

                        <div className="w-[265px] sm:w-[295px] min-h-[340px] rounded-[28px] border border-[#E5CFC0] bg-[#FFF0E5]/70 p-6 flex flex-col justify-between text-center shadow-xs relative overflow-hidden">
                          {/* Top Multi-Tone Concentric Arc Graphic (Matches 00:02 & 00:12 in Warm Apricot Palette) */}
                          <div className="h-28 flex items-center justify-center">
                            <svg
                              viewBox="0 0 200 110"
                              className="w-44 h-24 overflow-visible"
                              aria-hidden="true"
                            >
                              <path
                                d="M 20 95 A 80 80 0 0 1 180 95"
                                fill="none"
                                stroke="#E5CFC0"
                                strokeWidth="14"
                                strokeLinecap="round"
                              />
                              <path
                                d="M 42 95 A 58 58 0 0 1 158 95"
                                fill="none"
                                stroke="#F47F55"
                                strokeWidth="14"
                                strokeLinecap="round"
                              />
                              <path
                                d="M 64 95 A 36 36 0 0 1 136 95"
                                fill="none"
                                stroke="#DF6842"
                                strokeWidth="14"
                                strokeLinecap="round"
                              />
                              <path
                                d="M 86 95 A 14 14 0 0 1 114 95"
                                fill="none"
                                stroke="#30251F"
                                strokeWidth="14"
                                strokeLinecap="round"
                              />
                            </svg>
                          </div>

                          <div className="space-y-2 my-auto">
                            <h3 className="font-heading font-bold text-[18px] text-[#30251F] leading-snug">
                              {activeTip.title}
                            </h3>
                            <p className="text-[13px] text-[#7A6459] leading-relaxed">
                              {activeTip.description}
                            </p>
                          </div>

                          <div className="pt-4 flex justify-center">
                            <button
                              type="button"
                              onClick={() => {
                                setChatInput(activeTip.promptToAdd);
                                focusChatComposer('Default');
                              }}
                              className="px-4 py-2 rounded-[10px] bg-[#FFFFFF] hover:bg-[#FFE1D0] border border-[#E5CFC0] text-[#30251F] text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                            >
                              <Plus className="w-4 h-4 text-[#DF6842]" />
                              <span>Add to chat</span>
                            </button>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            setPreviewTipIndex(
                              (prev) => (prev + 1) % STUDIO_PREVIEW_TIPS.length
                            )
                          }
                          aria-label="Next tip"
                          className="w-11 h-11 rounded-[14px] border border-[#E5CFC0] bg-[#FFFFFF] hover:bg-[#FFF0E5] text-[#30251F] flex items-center justify-center shrink-0 transition-colors cursor-pointer shadow-2xs"
                        >
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleBuildInstantStarterApp()}
                        className="px-4 py-2 rounded-[12px] bg-[#FFF0E5] hover:bg-[#FFE1D0] border border-[#E5CFC0] text-[#783D28] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-[#DF6842]" />
                        <span>Build Instant Starter App</span>
                      </button>
                    </div>
                  );
                })()
              ) : (
                <div
                  className={`h-full bg-[#FFFFFF] rounded-[18px] border border-[#F0DED2] shadow-sm overflow-hidden transition-all ${
                    viewportMode === 'desktop'
                      ? 'w-full'
                      : viewportMode === 'tablet'
                      ? 'w-[768px] max-w-full'
                      : 'w-[375px] max-w-full'
                  }`}
                >
                  <SandboxedPreviewIframe
                    srcDocHtml={compiledPreviewSrcDoc}
                    previewKey={previewKey}
                    title="Sandboxed Live Website Preview"
                  />
                </div>
              )}
            </div>

            {sandboxConsoleOpen && hasPreviewableFiles && (
              <div className="border-t border-[#E5CFC0] bg-[#1E1A18] text-[#F7EFEA] px-4 py-3 max-h-[210px] overflow-y-auto shrink-0">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2">
                    <Terminal className="w-3.5 h-3.5 text-[#F47F55]" />
                    <span className="font-mono text-[12px] font-semibold">
                      Sandbox Test &amp; Compile Console
                    </span>
                    {sandboxTestResult && (
                      <span
                        className={`px-2 py-0.5 rounded-[6px] font-mono text-[10px] font-semibold ${
                          sandboxTestResult.status === 'passed'
                            ? 'bg-[#2E6F4E]/30 text-[#86E0B4]'
                            : 'bg-[#A84436]/30 text-[#FCA5A5]'
                        }`}
                      >
                        {sandboxTestResult.status === 'passed' ? 'PASS' : 'FAIL'} ·{' '}
                        {sandboxTestResult.passedCount}/{sandboxTestResult.totalCount}{' '}
                        ({sandboxTestResult.durationMs}ms)
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setSandboxConsoleOpen(false)}
                    className="text-[11px] text-[#C8B8AE] hover:text-[#FFFFFF] cursor-pointer px-2 py-0.5 rounded"
                    aria-label="Close Sandbox Console"
                  >
                    Close
                  </button>
                </div>

                {isRunningSandboxTests ? (
                  <p className="font-mono text-[12px] text-[#C8B8AE]">
                    Compiling project files and executing isolated sandbox checks...
                  </p>
                ) : sandboxTestResult ? (
                  <div className="space-y-1.5 font-mono text-[11.5px]">
                    {sandboxTestResult.testResults.map((tr, idx) => (
                      <div
                        key={idx}
                        className="flex items-start gap-2 leading-relaxed"
                      >
                        <span
                          className={
                            tr.passed
                              ? 'text-[#86E0B4] font-semibold shrink-0'
                              : 'text-[#FCA5A5] font-semibold shrink-0'
                          }
                        >
                          {tr.passed ? 'PASS' : 'FAIL'}
                        </span>
                        <div className="min-w-0">
                          <span className="text-[#F7EFEA]">{tr.name}</span>
                          {tr.error && (
                            <div className="text-[#FCA5A5] mt-0.5 break-words">
                              {tr.error}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                    {sandboxTestResult.consoleLogs.length > 0 && (
                      <div className="mt-2 pt-2 border-t border-[#3B312C] space-y-0.5 text-[#D8C7BD]">
                        <div className="text-[10px] uppercase tracking-wider text-[#A89488]">
                          Captured Console Output
                        </div>
                        {sandboxTestResult.consoleLogs.map((line, idx) => (
                          <div key={idx} className="break-words">
                            {line}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* SECTION 3: CODEBASE IDE (Matches Uploaded Screenshot_20261019)    */}
        {/* ================================================================= */}
        {activeSection === 'codebase' && (
          <div className="pebble-view-enter flex-1 flex min-h-0 bg-[#141416] text-[#E4E4E7] overflow-hidden">
            {/* LEFT PANE: HIERARCHICAL FILE EXPLORER */}
            {explorerOpen && (
              <aside
                aria-label="Project File Explorer"
                className="w-[46%] sm:w-64 md:w-72 shrink-0 h-full bg-[#141416] border-r border-[#27272D] flex flex-col select-none"
              >
                {/* Top Explorer Toolbar: [≡<] Files [🔍] [⊕] [><] */}
                <div className="h-11 px-2.5 border-b border-[#27272D] flex items-center justify-between gap-1 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => setExplorerOpen(false)}
                      aria-label="Collapse file explorer"
                      title="Collapse file explorer"
                      className="min-w-[44px] min-h-[44px] -ml-1.5 flex items-center justify-center shrink-0 cursor-pointer group"
                    >
                      <span className="w-7 h-7 rounded-lg group-hover:bg-[#232329] text-[#A1A1AA] group-hover:text-[#FFFFFF] flex items-center justify-center transition-colors">
                        <IndentDecrease className="w-4 h-4" />
                      </span>
                    </button>
                    <span className="text-[14px] font-medium text-[#E4E4E7] truncate">
                      Files
                    </span>
                  </div>

                  <div className="flex items-center shrink-0">
                    <button
                      type="button"
                      onClick={() => setFileSearchOpen((v) => !v)}
                      aria-label="Search files"
                      title="Search files"
                      className="min-w-[44px] min-h-[44px] flex items-center justify-center cursor-pointer group"
                    >
                      <span
                        className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors ${
                          fileSearchOpen
                            ? 'bg-[#2A2A32] text-[#FFFFFF]'
                            : 'group-hover:bg-[#232329] text-[#A1A1AA] group-hover:text-[#FFFFFF]'
                        }`}
                      >
                        <Search className="w-4 h-4" />
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsAddingFile((v) => !v)}
                      aria-label="Add new file or folder"
                      title="Add new file or folder"
                      className="min-w-[44px] min-h-[44px] flex items-center justify-center cursor-pointer group"
                    >
                      <span
                        className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors ${
                          isAddingFile
                            ? 'bg-[#2A2A32] text-[#FFFFFF]'
                            : 'group-hover:bg-[#232329] text-[#A1A1AA] group-hover:text-[#FFFFFF]'
                        }`}
                      >
                        <PlusCircle className="w-4 h-4" />
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleCollapseAllFolders}
                      aria-label="Collapse or expand all folders"
                      title="Collapse or expand all folders"
                      className="min-w-[44px] min-h-[44px] -mr-1.5 flex items-center justify-center cursor-pointer group"
                    >
                      <span className="w-7 h-7 rounded-lg group-hover:bg-[#232329] text-[#A1A1AA] group-hover:text-[#FFFFFF] flex items-center justify-center transition-colors">
                        <ChevronsDownUp className="w-4 h-4" />
                      </span>
                    </button>
                  </div>
                </div>

                {/* Optional Inline Search Input */}
                {fileSearchOpen && (
                  <div className="p-2 border-b border-[#27272D] bg-[#18181C] flex items-center gap-1.5">
                    <Search className="w-3.5 h-3.5 text-[#9E9EA8] shrink-0 ml-1" />
                    <input
                      type="text"
                      value={fileSearchQuery}
                      onChange={(e) => setFileSearchQuery(e.target.value)}
                      placeholder="Filter files..."
                      className="flex-1 min-w-0 bg-transparent text-[13px] text-[#E4E4E7] placeholder:text-[#9E9EA8] focus:outline-none"
                      autoFocus
                    />
                    {fileSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setFileSearchQuery('')}
                        className="p-0.5 text-[#9E9EA8] hover:text-[#E4E4E7] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}

                {/* Optional Inline New File / Folder Input */}
                {isAddingFile && (
                  <div className="p-2 border-b border-[#27272D] bg-[#18181C] space-y-1.5">
                    <input
                      type="text"
                      value={newFileName}
                      onChange={(e) => setNewFileName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddNewFile();
                        } else if (e.key === 'Escape') {
                          setIsAddingFile(false);
                        }
                      }}
                      placeholder="app/new-page.tsx"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#141416] border border-[#3F3F46] font-mono text-[12px] text-[#FFFFFF] placeholder:text-[#9E9EA8] focus:outline-none focus:border-[#38BDF8]"
                      autoFocus
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setIsAddingFile(false)}
                        className="px-2 py-1 rounded text-[11px] text-[#A1A1AA] hover:text-[#FFFFFF] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleAddNewFile}
                        className="px-2.5 py-1 rounded bg-[#38BDF8] text-[#090D16] font-semibold text-[11px] cursor-pointer"
                      >
                        Create
                      </button>
                    </div>
                  </div>
                )}

                {/* Hierarchical Tree Scroll Area */}
                <div className="flex-1 overflow-y-auto px-1.5 py-2 space-y-0.5">
                  {hierarchicalTree.length === 0 ? (
                    <div className="px-3 py-6 text-center space-y-2.5">
                      <p className="text-[12px] text-[#9E9EA8] leading-relaxed">
                        {fileSearchQuery.trim()
                          ? 'No matching files'
                          : 'No files yet: generate an app in Chat or create a file.'}
                      </p>
                      {!fileSearchQuery.trim() && (
                        <button
                          type="button"
                          onClick={() => setIsAddingFile(true)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#232329] hover:bg-[#2C2C34] text-[#E4E4E7] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <Plus className="w-3.5 h-3.5 text-[#38BDF8]" />
                          <span>New File</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    renderFileTreeNodes(hierarchicalTree, 0)
                  )}
                </div>
              </aside>
            )}

            {/* RIGHT PANE: TABBED SYNTAX-HIGHLIGHTED CODE EDITOR */}
            <div className="flex-1 min-w-0 h-full flex flex-col bg-[#141416] overflow-hidden">
              {/* Top Editor Tab Bar: [Open Tabs with {} metadata.json ×] ... [>] [⚙️] */}
              <div className="h-11 bg-[#141416] border-b border-[#27272D] flex items-center justify-between px-2 gap-1 shrink-0">
                <div className="flex items-center gap-1 min-w-0 flex-1 overflow-x-auto no-scrollbar">
                  {!explorerOpen && (
                    <button
                      type="button"
                      onClick={() => setExplorerOpen(true)}
                      aria-label="Expand file explorer"
                      title="Expand file explorer"
                      className="min-w-[44px] min-h-[44px] p-1.5 flex items-center justify-center shrink-0 cursor-pointer mr-1 group"
                    >
                      <span className="w-8 h-8 rounded-lg group-hover:bg-[#232329] text-[#A1A1AA] group-hover:text-[#FFFFFF] flex items-center justify-center transition-colors">
                        <IndentIncrease className="w-4 h-4" />
                      </span>
                    </button>
                  )}

                  {openTabs.map((tabPath) => {
                    const isTabActive = activeFile?.path === tabPath;
                    const tabName = tabPath.split('/').pop() || tabPath;
                    const tabDiff = activeTurnDiffs.find(
                      (d) => d.path.toLowerCase() === tabPath.toLowerCase()
                    );
                    return (
                      <div
                        key={tabPath}
                        onClick={() => setActiveFilePath(tabPath)}
                        className={`h-8 px-2.5 rounded-lg inline-flex items-center gap-2 text-[13px] shrink-0 cursor-pointer transition-colors ${
                          isTabActive
                            ? 'bg-[#202026] text-[#FFFFFF] font-medium'
                            : 'text-[#A1A1AA] hover:bg-[#1B1B20] hover:text-[#E4E4E7]'
                        }`}
                      >
                        {renderIdeFileTypeIcon(tabPath)}
                        <span className="truncate max-w-[130px]">{tabName}</span>
                        {tabDiff && (
                          <span className="font-mono text-[10px] inline-flex items-center gap-0.5">
                            <span className="text-[#4ADE80]">
                              +{tabDiff.linesAdded}
                            </span>
                            <span className="text-[#F87171]">
                              -{tabDiff.linesRemoved}
                            </span>
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => handleCloseTab(tabPath, e)}
                          aria-label={`Close ${tabName}`}
                          className="p-0.5 rounded hover:bg-[#32323C] text-[#A1A1AA] hover:text-[#FFFFFF] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                {/* Right Editor Header Controls: [Code | Diff] + [1-Click Revert] + [>] + [⚙️] */}
                <div className="relative flex items-center gap-1.5 shrink-0">
                  {activeFile && (activeFileDiff || activeTurnDiffs.length > 0) && (
                    <div
                      role="group"
                      aria-label="Toggle between editable code and inline green/red diff view"
                      className="inline-flex items-center p-0.5 rounded-lg bg-[#202026] border border-[#2E2E38] text-[11px] font-mono"
                    >
                      <button
                        type="button"
                        onClick={() => setCodebaseEditorMode('code')}
                        className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                          codebaseEditorMode === 'code'
                            ? 'bg-[#32323C] text-[#FFFFFF]'
                            : 'text-[#A1A1AA] hover:text-[#FFFFFF]'
                        }`}
                      >
                        Code
                      </button>
                      <button
                        type="button"
                        onClick={() => setCodebaseEditorMode('diff')}
                        className={`px-2.5 py-1 rounded-md font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                          codebaseEditorMode === 'diff'
                            ? 'bg-[#143323] text-[#86EFAC] border border-[#2E6F4E]/50'
                            : 'text-[#A1A1AA] hover:text-[#FFFFFF]'
                        }`}
                      >
                        <span>Diff</span>
                        {activeFileDiff && (
                          <span>
                            +{activeFileDiff.linesAdded}/-
                            {activeFileDiff.linesRemoved}
                          </span>
                        )}
                      </button>
                    </div>
                  )}

                  {checkpointFiles && (
                    <button
                      type="button"
                      onClick={handleRevertLastAgentTurn}
                      className="h-7 px-2.5 rounded-lg bg-[#3A1818] hover:bg-[#4C1D1D] border border-[#F87171]/30 text-[#FCA5A5] text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      title="Revert all files to pre-turn checkpoint"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span className="hidden sm:inline">1-Click Revert</span>
                    </button>
                  )}

                  {openTabs.length > 1 && (
                    <button
                      type="button"
                      onClick={handleCycleNextTab}
                      aria-label="Next open file tab"
                      title="Cycle open file tab"
                      className="min-w-[44px] min-h-[44px] flex items-center justify-center cursor-pointer group"
                    >
                      <span className="w-7 h-7 rounded-lg group-hover:bg-[#232329] text-[#A1A1AA] group-hover:text-[#FFFFFF] flex items-center justify-center transition-colors">
                        <ChevronRight className="w-4 h-4" />
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setEditorSettingsOpen((v) => !v)}
                    aria-label="Editor settings"
                    title="Editor preferences & actions"
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center cursor-pointer group"
                  >
                    <span
                      className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors ${
                        editorSettingsOpen
                          ? 'bg-[#2A2A32] text-[#FFFFFF]'
                          : 'group-hover:bg-[#232329] text-[#A1A1AA] group-hover:text-[#FFFFFF]'
                      }`}
                    >
                      <Settings className="w-4 h-4" />
                    </span>
                  </button>

                  {editorSettingsOpen && (
                    <div className="absolute right-0 top-full mt-1.5 w-56 rounded-[16px] bg-[#202026] border border-[#32323C] shadow-2xl p-2.5 z-30 space-y-2 text-[12px] text-[#E4E4E7]">
                      <div className="px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA]">
                        Editor Settings
                      </div>

                      <button
                        type="button"
                        onClick={() => setEditorWordWrap((w) => !w)}
                        className="w-full px-2 py-1.5 rounded-lg hover:bg-[#2A2A32] flex items-center justify-between cursor-pointer"
                      >
                        <span>Word Wrap</span>
                        <span className="font-mono text-[11px] text-[#38BDF8]">
                          {editorWordWrap ? 'On' : 'Off'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setEditorShowLineNumbers((ln) => !ln)}
                        className="w-full px-2 py-1.5 rounded-lg hover:bg-[#2A2A32] flex items-center justify-between cursor-pointer"
                      >
                        <span>Line Numbers</span>
                        <span className="font-mono text-[11px] text-[#38BDF8]">
                          {editorShowLineNumbers ? 'On' : 'Off'}
                        </span>
                      </button>

                      <div className="px-2 py-1 flex items-center justify-between">
                        <span>Font Size</span>
                        <div className="flex items-center gap-1">
                          {[12, 13, 14].map((sz) => (
                            <button
                              key={sz}
                              type="button"
                              onClick={() => setEditorFontSize(sz)}
                              className={`px-1.5 py-0.5 rounded font-mono text-[11px] cursor-pointer ${
                                editorFontSize === sz
                                  ? 'bg-[#38BDF8] text-[#090D16] font-bold'
                                  : 'bg-[#2A2A32] text-[#A1A1AA]'
                              }`}
                            >
                              {sz}
                            </button>
                          ))}
                        </div>
                      </div>

                      {files.length > 0 && (
                        <div className="pt-1 border-t border-[#32323C] space-y-1">
                          {activeFile && (
                            <button
                              type="button"
                              onClick={handleCopyActiveFileCode}
                              className="w-full px-2 py-1.5 rounded-lg hover:bg-[#2A2A32] flex items-center gap-2 text-left cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5 text-[#A1A1AA]" />
                              <span>
                                {copiedCodeNotice
                                  ? 'Copied to Clipboard!'
                                  : 'Copy File Code'}
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setEditorSettingsOpen(false);
                              handleDownloadWholeCodebaseZip();
                            }}
                            className="w-full px-2 py-1.5 rounded-lg hover:bg-[#2A2A32] flex items-center gap-2 text-left cursor-pointer text-[#F47F55]"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Download Project .zip</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Main Line-Numbered Syntax-Highlighted Code Canvas or Empty State */}
              {!activeFile ? (
                <div className="flex-1 flex items-center justify-center p-6">
                  <div className="max-w-md text-center space-y-4">
                    <div className="w-12 h-12 rounded-[16px] bg-[#202026] border border-[#2E2E38] text-[#38BDF8] mx-auto flex items-center justify-center">
                      <Code2 className="w-5 h-5" />
                    </div>
                    <div className="space-y-1.5">
                      <h2 className="font-heading font-bold text-[16px] text-[#FFFFFF]">
                        No code files yet
                      </h2>
                      <p className="text-[13px] text-[#A1A1AA] leading-relaxed">
                        Ask Pebble in Chat to build a web application, or create a file manually to start coding.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => focusChatComposer('Build Full App')}
                        className="px-4 py-2 rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <MessageSquare className="w-4 h-4" />
                        <span>Describe App in Chat</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setExplorerOpen(true);
                          setIsAddingFile(true);
                        }}
                        className="px-3.5 py-2 rounded-[12px] bg-[#202026] hover:bg-[#2A2A32] border border-[#32323C] text-[#E4E4E7] text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Plus className="w-4 h-4 text-[#38BDF8]" />
                        <span>New File</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : codebaseEditorMode === 'diff' && activeFileDiff ? (
                /* Inline Green & Red Unified Diff Viewer inside Codebase Tab */
                <div className="flex-1 min-h-0 flex flex-col bg-[#141416] overflow-hidden font-mono">
                  <div className="px-4 py-2 bg-[#1C1C22] border-b border-[#27272D] flex flex-wrap items-center justify-between gap-2 text-[12px]">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="px-2 py-0.5 rounded bg-[#27272D] text-[#E4E4E7] font-semibold uppercase text-[11px]">
                        {activeFileDiff.status}
                      </span>
                      <span className="text-[#FFFFFF] font-semibold">
                        {activeFileDiff.path}
                      </span>
                      <span className="text-[#4ADE80]">
                        +{activeFileDiff.linesAdded} added
                      </span>
                      <span className="text-[#F87171]">
                        -{activeFileDiff.linesRemoved} removed
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      {checkpointFiles && (
                        <button
                          type="button"
                          onClick={handleRevertLastAgentTurn}
                          className="px-2.5 py-1 rounded-md bg-[#3A1818] hover:bg-[#4C1D1D] text-[#FCA5A5] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Revert Turn</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setCodebaseEditorMode('code')}
                        className="px-2.5 py-1 rounded-md bg-[#27272D] hover:bg-[#32323C] text-[#E4E4E7] text-[11px] font-semibold cursor-pointer transition-colors"
                      >
                        Switch to Editable Code
                      </button>
                    </div>
                  </div>
                  <div
                    className="flex-1 overflow-auto py-2"
                    style={{
                      fontSize: `${editorFontSize}px`,
                      lineHeight: '22px',
                    }}
                  >
                    {activeFileDiff.unifiedDiffLines.map((line, idx) => (
                      <div
                        key={idx}
                        className={`flex items-start px-3 min-h-[22px] ${
                          line.type === 'add'
                            ? 'bg-[#143323]/85 text-[#86EFAC]'
                            : line.type === 'del'
                            ? 'bg-[#3A1818]/85 text-[#FCA5A5]'
                            : 'text-[#A1A1AA]'
                        }`}
                      >
                        <span className="w-10 select-none text-right pr-3 opacity-60 shrink-0">
                          {idx + 1}
                        </span>
                        <span className="w-5 select-none font-bold shrink-0">
                          {line.type === 'add'
                            ? '+'
                            : line.type === 'del'
                            ? '-'
                            : ' '}
                        </span>
                        <span
                          className={
                            editorWordWrap
                              ? 'whitespace-pre-wrap break-words flex-1'
                              : 'whitespace-pre flex-1'
                          }
                        >
                          {line.text}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="relative flex-1 min-h-0 flex overflow-auto font-mono">
                  <div
                    className="relative flex min-h-full min-w-full"
                    style={{
                      fontSize: `${editorFontSize}px`,
                      lineHeight: '22px',
                    }}
                  >
                    {/* Left Line Number Gutter */}
                    {editorShowLineNumbers && (
                      <div
                        aria-hidden="true"
                        className="select-none py-3 pl-2 pr-3 text-right text-[#9E9EA8] bg-[#141416] shrink-0 font-mono"
                        style={{ minWidth: '40px' }}
                      >
                        {activeFileLines.map((_, i) => (
                          <div key={i} className="h-[22px]">
                            {i + 1}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Synchronized Syntax Highlight Overlay + Editable Textarea */}
                    <div className="relative flex-1 min-w-0 py-3 pr-4">
                      {/* Highlighted First-Line Active Bar (matches screenshot line 1 highlight) */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute left-0 right-0 top-3 h-[22px] bg-[#23232B]/70 border-y border-[#2E2E38]/60"
                      />

                      {/* Visual Syntax-Highlighted Layer */}
                      <div
                        aria-hidden="true"
                        className={`pointer-events-none relative z-10 px-2 ${
                          editorWordWrap
                            ? 'whitespace-pre-wrap break-words'
                            : 'whitespace-pre'
                        }`}
                      >
                        {activeFileLines.map((line, idx) => (
                          <div key={idx} className="min-h-[22px]">
                            {renderSyntaxHighlightedLine(line)}
                          </div>
                        ))}
                      </div>

                      {/* Interactive Transparent Textarea Layer for Live Editing */}
                      <textarea
                        value={activeFile?.content || ''}
                        onChange={(e) =>
                          handleUpdateActiveFileContent(e.target.value)
                        }
                        spellCheck={false}
                        autoCapitalize="off"
                        autoComplete="off"
                        autoCorrect="off"
                        aria-label={`Code editor for ${
                          activeFile?.path || 'file'
                        }`}
                        style={{
                          fontSize: `${editorFontSize}px`,
                          lineHeight: '22px',
                        }}
                        className={`absolute inset-0 w-full h-full py-3 px-2 bg-transparent text-transparent caret-[#FFFFFF] selection:bg-[#264F78]/70 focus:outline-none resize-none z-20 font-mono ${
                          editorWordWrap
                            ? 'whitespace-pre-wrap break-words'
                            : 'whitespace-pre overflow-x-auto'
                        }`}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* SECTION 4: ARTIFACTS / PLANNING ARCHITECTURE (Matches 00:05 of Screen Recording) */}
        {activeSection === 'architecture' && (
          <div className="pebble-view-enter flex-1 flex flex-col min-h-0 bg-[#FFF8F3]">
            {existingArchitectureFile && (
              <div className="px-4 sm:px-6 py-2.5 bg-[#FFF0E5]/70 border-b border-[#F0DED2] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2">
                  <Folder className="w-4 h-4 text-[#DF6842]" />
                  <span className="font-heading font-bold text-[14px] text-[#30251F]">
                    Artifacts
                  </span>
                  <span className="px-2 py-0.5 rounded-[6px] bg-[#FFFFFF] border border-[#F0DED2] text-[11px] font-mono text-[#783D28]">
                    ARCHITECTURE.md
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center bg-[#FFFFFF] p-0.5 rounded-[10px] border border-[#F0DED2]">
                    <button
                      type="button"
                      onClick={() => setArchViewMode('structured')}
                      className={`px-2.5 py-1 rounded-[8px] text-[12px] font-medium cursor-pointer transition-colors ${
                        archViewMode === 'structured'
                          ? 'bg-[#FFE1D0] text-[#783D28] font-semibold'
                          : 'text-[#7A6459] hover:text-[#30251F]'
                      }`}
                    >
                      Structured Plan
                    </button>
                    <button
                      type="button"
                      onClick={() => setArchViewMode('markdown')}
                      className={`px-2.5 py-1 rounded-[8px] text-[12px] font-medium cursor-pointer transition-colors ${
                        archViewMode === 'markdown'
                          ? 'bg-[#FFE1D0] text-[#783D28] font-semibold'
                          : 'text-[#7A6459] hover:text-[#30251F]'
                      }`}
                    >
                      Raw Markdown
                    </button>
                  </div>

                  <M3RippleButton
                    type="button"
                    tone="warm"
                    morph="pill"
                    onClick={handleGenerateArchitectureWithAi}
                    disabled={isGenerating}
                    className="px-3.5 py-1.5 rounded-[10px] bg-[#FFFFFF] hover:bg-[#FFF0E5] border border-[#EBD6C8] disabled:opacity-60 text-[#30251F] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    {isGenerating ? (
                      <M3WavySpinner size="xs" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5 text-[#DF6842]" />
                    )}
                    <span>Update Plan with AI</span>
                  </M3RippleButton>

                  <M3RippleButton
                    type="button"
                    tone="light"
                    morph="pill"
                    onClick={handleApproveAndBuildPlan}
                    disabled={isGenerating}
                    className="px-4 py-1.5 rounded-[10px] bg-[#2E6F4E] hover:bg-[#23583D] disabled:opacity-60 text-[#FFFFFF] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Approve &amp; Build Plan</span>
                  </M3RippleButton>
                </div>
              </div>
            )}

            {!existingArchitectureFile ? (
              /* Exact Match to 00:05 of Screen Recording: "No artifacts to show" */
              <div className="flex-1 p-6 flex items-center justify-center overflow-auto">
                <div className="max-w-sm text-center space-y-3">
                  <div className="w-12 h-12 mx-auto flex items-center justify-center text-[#7A6459]">
                    <FileText className="w-9 h-9 stroke-[1.5]" />
                  </div>
                  <h2 className="font-heading font-bold text-[18px] text-[#30251F]">
                    No artifacts to show
                  </h2>
                  <p className="text-[14px] text-[#7A6459] leading-relaxed">
                    When Gemini makes an implementation plan, it will show up
                    here. Try asking for a plan in your next prompt.
                  </p>
                </div>
              </div>
            ) : archViewMode === 'structured' ? (
              <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
                <div className="max-w-5xl mx-auto space-y-5">
                  {/* Live Compressed Cognitive State (CCS) & Constitutional Memory Card */}
                  <div
                    role="region"
                    aria-label="Compressed Cognitive State and Constitutional Memory"
                    className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-5 sm:p-6 shadow-xs space-y-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-[11px] bg-[#FFF0E5] flex items-center justify-center text-[#DF6842]">
                          <Braces className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-heading font-bold text-[15px] text-[#30251F]">
                              Compressed Cognitive State (CCS) &amp; Constitutional Memory
                            </h3>
                            <span className="px-2 py-0.5 rounded-[8px] bg-[#E6F4EC] text-[#2E6F4E] font-mono text-[11px] font-semibold">
                              ACC Active · {liveCognitiveState.savedPercent}% Context Saved
                            </span>
                          </div>
                          <p className="text-[12px] text-[#7A6459]">
                            Auto-maintained AST symbol map, active constitutional rules (
                            {constitutionalContext.activeRuleFiles.length > 0
                              ? constitutionalContext.activeRuleFiles.join(', ')
                              : 'Default Constitution'}
                            ), and working-memory token budget
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={
                            handleInitializeOrSyncConstitutionAndArchitecture
                          }
                          className="px-3 py-1.5 rounded-[10px] bg-[#FFF8F3] hover:bg-[#FFF0E5] border border-[#F0DED2] text-[#30251F] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                          title="Ensure AGENTS.md and ARCHITECTURE.md are created and synced with the current symbol graph"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-[#DF6842]" />
                          <span>Sync AGENTS.md</span>
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="p-3 rounded-[14px] bg-[#FFF8F3] border border-[#F0DED2]">
                        <div className="text-[11px] font-mono uppercase text-[#7A6459]">
                          Working Memory Compression
                        </div>
                        <div className="text-[14px] font-bold text-[#30251F] mt-0.5 font-mono">
                          {liveCognitiveState.compressedMemoryTokens} tok{' '}
                          <span className="text-[12px] font-normal text-[#7A6459]">
                            (from {liveCognitiveState.rawTranscriptTokens} raw)
                          </span>
                        </div>
                      </div>
                      <div className="p-3 rounded-[14px] bg-[#FFF8F3] border border-[#F0DED2]">
                        <div className="text-[11px] font-mono uppercase text-[#7A6459]">
                          AST / Symbol Index
                        </div>
                        <div className="text-[14px] font-bold text-[#30251F] mt-0.5 font-mono">
                          {liveCognitiveState.totalSymbolsExtracted} symbols{' '}
                          <span className="text-[12px] font-normal text-[#7A6459]">
                            across {liveCognitiveState.symbolIndex.length} code file
                            {liveCognitiveState.symbolIndex.length === 1 ? '' : 's'}
                          </span>
                        </div>
                      </div>
                      <div className="p-3 rounded-[14px] bg-[#FFF8F3] border border-[#F0DED2]">
                        <div className="text-[11px] font-mono uppercase text-[#7A6459]">
                          Constitutional Invariants
                        </div>
                        <div className="text-[14px] font-bold text-[#30251F] mt-0.5 font-mono">
                          {liveCognitiveState.constitutionalRuleCount} rules{' '}
                          <span className="text-[12px] font-normal text-[#7A6459]">
                            ({constitutionalContext.activeRuleFiles.join(', ') || 'built-in'})
                          </span>
                        </div>
                      </div>
                    </div>

                    {liveCognitiveState.symbolIndex.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <div className="text-[11px] font-semibold text-[#783D28]">
                          Live File Symbol &amp; DOM Map (Click to inspect in Codebase):
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                          {liveCognitiveState.symbolIndex.map((sym) => (
                            <button
                              key={sym.path}
                              type="button"
                              onClick={() => {
                                selectAndOpenFile(sym.path);
                                setActiveSection('codebase');
                              }}
                              className="p-2.5 rounded-[12px] bg-[#FFF8F3] hover:bg-[#FFF0E5] border border-[#F0DED2] text-left transition-colors cursor-pointer space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2 font-mono text-[12px] font-semibold text-[#30251F]">
                                <span className="truncate">{sym.path}</span>
                                <span className="text-[11px] text-[#7A6459] shrink-0">
                                  {sym.lineCount}L
                                </span>
                              </div>
                              <div className="text-[11px] text-[#7A6459] font-mono truncate">
                                {sym.functions.length > 0
                                  ? `fn: ${sym.functions.slice(0, 5).join(', ')}`
                                  : sym.classesAndComponents.length > 0
                                  ? `types: ${sym.classesAndComponents
                                      .slice(0, 5)
                                      .join(', ')}`
                                  : sym.domIdsAndSelectors.length > 0
                                  ? `DOM: ${sym.domIdsAndSelectors
                                      .slice(0, 5)
                                      .join(', ')}`
                                  : 'module file'}
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Connected Plan Mode Banner */}
                  <div className="rounded-[28px] bg-[#FFF2E9] border border-[#EBD6C8] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
                    <div className="space-y-1 max-w-2xl">
                      <div className="inline-flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-wider text-[#A9532F]">
                        <span>Connected to Slider: PLAN Mode</span>
                        <span>·</span>
                        <span>Blueprint Ready</span>
                      </div>
                      <h2 className="font-heading font-extrabold text-[17px] text-[#30251F]">
                        {lastPlannedPrompt
                          ? `Plan for: "${lastPlannedPrompt}"`
                          : 'How Your Prompt & Application Architecture Works'}
                      </h2>
                      <p className="text-[13px] text-[#7A6459] leading-relaxed">
                        Review or customize the Product Brief, Technical File Map, Step-by-Step Execution Flow, and Task Checklist below. Click{' '}
                        <strong className="text-[#30251F]">
                          Approve &amp; Build Plan
                        </strong>{' '}
                        to compile this plan into multi-file code.
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <M3RippleButton
                        type="button"
                        tone="warm"
                        onClick={() => {
                          setSelectedMode('Plan');
                          setActiveSection('chat');
                        }}
                        className="min-h-[44px] px-4 py-2 bg-[#FFFFFF] hover:bg-[#FCECE1] border border-[#EBD6C8] text-[#30251F] text-[12px] font-semibold"
                      >
                        New Plan Prompt
                      </M3RippleButton>
                      <M3RippleButton
                        type="button"
                        tone="dark"
                        onClick={handleApproveAndBuildPlan}
                        disabled={isGenerating}
                        className="min-h-[44px] px-5 py-2 bg-[#F47F55] hover:bg-[#DF6842] disabled:opacity-60 text-[#30251F] text-[13px] font-semibold inline-flex items-center gap-1.5 shadow-xs"
                      >
                        <Check className="w-4 h-4" />
                        <span>Approve &amp; Build Plan</span>
                      </M3RippleButton>
                    </div>
                  </div>

                  {/* Top Row: Product Brief & Technical Spec Cards */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Product Brief Card */}
                    <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-5 sm:p-6 shadow-xs space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <div className="w-8 h-8 rounded-[10px] bg-[#FFF0E5] flex items-center justify-center text-[#DF6842]">
                            <FileText className="w-4 h-4" />
                          </div>
                          <div>
                            <h3 className="font-heading font-bold text-[15px] text-[#30251F]">
                              Product Brief &amp; Prompt Objective
                            </h3>
                            <p className="text-[12px] text-[#7A6459]">
                              How the prompt is supposed to work &amp; user value
                            </p>
                          </div>
                        </div>
                        <span className="px-2.5 py-0.5 rounded-[8px] bg-[#FFE1D0] text-[#783D28] text-[11px] font-semibold">
                          {selectedStack}
                        </span>
                      </div>
                      <textarea
                        rows={4}
                        value={productBriefDraft}
                        onChange={(e) => setProductBriefDraft(e.target.value)}
                        className="w-full p-3 rounded-[14px] bg-[#FFF8F3] border border-[#F0DED2] text-[13px] text-[#30251F] leading-relaxed focus:outline-none focus:border-[#F47F55] resize-none"
                        aria-label="Product Brief"
                      />
                    </div>

                    {/* Technical Architecture & File Spec Card */}
                    <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-5 sm:p-6 shadow-xs space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <div className="w-8 h-8 rounded-[10px] bg-[#FFF0E5] flex items-center justify-center text-[#DF6842]">
                            <Layers className="w-4 h-4" />
                          </div>
                          <div>
                            <h3 className="font-heading font-bold text-[15px] text-[#30251F]">
                              Technical Spec &amp; Target File Map
                            </h3>
                            <p className="text-[12px] text-[#7A6459]">
                              Planned &amp; active modules ({files.length} files)
                            </p>
                          </div>
                        </div>
                      </div>
                      <textarea
                        rows={2}
                        value={techSpecDraft}
                        onChange={(e) => setTechSpecDraft(e.target.value)}
                        className="w-full p-2.5 rounded-[12px] bg-[#FFF8F3] border border-[#F0DED2] text-[13px] text-[#30251F] leading-relaxed focus:outline-none focus:border-[#F47F55] resize-none"
                        aria-label="Technical Specification"
                      />
                      <div className="flex flex-wrap gap-1.5 pt-1 max-h-28 overflow-y-auto">
                        {Array.from(
                          new Set([
                            ...parsedArchDetails.plannedFiles,
                            ...files.map((f) => f.path),
                          ])
                        ).map((filePath) => {
                          const existsInFiles = files.some(
                            (f) => f.path === filePath
                          );
                          return (
                            <button
                              key={filePath}
                              type="button"
                              onClick={() => {
                                if (existsInFiles) {
                                  selectAndOpenFile(filePath);
                                  setActiveSection('codebase');
                                }
                              }}
                              className={`px-2.5 py-1 rounded-[9px] border font-mono text-[12px] inline-flex items-center gap-1.5 transition-colors ${
                                existsInFiles
                                  ? 'bg-[#FFF8F3] hover:bg-[#FFF0E5] border-[#F0DED2] text-[#30251F] cursor-pointer'
                                  : 'bg-[#FFF0E5]/60 border-[#C86D4B]/40 text-[#783D28]'
                              }`}
                              title={
                                existsInFiles
                                  ? `Open ${filePath} in Codebase IDE`
                                  : `Planned file: ${filePath}`
                              }
                            >
                              <FileCode2 className="w-3.5 h-3.5 text-[#DF6842]" />
                              <span>{filePath}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Step-by-Step Prompt Execution Flow Card */}
                  <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-5 sm:p-6 shadow-xs space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-[10px] bg-[#FFF0E5] flex items-center justify-center text-[#DF6842]">
                          <SlidersHorizontal className="w-4 h-4" />
                        </div>
                        <div>
                          <h3 className="font-heading font-bold text-[15px] text-[#30251F]">
                            Step-by-Step Prompt Execution Flow
                          </h3>
                          <p className="text-[12px] text-[#7A6459]">
                            How the planned prompt works from user input to output
                          </p>
                        </div>
                      </div>
                      <span className="px-3 py-1 rounded-[8px] bg-[#FFF0E5] text-[#783D28] text-[12px] font-semibold">
                        {executionStepsDraft.length} Steps
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {executionStepsDraft.map((stepText, idx) => (
                        <div
                          key={idx}
                          className="p-3.5 rounded-[14px] bg-[#FFF8F3] border border-[#F0DED2] flex items-start gap-3"
                        >
                          <span className="w-6 h-6 rounded-[6px] bg-[#FFE1D0] text-[#783D28] font-mono text-[12px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                            {idx + 1}
                          </span>
                          <p className="flex-1 text-[13px] text-[#30251F] leading-relaxed">
                            {stepText}
                          </p>
                          {executionStepsDraft.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setExecutionStepsDraft((prev) =>
                                  prev.filter((_, i) => i !== idx)
                                )
                              }
                              className="p-1 text-[#7A6459] hover:text-[#A84436] cursor-pointer shrink-0"
                              title="Remove execution step"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>

                    <form
                      onSubmit={handleAddExecutionStep}
                      className="flex items-center gap-2 pt-1"
                    >
                      <input
                        type="text"
                        value={newStepInput}
                        onChange={(e) => setNewStepInput(e.target.value)}
                        placeholder="Add a step explaining how the prompt should work..."
                        className="flex-1 px-3.5 py-2 rounded-[12px] bg-[#FFF8F3] border border-[#F0DED2] text-[13px] text-[#30251F] placeholder:text-[#7A6459] focus:outline-none focus:border-[#F47F55]"
                      />
                      <button
                        type="submit"
                        disabled={!newStepInput.trim()}
                        className="px-4 py-2 rounded-[12px] bg-[#30251F] hover:bg-[#46372F] disabled:opacity-40 text-[#FFF4EC] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Add Step</span>
                      </button>
                    </form>
                  </div>

                  {/* Interactive Implementation Task Checklist */}
                  <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-5 sm:p-6 shadow-xs space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-[10px] bg-[#FFF0E5] flex items-center justify-center text-[#DF6842]">
                          <ListTodo className="w-4 h-4" />
                        </div>
                        <div>
                          <h3 className="font-heading font-bold text-[15px] text-[#30251F]">
                            Implementation Task Checklist
                          </h3>
                          <p className="text-[12px] text-[#7A6459]">
                            Synced directly with{' '}
                            <code className="font-mono">ARCHITECTURE.md</code>
                          </p>
                        </div>
                      </div>

                      <span className="px-3 py-1 rounded-[8px] bg-[#FFF0E5] text-[#783D28] text-[12px] font-semibold">
                        {completedTasksCount} / {architectureTasks.length}{' '}
                        Completed
                      </span>
                    </div>

                    <div className="space-y-2">
                      {architectureTasks.map((task) => (
                        <div
                          key={task.id}
                          className={`flex items-center justify-between gap-3 p-3 rounded-[14px] border transition-colors ${
                            task.completed
                              ? 'bg-[#FFF8F3]/60 border-[#F0DED2] text-[#7A6459]'
                              : 'bg-[#FFF8F3] border-[#F0DED2] text-[#30251F]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              handleToggleArchitectureTask(task.title)
                            }
                            className="flex-1 flex items-center gap-3 text-left cursor-pointer"
                          >
                            <span
                              className={`w-5 h-5 rounded-[6px] flex items-center justify-center border shrink-0 transition-colors ${
                                task.completed
                                  ? 'bg-[#2E6F4E] border-[#2E6F4E] text-[#FFFFFF]'
                                  : 'bg-[#FFFFFF] border-[#C86D4B]'
                              }`}
                            >
                              {task.completed && (
                                <Check className="w-3.5 h-3.5" />
                              )}
                            </span>
                            <span
                              className={`text-[13px] leading-snug ${
                                task.completed ? 'line-through' : 'font-medium'
                              }`}
                            >
                              {task.title}
                            </span>
                          </button>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className="px-2 py-0.5 rounded-[6px] bg-[#FFFFFF] border border-[#F0DED2] text-[11px] text-[#7A6459] hidden sm:inline">
                              {task.category}
                            </span>
                              {!task.completed && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedMode('Default');
                                  setChatInput(`Implement task: ${task.title}`);
                                  setActiveSection('chat');
                                }}
                                className="px-2.5 py-1 rounded-[8px] bg-[#FFE1D0] hover:bg-[#F47F55] text-[#783D28] hover:text-[#30251F] text-[11px] font-semibold cursor-pointer transition-colors"
                              >
                                Build Task
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                handleDeleteArchitectureTask(task.title)
                              }
                              className="p-1 text-[#7A6459] hover:text-[#A84436] cursor-pointer"
                              title="Remove task"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Add New Architecture Task Form */}
                    <form
                      onSubmit={handleAddArchitectureTask}
                      className="flex items-center gap-2 pt-1"
                    >
                      <input
                        type="text"
                        value={newTaskInput}
                        onChange={(e) => setNewTaskInput(e.target.value)}
                        placeholder="Add an architecture milestone or feature task..."
                        className="flex-1 px-3.5 py-2 rounded-[12px] bg-[#FFF8F3] border border-[#F0DED2] text-[13px] text-[#30251F] placeholder:text-[#7A6459] focus:outline-none focus:border-[#F47F55]"
                      />
                      <button
                        type="submit"
                        disabled={!newTaskInput.trim()}
                        className="px-4 py-2 rounded-[12px] bg-[#30251F] hover:bg-[#46372F] disabled:opacity-40 text-[#FFF4EC] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Add Task</span>
                      </button>
                    </form>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex-1 flex flex-col min-h-0 bg-[#141416] text-[#E4E4E7]">
                <div className="px-4 sm:px-6 py-1.5 bg-[#1C1C21] border-b border-[#27272D] flex items-center justify-between text-[12px] font-mono text-[#A1A1AA]">
                  <span>{'// filepath: ARCHITECTURE.md'}</span>
                  <span>Included in codebase .zip export</span>
                </div>
                <textarea
                  value={architectureFile.content}
                  onChange={(e) => updateArchitectureMarkdown(e.target.value)}
                  spellCheck={false}
                  className="flex-1 w-full px-4 sm:px-6 py-4 bg-[#141416] text-[#E4E4E7] font-mono text-[13px] leading-relaxed focus:outline-none resize-none"
                  aria-label="ARCHITECTURE.md markdown editor"
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* ===================================================================== */}
      {/* 2B. COLLAPSIBLE PREVIEW TIPS TRAY, 4-TILE MORE TRAY & 7-TAB SHEET     */}
      {/* ===================================================================== */}
      <CodeChatStudioSheetAndTray
        activeSection={activeSection}
        previewTipsOpen={previewTipsOpen}
        onClosePreviewTips={() => setPreviewTipsOpen(false)}
        onSelectPreviewTip={(tip) => {
          setChatInput(tip.promptToAdd);
          focusChatComposer('Default');
        }}
        moreTrayOpen={moreTrayOpen}
        onCloseMoreTray={() => setMoreTrayOpen(false)}
        settingsSheetOpen={settingsSidebarOpen}
        activeSettingsTab={settingsActiveTab}
        onOpenSettingsTab={(tab) => {
          setSettingsActiveTab(tab);
          setSettingsSidebarOpen(true);
        }}
        onCloseSettingsSheet={() => setSettingsSidebarOpen(false)}
        onRemixApp={() => {
          handleBuildInstantStarterApp(
            'Remixed Interactive Pebble Studio App with custom analytics and filters'
          );
        }}
        onReloadApp={() => {
          setPreviewKey((k) => k + 1);
          setActiveSection('preview');
        }}
        profiles={profiles}
        activeProfile={activeProfile}
        activeModelId={activeModelId}
        onSelectModelId={(id) => onSelectModelId?.(id)}
        onOpenModelsManager={onOpenModelsManager}
        customSystemInstruction={customSystemInstruction}
        defaultSystemInstruction={DEFAULT_SYSTEM_INSTRUCTION}
        onSaveSystemInstruction={setCustomSystemInstruction}
        selectedStack={selectedStack}
        stackOptions={STACK_OPTIONS}
        onSelectStack={setSelectedStack}
        agentAutonomyMode={agentAutonomyMode}
        onSwitchAgentAutonomyMode={handleSwitchAgentAutonomyMode}
        files={files}
        filesCount={files.length}
        isExportingZip={isExportingZip}
        onDownloadZip={handleDownloadWholeCodebaseZip}
        onTriggerImportZip={() => zipProjectInputRef.current?.click()}
        onImportGitHubFiles={(importedFiles, commitLabel) => {
          syncMergedFilesState(importedFiles, commitLabel);
          setActiveSection('codebase');
        }}
        versionHistory={versionHistory}
        onRestoreVersion={(versionId) => {
          const found = versionHistory.find((v) => v.id === versionId);
          if (found && found.snapshotFiles) {
            syncMergedFilesState(
              found.snapshotFiles,
              `Restored: ${found.promptTitle}`
            );
          }
          setSettingsSidebarOpen(false);
        }}
        onShowNotice={() => {
          setCopiedCodeNotice(true);
          setTimeout(() => setCopiedCodeNotice(false), 1800);
        }}
      />

      {/* ===================================================================== */}
      {/* 3. BOTTOM NAVIGATION BAR: Left Back + Center 4-Section Dock + Right ... */}
      {/* ===================================================================== */}
      <div
        className={`px-4 sm:px-6 pb-3 pt-2 flex items-center justify-between gap-3 shrink-0 transition-colors ${
          isDarkCodebaseActive
            ? 'bg-[#141416] border-t border-[#27272D]'
            : 'bg-[#FFF8F3]'
        }`}
      >
        {/* Bottom-Left Back Arrow Button */}
        <div className="flex items-center min-w-[44px]">
          <button
            type="button"
            onClick={() => onBackToPlayground?.()}
            aria-label="Back to Playground Directory"
            title="Back to All 11 Workspaces"
            className={`w-11 h-11 rounded-[14px] flex items-center justify-center transition-colors cursor-pointer ${
              isDarkCodebaseActive
                ? 'bg-transparent hover:bg-[#232329] text-[#D4D4D8]'
                : 'bg-[#FFFFFF] hover:bg-[#FFF0E5] border border-[#F0DED2] text-[#30251F] shadow-2xs'
            }`}
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
        </div>

        {/* Center 4-Section Concentric Dock (Chat, Preview, Code, Artifacts) */}
        <nav
          aria-label="Chat and Code workspace sections"
          className={`mx-auto inline-flex items-center gap-1 p-1.5 rounded-[20px] transition-colors ${
            isDarkCodebaseActive
              ? 'bg-[#1A1A1F] border border-[#27272D]'
              : 'bg-[#FFFFFF] border border-[#F0DED2] shadow-xs'
          }`}
        >
          {(
            [
              {
                id: 'chat',
                label: 'Chat',
                icon: MessageSquare,
                hasBadge: false,
              },
              {
                id: 'preview',
                label: 'Preview',
                icon: Eye,
                hasBadge: hasPreviewableFiles,
              },
              {
                id: 'codebase',
                label: 'Code',
                icon: Code2,
                hasBadge: files.length > 0,
              },
              {
                id: 'architecture',
                label: 'Artifacts',
                icon: Folder,
                hasBadge: Boolean(existingArchitectureFile),
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const isActive = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSection(tab.id)}
                aria-current={isActive ? 'page' : undefined}
                title={tab.label}
                className={`relative min-h-[42px] px-4 sm:px-5 py-1.5 rounded-[14px] inline-flex items-center gap-2 text-[13px] font-semibold transition-colors cursor-pointer ${
                  isDarkCodebaseActive
                    ? isActive
                      ? 'text-[#FFFFFF]'
                      : 'text-[#A1A1AA] hover:text-[#FFFFFF] hover:bg-[#232329]'
                    : isActive
                    ? 'text-[#30251F]'
                    : 'text-[#7A6459] hover:text-[#30251F] hover:bg-[#FFF8F3]'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="ide-bottom-nav-pill"
                    transition={M3_SPRINGS.expressiveFastSpatial}
                    className={`absolute inset-0 rounded-[14px] ${
                      isDarkCodebaseActive
                        ? 'bg-[#2C2C34] shadow-xs'
                        : 'bg-[#FFE1D0] border border-[#DF6842]/40 shadow-2xs'
                    }`}
                    aria-hidden="true"
                  />
                )}
                <Icon
                  className={`relative z-10 w-4 h-4 ${
                    isDarkCodebaseActive
                      ? isActive
                        ? 'text-[#FFFFFF]'
                        : 'text-[#A1A1AA]'
                      : isActive
                      ? 'text-[#783D28]'
                      : 'text-[#7A6459]'
                  }`}
                />
                <span className="relative z-10 hidden md:inline">{tab.label}</span>
                {tab.hasBadge && !isActive && (
                  <span
                    className="relative z-10 w-1.5 h-1.5 rounded-full bg-[#F47F55]"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom-Right 3-Dot (...) More / Settings Button */}
        <div className="flex items-center justify-end min-w-[44px]">
          <M3RippleButton
            type="button"
            tone={isDarkCodebaseActive ? 'light' : 'warm'}
            onClick={() => setMoreTrayOpen((v) => !v)}
            ariaLabel="Open Studio More Menu and Settings"
            ariaExpanded={moreTrayOpen || settingsSidebarOpen}
            title="More options: Remix, Reload app, Sharing, and Studio Settings"
            className={`w-11 h-11 flex items-center justify-center ${
              isDarkCodebaseActive
                ? moreTrayOpen || settingsSidebarOpen
                  ? 'bg-[#2C2C34] text-[#FFFFFF]'
                  : 'bg-transparent hover:bg-[#232329] text-[#D4D4D8]'
                : moreTrayOpen || settingsSidebarOpen
                ? 'bg-[#30251F] text-[#FFFFFF] border border-[#30251F]'
                : 'bg-[#FFFFFF] hover:bg-[#FCECE1] text-[#30251F] border border-[#EBD6C8] shadow-2xs'
            }`}
          >
            <MoreHorizontal className="w-5 h-5" />
          </M3RippleButton>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* 4. INSTANT CAMERA PHOTO CAPTURE MODAL                                 */}
      {/* ===================================================================== */}
      <AnimatePresence>
        {cameraModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
          >
            <div
              onClick={() => {
                stopCameraStream();
                setCameraModalOpen(false);
              }}
              className="fixed inset-0 bg-[#30251F]/45 backdrop-blur-[3px]"
              aria-hidden="true"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={M3_SPRINGS.expressiveDefaultSpatial}
              role="dialog"
              aria-modal="true"
              aria-label="Take instant photo"
              className="relative z-10 w-full max-w-md rounded-[28px] bg-[#FFF8F3] border border-[#EBD6C8] shadow-[0_24px_64px_rgba(48,37,31,0.22)] overflow-hidden p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-[14px] bg-[#FFE1D0] text-[#783D28] flex items-center justify-center">
                    <Camera className="w-4.5 h-4.5" />
                  </div>
                  <h3 className="font-heading font-extrabold text-[17px] text-[#30251F]">
                    Click Photo Instantly
                  </h3>
                </div>
                <M3RippleButton
                  type="button"
                  tone="warm"
                  onClick={() => {
                    stopCameraStream();
                    setCameraModalOpen(false);
                  }}
                  className="min-w-[44px] min-h-[44px] bg-[#FFFFFF] hover:bg-[#FCECE1] flex items-center justify-center text-[#30251F]"
                  ariaLabel="Close camera modal"
                >
                  <X className="w-4 h-4" />
                </M3RippleButton>
              </div>

              {cameraError ? (
                <div className="p-4 rounded-[20px] bg-[#FFFFFF] border border-[#EBD6C8] text-[13px] text-[#7A6459] space-y-3">
                  <p>{cameraError}</p>
                  <M3RippleButton
                    type="button"
                    tone="dark"
                    onClick={() => {
                      setCameraModalOpen(false);
                      cameraFallbackInputRef.current?.click();
                    }}
                    className="w-full min-h-[44px] py-2.5 px-4 bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] font-semibold text-[13px] inline-flex items-center justify-center gap-2"
                  >
                    <ImageIcon className="w-4 h-4" />
                    <span>Choose Camera / Photo from Device</span>
                  </M3RippleButton>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="relative rounded-[20px] overflow-hidden bg-[#241B17] aspect-video flex items-center justify-center">
                    <video
                      ref={videoRef}
                      autoPlay
                      playsInline
                      muted
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <M3RippleButton
                      type="button"
                      tone="warm"
                      onClick={() => {
                        stopCameraStream();
                        setCameraModalOpen(false);
                        cameraFallbackInputRef.current?.click();
                      }}
                      className="min-h-[44px] px-4 py-2 bg-[#FFFFFF] hover:bg-[#FCECE1] border border-[#EBD6C8] text-[#30251F] text-[13px] font-semibold"
                    >
                      Device Camera Picker
                    </M3RippleButton>
                    <M3RippleButton
                      type="button"
                      tone="dark"
                      onClick={handleSnapInstantPhoto}
                      className="min-h-[44px] px-5 py-2 bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[13px] font-semibold inline-flex items-center gap-1.5 shadow-xs"
                    >
                      <Camera className="w-4 h-4" />
                      <span>Snap Photo</span>
                    </M3RippleButton>
                  </div>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ===================================================================== */}
      {/* 5. GOOGLE DRIVE ATTACHMENT MODAL                                      */}
      {/* ===================================================================== */}
      <AnimatePresence>
        {driveModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
          >
            <div
              onClick={() => setDriveModalOpen(false)}
              className="fixed inset-0 bg-[#30251F]/45 backdrop-blur-[3px]"
              aria-hidden="true"
            />
            <motion.form
              initial={{ opacity: 0, scale: 0.94, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={M3_SPRINGS.expressiveDefaultSpatial}
              onSubmit={handleConfirmDriveAttachment}
              role="dialog"
              aria-modal="true"
              aria-label="Attach from Google Drive"
              className="relative z-10 w-full max-w-md rounded-[28px] bg-[#FFF8F3] border border-[#EBD6C8] shadow-[0_24px_64px_rgba(48,37,31,0.22)] overflow-hidden p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-[14px] bg-[#FFE1D0] text-[#783D28] flex items-center justify-center">
                    <HardDrive className="w-4.5 h-4.5" />
                  </div>
                  <h3 className="font-heading font-extrabold text-[17px] text-[#30251F]">
                    Attach from Google Drive
                  </h3>
                </div>
                <M3RippleButton
                  type="button"
                  tone="warm"
                  onClick={() => setDriveModalOpen(false)}
                  className="min-w-[44px] min-h-[44px] bg-[#FFFFFF] hover:bg-[#FCECE1] flex items-center justify-center text-[#30251F]"
                  ariaLabel="Close Google Drive modal"
                >
                  <X className="w-4 h-4" />
                </M3RippleButton>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-[12px] font-semibold text-[#7A6459] mb-1">
                    Google Drive / Docs / Sheets URL
                  </label>
                  <input
                    type="url"
                    required
                    value={driveUrlInput}
                    onChange={(e) => setDriveUrlInput(e.target.value)}
                    placeholder="https://drive.google.com/file/d/..."
                    className="w-full min-h-[44px] px-4 py-2.5 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] text-[13px] text-[#30251F] focus:outline-none focus:border-[#DF6842]"
                  />
                </div>

                <div>
                  <label className="block text-[12px] font-semibold text-[#7A6459] mb-1">
                    File Label (optional)
                  </label>
                  <input
                    type="text"
                    value={driveTitleInput}
                    onChange={(e) => setDriveTitleInput(e.target.value)}
                    placeholder="e.g., Product_Requirements_Doc.pdf"
                    className="w-full min-h-[44px] px-4 py-2.5 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] text-[13px] text-[#30251F] focus:outline-none focus:border-[#DF6842]"
                  />
                </div>

                <div>
                  <label className="block text-[12px] font-semibold text-[#7A6459] mb-1">
                    Excerpt or Specification Notes (optional)
                  </label>
                  <textarea
                    rows={3}
                    value={driveNotesInput}
                    onChange={(e) => setDriveNotesInput(e.target.value)}
                    placeholder="Paste any key sections or instructions from the Drive file..."
                    className="w-full p-3.5 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] text-[13px] text-[#30251F] focus:outline-none focus:border-[#DF6842] resize-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <M3RippleButton
                  type="button"
                  tone="warm"
                  onClick={() => setDriveModalOpen(false)}
                  className="min-h-[44px] px-4 py-2 bg-[#FFFFFF] hover:bg-[#FCECE1] border border-[#EBD6C8] text-[#30251F] text-[13px] font-semibold"
                >
                  Cancel
                </M3RippleButton>
                <M3RippleButton
                  type="submit"
                  tone="dark"
                  className="min-h-[44px] px-5 py-2 bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[13px] font-semibold shadow-xs"
                >
                  Attach Drive Item
                </M3RippleButton>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
