'use client';

import React, { useState, useMemo, useEffect } from 'react';
import {
  FileText,
  BookOpen,
  Sparkles,
  Download,
  History,
  GitCompare,
  Eye,
  Edit3,
  Upload,
  CheckCircle2,
  AlertCircle,
  RotateCcw,
} from 'lucide-react';
import { UserModelProfile, DecryptedSecretBundle } from '@/lib/types';
import { executeByokChatCompletion } from '@/lib/api-adapters';
import {
  SanitizedMarkdownRenderer,
  sanitizeHtmlStrict,
} from '@/lib/markdown-sanitizer';
import {
  renderMarkdownToSemanticHtml,
  computeLineDiff,
  computeDocumentMetrics,
} from '@/lib/document-export-engine';
import {
  persistWorkspaceArtifactToIndexedDb,
  loadWorkspaceArtifactsFromIndexedDb,
} from '@/lib/indexeddb-manager';
import {
  SkeletonText,
  SkeletonRegion,
} from '@/components/skeletons/SkeletonPrimitives';
import { useDelayedLoading } from '@/components/skeletons/useSkeletonTiming';
import { ensureAiConsent } from '@/lib/ai-consent';
import { ReportFlagButton } from '@/components/ReportContentDialog';
import { AnimatePresence, motion } from 'motion/react';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3SegmentedGroup,
  M3RippleButton,
  M3WavyProgress,
} from '@/components/m3/M3ExpressivePrimitives';

export type DocsTopMode = 'general-docs' | 'technical-docs';
export type CenterCanvasTab = 'editor' | 'preview' | 'diff';

export interface DocVersionSnapshot {
  id: string;
  label: string;
  content: string;
  timestamp: number;
}

const GENERAL_TEMPLATES: Record<string, string> = {
  'Business Proposal': `# Enterprise Partnership & Deployment Proposal\n\n## 1. Executive Summary\nThis proposal outlines a local-first Bring-Your-Own-Key (BYOK) AI workspace deployment designed to eliminate third-party credential exposure while accelerating cross-functional teams.\n\n## 2. Scope & Deliverables\n- **Phase 1**: Browser-encrypted API key vault (PBKDF2 600k + AES-256-GCM).\n- **Phase 2**: 11 specialized creative, analytical, and engineering workspaces.\n\n## 3. Investment & Timeline\n| Milestone | Target Window | Owner |\n| --- | --- | --- |\n| Security Architecture Audit | Week 1–2 | AppSec Lead |\n| Organization Rollout | Week 3–4 | Platform Engineering |`,
  'Executive Report': `# Q4 Executive Operations & Product Brief\n\n## 1. Key Highlights\n- Zero server-side credential storage verified across all 8 security audit gates.\n- Adoption of deterministic data profiling reduced reporting turnaround by 64%.\n\n## 2. Strategic Recommendations\n1. Standardize prompt templates with versioned handoffs.\n2. Expand automated schema validation for quarterly financial exports.`,
  SOP: `# Standard Operating Procedure: Rotating Provider API Keys\n\n## 1. Purpose\nEnsure every team member rotates external AI provider keys (OpenAI, Anthropic, Google Gemini, OpenRouter) every 90 days.\n\n## 2. Step-by-Step Procedure\n1. Open **API Keys & Models** in the Pebble left navigation.\n2. Generate a new scoped key in your provider dashboard.\n3. Encrypt and save with a 12+ character passphrase and verify with **Test Connection**.`,
  'Meeting Notes': `# Product & Security Sync: Weekly Notes\n\n## Attendees\n- Product Design, Frontend Architecture, Application Security\n\n## Decisions Locked\n- Enforce \`sandbox="allow-scripts"\` on all live code preview iframes.\n- Neutralize spreadsheet formula prefixes (\`=\`, \`+\`, \`-\`, \`@\`) on CSV exports.`,
};

const TECHNICAL_TEMPLATES: Record<string, string> = {
  'README.md': `# Pebble BYOK Workspace Engine\n\nA zero-trust, local-first AI workspace supporting custom API keys, 600,000-iteration PBKDF2 AES-256-GCM browser encryption, and 11 specialized studios.\n\n## Quickstart\n\`\`\`bash\nnpm install\nnpm run dev\n\`\`\`\n\n## Security Architecture\n- **Zero Built-in Keys**: No server-side fallback credentials.\n- **Allowlisted Proxy**: Blocks RFC1918 private IPs and cloud metadata endpoints.`,
  'API Reference': `# REST API Reference: Allowlisted BYOK Proxy\n\n## \`POST /api/byok-proxy\`\nForwards header-authenticated requests exclusively to allowlisted provider hosts.\n\n### Request Headers\n| Header | Type | Required | Description |\n| --- | --- | --- | --- |\n| \`Content-Type\` | \`application/json\` | Yes | JSON envelope |\n\n### Example cURL\n\`\`\`bash\ncurl -X POST http://localhost:3000/api/byok-proxy \\\n  -H "Content-Type: application/json" \\\n  -d '{"targetUrl":"https://api.openai.com/v1/models","method":"GET","headers":{"Authorization":"Bearer sk-..."}}'\n\`\`\`\n\n### Status Codes\n| Code | Meaning |\n| --- | --- |\n| \`200 OK\` | Upstream provider response or SSE stream |\n| \`400 Bad Request\` | Blocked API key in URL query string |\n| \`403 Forbidden\` | Host not in allowlist or SSRF private IP blocked |`,
  'Architecture / System Docs': `# System Architecture & Data Flow\n\n## 1. Encryption & Key Lifecycle\n\`\`\`\n[User Passphrase (12+ chars)] + [16-byte Random Salt]\n        │\n        ▼ PBKDF2-SHA256 (600,000 iterations)\n[AES-256-GCM CryptoKey] ──► Encrypts { rawApiKey, customHeadersJson }\n\`\`\`\n\n## 2. Isolation Boundaries\n- **Code Preview**: \`<iframe sandbox="allow-scripts">\` (opaque origin).\n- **Data Profiler**: Deterministic browser math engine separated from LLM narrative.`,
  'Release Notes / Changelog': `# Changelog: v2.0.0 (Phase 2 Deep Workspaces)\n\n## Added\n- **3-Section Chat & Code IDE**: Multi-file explorer, JSZip export, and sandboxed live preview.\n- **Multi-Modal Image & Async Video Studios**: 8-state lifecycle and 2-stage polling queue.\n- **Deterministic Data Analysts Studio**: CSV formula guard and interactive SVG charts.`,
};

export function DocumentsStudioWorkspace({
  activeProfile,
  unlockedSecretsMap,
  initialPromptHandoff,
  onClearPromptHandoff,
  onOpenModelsManager,
}: {
  activeProfile: UserModelProfile | null;
  unlockedSecretsMap: Record<string, DecryptedSecretBundle>;
  initialPromptHandoff?: string | null;
  onClearPromptHandoff?: () => void;
  onOpenModelsManager: () => void;
}) {
  const [topMode, setTopMode] = useState<DocsTopMode>('general-docs');
  const [canvasTab, setCanvasTab] = useState<CenterCanvasTab>('editor');
  const [docTitle, setDocTitle] = useState<string>(
    'Enterprise Partnership & Deployment Proposal'
  );
  const [docContent, setDocContent] = useState<string>(
    GENERAL_TEMPLATES['Business Proposal']
  );

  // Version History & Side-by-Side Diff State
  const [versions, setVersions] = useState<DocVersionSnapshot[]>([
    {
      id: 'v1',
      label: 'v1 · Initial Draft',
      content: GENERAL_TEMPLATES['Business Proposal'],
      timestamp: Date.now() - 120000,
    },
  ]);
  const [compareVersionId, setCompareVersionId] = useState<string>('v1');

  // AI Section Assistant State
  const [customInstruction, setCustomInstruction] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const editorTextareaRef = React.useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (initialPromptHandoff && initialPromptHandoff.trim()) {
      setCustomInstruction(initialPromptHandoff.trim());
      onClearPromptHandoff?.();
    }
  }, [initialPromptHandoff, onClearPromptHandoff]);

  // Hydrate Documents drafts and version snapshots from IndexedDB on workspace open
  const hydratedDocsRef = React.useRef<boolean>(false);
  const [isHydratingDocs, setIsHydratingDocs] = useState(true);
  const showDocPageSkeleton = useDelayedLoading(isHydratingDocs, {
    delayMs: 150,
    minShowMs: 350,
  });

  useEffect(() => {
    let mounted = true;
    loadWorkspaceArtifactsFromIndexedDb('documents')
      .then((records) => {
        if (!mounted) return;
        const draftRecord = records.find(
          (r) => r.id === 'documents_studio_drafts_v1'
        );
        const payload = draftRecord?.payload;
        if (payload) {
          if (typeof payload.docTitle === 'string' && payload.docTitle) {
            setDocTitle(payload.docTitle);
          }
          if (typeof payload.docContent === 'string' && payload.docContent) {
            setDocContent(payload.docContent);
          }
          if (
            Array.isArray(payload.versions) &&
            payload.versions.length > 0
          ) {
            setVersions(payload.versions as DocVersionSnapshot[]);
          }
          if (
            typeof payload.compareVersionId === 'string' &&
            payload.compareVersionId
          ) {
            setCompareVersionId(payload.compareVersionId);
          }
          if (
            payload.topMode === 'general-docs' ||
            payload.topMode === 'technical-docs'
          ) {
            setTopMode(payload.topMode);
          }
        }
        hydratedDocsRef.current = true;
        setIsHydratingDocs(false);
      })
      .catch(() => {
        hydratedDocsRef.current = true;
        if (mounted) setIsHydratingDocs(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Persist Documents drafts and version snapshots to IndexedDB
  useEffect(() => {
    if (!hydratedDocsRef.current) return;
    persistWorkspaceArtifactToIndexedDb({
      id: 'documents_studio_drafts_v1',
      workspaceId: 'documents',
      title: docTitle || 'Untitled Document',
      updatedAt: new Date().toISOString(),
      payload: {
        docTitle,
        docContent,
        versions,
        compareVersionId,
        topMode,
      },
    }).catch(() => {});
  }, [docTitle, docContent, versions, compareVersionId, topMode]);

  const activeSecret = activeProfile
    ? unlockedSecretsMap[activeProfile.id]
    : undefined;

  // Auto-extract H1/H2/H3 Outline Tree from Markdown
  const outlineHeadings = useMemo(() => {
    const lines = docContent.split('\n');
    const items: Array<{ level: number; text: string; lineIndex: number }> = [];
    lines.forEach((line, idx) => {
      const match = /^(#{1,3})\s+(.+)$/.exec(line.trim());
      if (match) {
        items.push({
          level: match[1].length,
          text: match[2].trim(),
          lineIndex: idx,
        });
      }
    });
    return items;
  }, [docContent]);

  const docMetrics = useMemo(() => computeDocumentMetrics(docContent), [docContent]);

  const handleJumpToOutlineHeading = (lineIndex: number) => {
    setCanvasTab('editor');
    const lines = docContent.split('\n');
    let offset = 0;
    for (let i = 0; i < lineIndex && i < lines.length; i++) {
      offset += lines[i].length + 1;
    }
    requestAnimationFrame(() => {
      const el = editorTextareaRef.current;
      if (!el) return;
      el.focus();
      const lineLen = lines[lineIndex]?.length ?? 0;
      el.setSelectionRange(offset, offset + lineLen);
      const approxScroll = Math.max(0, lineIndex * 20 - 60);
      el.scrollTop = approxScroll;
    });
  };

  const handleLoadTemplate = (name: string, content: string) => {
    setDocTitle(name);
    setDocContent(content);
    const snapId = `v_${Date.now()}`;
    setVersions((prev) => [
      {
        id: snapId,
        label: `v${prev.length + 1} · Template: ${name}`,
        content,
        timestamp: Date.now(),
      },
      ...prev,
    ]);
    setCompareVersionId(snapId);
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      const safeContent = file.name.endsWith('.html')
        ? sanitizeHtmlStrict(raw)
        : raw;
      setDocTitle(file.name.replace(/\.[^.]+$/, ''));
      setDocContent(safeContent);
      const snapId = `v_${Date.now()}`;
      setVersions((prev) => [
        {
          id: snapId,
          label: `v${prev.length + 1} · Imported ${file.name}`,
          content: safeContent,
          timestamp: Date.now(),
        },
        ...prev,
      ]);
    };
    reader.readAsText(file);
  };

  const handleRunSectionAction = async (actionLabel: string) => {
    if (!activeProfile || !activeSecret?.rawApiKey) {
      setErrorMsg(
        'Connect and unlock an API key in API Keys & Models to run AI document transformations.'
      );
      return;
    }

    try {
      await ensureAiConsent(activeProfile.provider, activeProfile.endpointUrl);
    } catch (consentErr) {
      setErrorMsg(
        consentErr instanceof Error
          ? consentErr.message
          : 'Document transformation cancelled: AI data-sharing consent was not granted.'
      );
      return;
    }

    setErrorMsg(null);
    setIsGenerating(true);

    try {
      const prompt = `Mode: ${
        topMode === 'technical-docs'
          ? 'Principal Technical Documentation Architect'
          : 'Executive Document Editor'
      }
Action Requested: ${actionLabel}
${customInstruction ? `Additional User Guidance: ${customInstruction}` : ''}

Current Document ("${docTitle}"):
\`\`\`markdown
${docContent}
\`\`\`

Return the complete, updated document in clean Markdown with clear headings, tables, and examples where appropriate.`;

      const res = await executeByokChatCompletion({
        provider: activeProfile.provider,
        apiFormat: activeProfile.apiFormat,
        endpointUrl: activeProfile.endpointUrl,
        modelId: activeProfile.modelId,
        rawApiKey: activeSecret.rawApiKey,
        customHeadersJson: activeSecret.customHeadersJson,
        optionalParamsJson: activeProfile.optionalParamsJson,
        workspaceId: 'documentation',
        systemInstruction:
          'You are a Principal Technical Writer and Document Architect. Output clean, well-structured Markdown.',
        messages: [
          {
            id: `doc_${Date.now()}`,
            role: 'user',
            content: prompt,
            timestamp: Date.now(),
            modelCustomName: activeProfile.customName,
          },
        ],
        creativity: 0.5,
        replyLength: 2500,
      });

      const cleaned = res.content
        .replace(/^```markdown\s*/i, '')
        .replace(/```\s*$/, '')
        .trim();

      // Save current state as snapshot before replacing
      const prevSnapId = `v_${Date.now()}`;
      setVersions((prev) => [
        {
          id: prevSnapId,
          label: `v${prev.length + 1} · ${actionLabel}`,
          content: cleaned,
          timestamp: Date.now(),
        },
        ...prev,
      ]);
      setCompareVersionId(versions[0]?.id || prevSnapId);
      setDocContent(cleaned);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Document transformation failed.'
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const triggerExport = (format: 'md' | 'txt' | 'html' | 'docx') => {
    const safeSlug =
      docTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'pebble-document';

    const safeTitleText = docTitle
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const semanticHtml = renderMarkdownToSemanticHtml(docContent);
    const sanitizedHtmlBody = sanitizeHtmlStrict(semanticHtml);
    const exportStyles = `body{max-width:780px;margin:40px auto;padding:0 20px;font-family:Inter,system-ui,sans-serif;color:#30251F;line-height:1.65;}h1,h2,h3{color:#30251F;margin-top:1.4em;}table{border-collapse:collapse;width:100%;margin:16px 0;}th,td{border:1px solid #E5CFC0;padding:8px 10px;text-align:left;}th{background:#FFF0E5;}pre{background:#FFF8F3;border:1px solid #F0DED2;padding:12px;border-radius:8px;overflow-x:auto;}code{font-family:monospace;background:#FFF0E5;padding:1px 4px;border-radius:4px;}pre code{background:transparent;padding:0;}blockquote{border-left:3px solid #F47F55;margin:12px 0;padding-left:12px;color:#7A6459;}`;

    let blob: Blob;
    let ext = format;

    if (format === 'md') {
      blob = new Blob([docContent], { type: 'text/markdown;charset=utf-8' });
    } else if (format === 'txt') {
      blob = new Blob([docContent], { type: 'text/plain;charset=utf-8' });
    } else if (format === 'html') {
      const fullHtml = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${safeTitleText}</title><style>${exportStyles}</style></head><body>${sanitizedHtmlBody}</body></html>`;
      blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8' });
    } else {
      const wordDoc = `<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'><head><meta charset='utf-8'><title>${safeTitleText}</title><style>${exportStyles}</style></head><body>${sanitizedHtmlBody}</body></html>`;
      blob = new Blob([wordDoc], {
        type: 'application/msword;charset=utf-8',
      });
      ext = 'docx';
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeSlug}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const comparedSnapshot =
    versions.find((v) => v.id === compareVersionId) || versions[0];

  const liveDiff = useMemo(
    () => computeLineDiff(comparedSnapshot?.content || '', docContent),
    [comparedSnapshot?.content, docContent]
  );

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[#FFF8F3] p-5 md:p-6">
      {/* Top Segmented Mode Switcher (Material 3 Expressive) + Export Bar */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-[28px] border border-[#EBD6C8] bg-[#FFFFFF] p-4 sm:p-5 shadow-[0_6px_24px_rgba(48,37,31,0.04)]">
        <div className="flex flex-wrap items-center gap-3.5">
          <M3SegmentedGroup
            size="sm"
            options={[
              { id: 'general-docs', label: 'Documents', icon: <FileText className="h-3.5 w-3.5" /> },
              { id: 'technical-docs', label: 'Technical Docs', icon: <BookOpen className="h-3.5 w-3.5" /> },
            ]}
            value={topMode}
            onChange={(next) => {
              setTopMode(next);
              if (next === 'general-docs') {
                handleLoadTemplate('Business Proposal', GENERAL_TEMPLATES['Business Proposal']);
              } else {
                handleLoadTemplate('API Reference', TECHNICAL_TEMPLATES['API Reference']);
              }
            }}
            layoutGroupId="docs-top-mode-pill"
            ariaLabel="Document studio mode"
          />

          <div>
            <h2 className="font-heading text-[18px] font-extrabold text-[#30251F]">
              {topMode === 'general-docs'
                ? 'Document Studio: Proposals, Reports & Policies'
                : 'Technical Documentation: READMEs, APIs & Architecture'}
            </h2>
            <p className="text-[11px] font-mono text-[#6E584E] tabular-nums">
              {docMetrics.words.toLocaleString()} words · {docMetrics.readingMinutes} min read · {docMetrics.headingCount} sections
            </p>
          </div>
        </div>

        {/* Sanitized Multi-Format Export Bar */}
        <div className="flex flex-wrap items-center gap-1.5">
          <label className="min-h-[44px] flex cursor-pointer items-center gap-1.5 rounded-[12px] border border-[#EBD6C8] bg-[#FFF8F3] px-3.5 py-1.5 text-[12px] font-semibold text-[#30251F] hover:border-[#F47F55] hover:bg-[#FCECE1] transition-colors">
            <Upload className="h-3.5 w-3.5 text-[#DF6842]" />
            Import
            <input
              type="file"
              accept=".md,.txt,.html"
              onChange={handleImportFile}
              className="hidden"
            />
          </label>
          {(['docx', 'md', 'html', 'txt'] as const).map((fmt) => (
            <M3RippleButton
              key={fmt}
              tone="warm"
              onClick={() => triggerExport(fmt)}
              className="min-h-[44px] rounded-[12px] flex items-center gap-1 border border-[#EBD6C8] bg-[#FFFFFF] px-3.5 py-1.5 text-[11px] font-bold uppercase text-[#30251F] hover:border-[#F47F55] hover:bg-[#FFF0E5]"
            >
              <Download className="h-3 w-3 text-[#DF6842]" />
              {fmt}
            </M3RippleButton>
          ))}
          <M3RippleButton
            tone="dark"
            onClick={() => window.print()}
            className="min-h-[44px] rounded-[12px] bg-[#F47F55] px-4 py-1.5 text-[12px] font-bold text-[#30251F] hover:bg-[#EA7348]"
          >
            Print / PDF
          </M3RippleButton>
        </div>
      </div>

      {isGenerating && (
        <div className="mb-4">
          <M3WavyProgress label="Generating document section" />
        </div>
      )}

      {errorMsg && (
        <div className="mb-4 flex items-center justify-between rounded-[14px] border border-[#A84436]/30 bg-[#FBEAE5] px-4 py-3 text-[13px] text-[#A84436]">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          {!activeProfile && (
            <button
              type="button"
              onClick={onOpenModelsManager}
              className="rounded-[10px] bg-[#A84436] px-3 py-1 text-[12px] font-semibold text-[#FFFFFF]"
            >
              Connect Key
            </button>
          )}
        </div>
      )}

      {/* 3-Pane Studio Layout: Left Outline + Center Editor/Preview/Diff + Right AI Section Assistant */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left Pane: Outline Tree & Template Library */}
        <div className="space-y-4 rounded-[28px] border border-[#EBD6C8] bg-[#FFFFFF] p-5 shadow-[0_6px_24px_rgba(48,37,31,0.04)] lg:col-span-3">
          <div>
            <div className="mb-2 text-[11px] font-bold uppercase tracking-[0.07em] text-[#783D28]">
              {topMode === 'general-docs'
                ? 'Document Templates'
                : 'Technical Doc Templates'}
            </div>
            <div className="flex flex-col gap-1.5">
              {Object.entries(
                topMode === 'general-docs'
                  ? GENERAL_TEMPLATES
                  : TECHNICAL_TEMPLATES
              ).map(([name, tpl]) => (
                <M3RippleButton
                  key={name}
                  tone="warm"
                  onClick={() => handleLoadTemplate(name, tpl)}
                  className={`rounded-[12px] px-3.5 py-2 text-left text-[12px] font-semibold transition-colors ${
                    docTitle === name
                      ? 'bg-[#FFE1D0] text-[#783D28]'
                      : 'bg-[#FFF8F3] text-[#30251F] hover:bg-[#FCECE1]'
                  }`}
                >
                  {name}
                </M3RippleButton>
              ))}
            </div>
          </div>

          <div className="border-t border-[#EBD6C8] pt-3">
            <div className="mb-2 text-[11px] font-bold uppercase tracking-[0.07em] text-[#783D28]">
              Live Heading Outline ({outlineHeadings.length})
            </div>
            <div className="max-h-[260px] space-y-1 overflow-y-auto">
              {outlineHeadings.map((h, i) => (
                <button
                  key={`${h.text}_${i}`}
                  type="button"
                  onClick={() => handleJumpToOutlineHeading(h.lineIndex)}
                  style={{ paddingLeft: `${8 + (h.level - 1) * 10}px` }}
                  className="block w-full truncate rounded-[10px] py-1.5 pr-2 text-left text-[12px] text-[#6E584E] hover:bg-[#FCECE1] hover:text-[#30251F] cursor-pointer"
                >
                  {h.level === 1 ? '• ' : '◦ '}
                  {h.text}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Center Pane: Live Document Editor, Paginated Preview & Side-by-Side Diff */}
        <div className="flex flex-col rounded-[28px] border border-[#EBD6C8] bg-[#FFFFFF] p-5 shadow-[0_6px_24px_rgba(48,37,31,0.04)] lg:col-span-6">
          <div className="mb-3 flex flex-col gap-2.5 border-b border-[#EBD6C8] pb-3">
            <input
              type="text"
              value={docTitle}
              onChange={(e) => setDocTitle(e.target.value)}
              aria-label="Document title"
              className="w-full font-heading text-[18px] font-extrabold text-[#30251F] bg-transparent focus:outline-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <M3SegmentedGroup
                size="sm"
                options={[
                  { id: 'editor', label: 'Editor', icon: <Edit3 className="h-3 w-3" /> },
                  { id: 'preview', label: 'Page Preview', icon: <Eye className="h-3 w-3" /> },
                  { id: 'diff', label: 'Compare Diff', icon: <GitCompare className="h-3 w-3" /> },
                ]}
                value={canvasTab}
                onChange={setCanvasTab}
                layoutGroupId="docs-canvas-tab-pill"
                ariaLabel="Document view mode"
              />
              {docContent && (
                <ReportFlagButton
                  workspace="documentation"
                  provider={activeProfile?.provider}
                  model={activeProfile?.modelId}
                  excerpt={docContent}
                  onHideReply={() => {
                    if (versions.length > 1) {
                      setDocContent(versions[1].content);
                    } else {
                      setDocContent('');
                    }
                  }}
                />
              )}
            </div>
          </div>

          <AnimatePresence mode="wait">
            {canvasTab === 'editor' && (
              <motion.div
                key="docs-tab-editor"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={M3_SPRINGS.expressiveFastSpatial}
                className="flex-1 flex flex-col"
              >
                {showDocPageSkeleton ? (
                  <SkeletonRegion
                    label="document draft"
                    className="w-full flex-1 rounded-[16px] border border-[#EBD6C8] bg-[#FFF8F3] p-5 space-y-4"
                  >
                    <SkeletonText lines={5} />
                    <SkeletonText lines={4} />
                  </SkeletonRegion>
                ) : (
                  <textarea
                    ref={editorTextareaRef}
                    rows={18}
                    value={docContent}
                    onChange={(e) => setDocContent(e.target.value)}
                    className="w-full flex-1 rounded-[16px] border border-[#EBD6C8] bg-[#FFF8F3] p-4 font-mono text-[13px] leading-relaxed text-[#30251F] focus:border-[#DF6842] focus:outline-none"
                  />
                )}
              </motion.div>
            )}

            {canvasTab === 'preview' && (
              <motion.div
                key="docs-tab-preview"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={M3_SPRINGS.expressiveFastSpatial}
                className="max-h-[460px] overflow-y-auto rounded-[16px] border border-[#EBD6C8] bg-[#FFF8F3] p-6 shadow-inner"
              >
                <div className="mx-auto max-w-[68ch] rounded-[12px] border border-[#EBD6C8] bg-[#FFFFFF] p-6">
                  <SanitizedMarkdownRenderer content={docContent} />
                </div>
              </motion.div>
            )}

            {canvasTab === 'diff' && (
              <motion.div
                key="docs-tab-diff"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={M3_SPRINGS.expressiveFastSpatial}
                className="rounded-[16px] border border-[#EBD6C8] bg-[#FFF8F3] overflow-hidden"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EBD6C8] bg-[#FFF0E5] px-3.5 py-2 text-[11px]">
                  <span className="font-semibold text-[#783D28]">
                    Comparing against: {comparedSnapshot?.label || 'Previous Version'}
                  </span>
                  <div className="flex items-center gap-2 font-mono font-semibold">
                    <span className="rounded-[6px] bg-[#E6F4EC] px-2 py-0.5 text-[#2E6F4E]">
                      +{liveDiff.addedCount} added
                    </span>
                    <span className="rounded-[6px] bg-[#FBEAE5] px-2 py-0.5 text-[#A84436]">
                      -{liveDiff.removedCount} removed
                    </span>
                  </div>
                </div>
                <div className="max-h-[400px] overflow-y-auto font-mono text-[11px]">
                  {liveDiff.addedCount === 0 && liveDiff.removedCount === 0 ? (
                    <div className="p-4 text-center text-[#7A6459]">
                      No line differences between this snapshot and the current working document.
                    </div>
                  ) : (
                    liveDiff.lines.map((line, idx) => (
                      <div
                        key={idx}
                        className={`flex gap-2 px-3 py-0.5 whitespace-pre-wrap break-words ${
                          line.kind === 'added'
                            ? 'bg-[#E6F4EC] text-[#1E563B]'
                            : line.kind === 'removed'
                              ? 'bg-[#FBEAE5] text-[#8F3529]'
                              : 'text-[#5C493F]'
                        }`}
                      >
                        <span className="w-4 shrink-0 select-none font-bold opacity-75">
                          {line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' '}
                        </span>
                        <span className="flex-1">{line.text || ' '}</span>
                      </div>
                    ))
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Right Pane: AI Section Assistant & Version History */}
        <div className="space-y-4 rounded-[28px] border border-[#F0DED2] bg-[#FFFFFF] p-4 shadow-[0_8px_28px_rgba(48,37,31,0.05)] lg:col-span-3">
          <div>
            <div className="mb-2 flex items-center gap-1.5 text-[13px] font-bold text-[#30251F]">
              <Sparkles className="h-4 w-4 text-[#DF6842]" />
              AI Section Assistant
            </div>
            <textarea
              rows={3}
              value={customInstruction}
              onChange={(e) => setCustomInstruction(e.target.value)}
              placeholder="Optional target section or custom instruction..."
              className="mb-2.5 w-full rounded-[12px] border border-[#F0DED2] bg-[#FFF8F3] p-2.5 text-[12px] text-[#30251F] focus:border-[#F47F55] focus:outline-none"
            />
            <div className="grid grid-cols-1 gap-1.5">
              {[
                'Rewrite & Improve Clarity',
                'Make Concise & Executive-Ready',
                'Expand with Code / Examples',
                'Add OpenAPI / Status Table',
                'Audit for Edge Cases & Risks',
              ].map((action) => (
                <M3RippleButton
                  key={action}
                  type="button"
                  tone="warm"
                  morph="pill"
                  disabled={isGenerating}
                  onClick={() => handleRunSectionAction(action)}
                  className="min-h-[44px] flex items-center justify-between rounded-[12px] border border-[#EBD6C8] bg-[#FFF0E5] px-4 py-2 text-left text-[12px] font-semibold text-[#783D28] transition-colors hover:bg-[#FFE1D0] disabled:opacity-50"
                >
                  <span>{action}</span>
                  <Sparkles className="h-3 w-3 shrink-0 text-[#DF6842]" />
                </M3RippleButton>
              ))}
            </div>
          </div>

          <div className="border-t border-[#EBD6C8] pt-3">
            <div className="mb-2 flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wider text-[#7A6459]">
              <History className="h-3.5 w-3.5 text-[#DF6842]" />
              Version History ({versions.length})
            </div>
            <div className="max-h-[210px] space-y-1.5 overflow-y-auto">
              {versions.map((v) => (
                <div
                  key={v.id}
                  className="flex items-center justify-between rounded-[12px] border border-[#EBD6C8] bg-[#FFF8F3] px-3 py-2 text-[11px]"
                >
                  <div className="truncate pr-2">
                    <div className="truncate font-semibold text-[#30251F]">
                      {v.label}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <M3RippleButton
                      type="button"
                      tone="warm"
                      morph="pill"
                      onClick={() => {
                        setCompareVersionId(v.id);
                        setCanvasTab('diff');
                      }}
                      className="rounded-[8px] bg-[#FFE1D0] px-2.5 py-1 text-[10px] font-semibold text-[#783D28] hover:bg-[#F47F55]/35"
                    >
                      Diff
                    </M3RippleButton>
                    <M3RippleButton
                      type="button"
                      tone="warm"
                      morph="pill"
                      onClick={() => setDocContent(v.content)}
                      title="Restore this version"
                      ariaLabel={`Restore ${v.label}`}
                      className="rounded-[8px] border border-[#EBD6C8] bg-[#FFFFFF] p-1.5 text-[#7A6459] hover:text-[#30251F] hover:bg-[#FCECE1]"
                    >
                      <RotateCcw className="h-3 w-3" />
                    </M3RippleButton>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
