'use client';

import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  PanelLeft,
  History,
  ChevronDown,
  Paperclip,
  ArrowUp,
  Square,
  KeyRound,
  Layers,
  Lock,
  AlertCircle,
  X,
  Info,
  ExternalLink,
  Image as ImageIcon,
  Music,
  FileText,
  Shuffle,
  Check,
  Plus,
} from 'lucide-react';
import { ActionableErrorCard } from './ActionableErrorCard';
import {
  UserModelProfile,
  ChatThread,
  ChatMessage,
  ChatAttachment,
  WorkspaceId,
  PLAYGROUND_WORKSPACES,
  PROVIDER_PRESETS,
  DecryptedSecretBundle,
  ThinkingLevel,
} from '@/lib/types';
import {
  PebbleBrandLogo,
  ModelGeometricAvatar,
} from './PebbleBrand';
import { SanitizedMarkdownRenderer } from '@/lib/markdown-sanitizer';
import { decryptSecretBundle } from '@/lib/crypto-vault';
import { StreamingBubble } from './StreamingBubble';
import { useStreamStore } from '@/lib/stream-store';
import { ReportFlagButton } from './ReportContentDialog';
import { isLocalhostEndpoint } from '@/lib/ai-consent';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3RippleButton,
  M3RippleLayer,
  M3ExpressiveShapeBadge,
  useM3Ripple,
} from './m3/M3ExpressivePrimitives';

const MAX_TEXT_ATTACHMENT_CHARS = 10000;

const MemoizedChatMessageBubble = React.memo(
  function MemoizedChatMessageBubble({
    msg,
    workspaceId,
    activeProfile,
    profiles,
    onRetryLastTurn,
    onOpenModelsManager,
    onSelectActiveModel,
    onHideAssistantMessage,
  }: {
    msg: ChatMessage;
    workspaceId: WorkspaceId;
    activeProfile: UserModelProfile | null;
    profiles: UserModelProfile[];
    onRetryLastTurn: () => void;
    onOpenModelsManager: () => void;
    onSelectActiveModel: (id: string) => void;
    onHideAssistantMessage?: (msgId: string) => void;
  }) {
    if (msg.role === 'user') {
      return (
        <motion.div
          initial={{ opacity: 0, y: 10, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={M3_SPRINGS.expressiveDefaultSpatial}
          className="pebble-chat-bubble-row flex flex-col items-end space-y-1"
        >
          <div className="max-w-[85%] sm:max-w-[78%] rounded-[24px] rounded-br-[8px] px-5 py-3.5 bg-[#A9532F] text-[#FFFFFF] text-[15px] leading-relaxed shadow-[0_4px_14px_rgba(169,83,47,0.18)] break-words">
            {msg.attachments && msg.attachments.length > 0 && (
              <div className="mb-2 space-y-2">
                {msg.attachments.map((att, idx) => {
                  const isImage = att.mimeType.startsWith('image/');
                  const isAudio = att.mimeType.startsWith('audio/');
                  return (
                    <div key={idx}>
                      {isImage && att.dataBase64 && (
                        /* eslint-disable-next-line @next/next/no-img-element -- In-memory client-side data URI attachment */
                        <img
                          src={`data:${att.mimeType};base64,${att.dataBase64}`}
                          alt={att.name}
                          className="max-h-48 max-w-full rounded-[10px] object-cover border border-white/20 mb-1"
                        />
                      )}
                      {isAudio && att.dataBase64 && (
                        <audio
                          controls
                          src={`data:${att.mimeType};base64,${att.dataBase64}`}
                          className="w-full max-w-xs mb-1"
                        />
                      )}
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[10px] bg-[#30251F]/30 text-[12px] font-mono">
                        {isImage ? (
                          <ImageIcon className="w-3.5 h-3.5" />
                        ) : isAudio ? (
                          <Music className="w-3.5 h-3.5" />
                        ) : (
                          <FileText className="w-3.5 h-3.5" />
                        )}
                        <span>{att.name}</span>
                        {att.isTruncated && (
                          <span className="text-[#FFE1D0]">(truncated)</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {!msg.attachments && msg.attachmentName && (
              <div className="mb-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[10px] bg-[#30251F]/25 text-[12px] font-mono">
                <Paperclip className="w-3.5 h-3.5" />
                <span>{msg.attachmentName}</span>
                {msg.attachmentTruncated && (
                  <span className="text-[#FFE1D0]">(truncated)</span>
                )}
              </div>
            )}

            <div className="whitespace-pre-wrap">{msg.content}</div>
          </div>
          <span className="font-mono text-[11px] text-[#7A6459] px-1">
            {new Date(msg.timestamp).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </span>
        </motion.div>
      );
    }

    if (msg.isError) {
      return (
        <motion.div
          initial={{ opacity: 0, y: 10, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={M3_SPRINGS.expressiveDefaultSpatial}
          className="pebble-chat-bubble-row flex items-start gap-3 max-w-[92%] sm:max-w-[85%]"
        >
          <ModelGeometricAvatar
            provider={msg.provider || activeProfile?.provider || 'custom'}
            isActive={false}
            size={32}
          />
          <div className="flex-1 min-w-0">
            <ActionableErrorCard
              rawErrorMessage={msg.content}
              modelCustomName={msg.modelCustomName}
              modelId={activeProfile?.modelId}
              availableProfiles={profiles}
              activeProfileId={activeProfile?.id}
              onRetry={onRetryLastTurn}
              onOpenModelsManager={onOpenModelsManager}
              onSwitchModel={onSelectActiveModel}
            />
          </div>
        </motion.div>
      );
    }

    if (msg.isReportedHidden) {
      return (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={M3_SPRINGS.expressiveFastSpatial}
          className="pebble-chat-bubble-row flex items-center gap-2.5 max-w-[92%] sm:max-w-[85%] px-4 py-2.5 rounded-[18px] bg-[#FFF0E5]/70 border border-[#EBD6C8] text-[13px] text-[#7A6459] italic"
        >
          <span>
            This response was reported and hidden (excluded from conversation history).
          </span>
        </motion.div>
      );
    }

    return (
      <motion.div
        initial={{ opacity: 0, y: 10, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={M3_SPRINGS.expressiveDefaultSpatial}
        className="pebble-chat-bubble-row flex items-start gap-3 max-w-[95%] sm:max-w-[88%]"
      >
        <div className="mt-1">
          <ModelGeometricAvatar
            provider={msg.provider || activeProfile?.provider || 'gemini'}
            isActive={false}
            size={32}
          />
        </div>
        <div className="flex-1 min-w-0 rounded-[24px] rounded-bl-[8px] px-5 py-4 bg-[#FFF0E5] border border-[#EBD6C8] space-y-3">
          <SanitizedMarkdownRenderer content={msg.content} />

          {msg.groundingCitations && msg.groundingCitations.length > 0 && (
            <div className="pt-2 border-t border-[#F0DED2] space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#783D28]">
                Grounding Citations &amp; Sources
              </div>
              <div className="flex flex-wrap gap-2">
                {msg.groundingCitations
                  .filter((c) => typeof c?.url === 'string' && /^https?:\/\//i.test(c.url.trim()))
                  .map((c, idx) => (
                    <a
                      key={idx}
                      href={c.url.trim()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[10px] bg-[#FFFFFF] border border-[#F0DED2] text-[12px] text-[#30251F] hover:bg-[#FFE1D0] transition-colors shadow-2xs"
                    >
                      <ExternalLink className="w-3 h-3 text-[#DF6842]" />
                      <span className="truncate max-w-[200px]">{c.title}</span>
                    </a>
                  ))}
              </div>
            </div>
          )}

          <div className="pt-2.5 border-t border-[#F0DED2] flex flex-wrap items-center justify-between gap-2 text-[12px] font-mono text-[#7A6459]">
            <div className="flex items-center gap-2 flex-wrap">
              <span>{msg.modelCustomName}</span>
              {msg.isFallback && (
                <span className="px-2 py-0.5 rounded-[8px] bg-[#FFE1D0] text-[#783D28] font-sans text-[11px] font-medium flex items-center gap-1">
                  <Shuffle className="w-3 h-3 text-[#783D28]" />
                  <span>
                    Fallback from {msg.fallbackFromModelName || 'Primary'}
                  </span>
                </span>
              )}
              {msg.isPartialStopped && (
                <span className="px-2 py-0.5 rounded-[8px] bg-[#FFE1D0] text-[#783D28] font-sans text-[11px] font-medium">
                  [Interrupted by user]
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {typeof msg.firstTokenMs === 'number' && (
                <span className="text-[#783D28]">
                  first token {msg.firstTokenMs} ms
                </span>
              )}
              {typeof msg.responseTimeMs === 'number' && (
                <span>{msg.responseTimeMs} ms</span>
              )}
              <ReportFlagButton
                workspaceId={workspaceId}
                provider={msg.provider || activeProfile?.provider || 'unknown'}
                modelId={activeProfile?.modelId || msg.modelCustomName || 'unknown'}
                excerptText={msg.content}
                onHideReply={() => onHideAssistantMessage?.(msg.id)}
              />
            </div>
          </div>
        </div>
      </motion.div>
    );
  },
  (prev, next) =>
    prev.msg.id === next.msg.id &&
    prev.msg.content === next.msg.content &&
    prev.msg.isError === next.msg.isError &&
    prev.msg.isReportedHidden === next.msg.isReportedHidden &&
    prev.msg.firstTokenMs === next.msg.firstTokenMs &&
    prev.msg.responseTimeMs === next.msg.responseTimeMs &&
    prev.activeProfile?.id === next.activeProfile?.id &&
    prev.profiles.length === next.profiles.length
);

export function ChatWorkspaceView({
  activeWorkspaceId,
  currentThread,
  workspaceThreads,
  profiles,
  activeModelId,
  unlockedSecretsMap,
  isGenerating,
  streamingPreviewText,
  thinkingLevel = 'medium',
  onChangeThinkingLevel,
  onSendMessage,
  onStopGenerating,
  onRetryLastTurn,
  onSelectActiveModel,
  onUnlockSecretInMemory,
  onOpenModelsManager,
  onOpenPlayground,
  onToggleSidePanel,
  onSelectThread,
  onStartNewThread,
  onHideAssistantMessage,
}: {
  activeWorkspaceId: WorkspaceId;
  currentThread: ChatThread;
  workspaceThreads: ChatThread[];
  profiles: UserModelProfile[];
  activeModelId: string | null;
  unlockedSecretsMap: Record<string, DecryptedSecretBundle>;
  isGenerating: boolean;
  streamingPreviewText: string;
  thinkingLevel?: ThinkingLevel;
  onChangeThinkingLevel?: (level: ThinkingLevel) => void;
  onSendMessage: (
    text: string,
    attachments?: ChatAttachment[],
    attachmentName?: string,
    attachmentTruncated?: boolean
  ) => void;
  onStopGenerating: () => void;
  onRetryLastTurn: () => void;
  onSelectActiveModel: (id: string) => void;
  onUnlockSecretInMemory: (
    id: string,
    secretBundle: DecryptedSecretBundle
  ) => void;
  onOpenModelsManager: () => void;
  onOpenPlayground: () => void;
  onToggleSidePanel: () => void;
  onSelectThread: (threadId: string) => void;
  onStartNewThread: () => void;
  onHideAssistantMessage?: (msgId: string) => void;
}) {
  const [inputText, setInputText] = useState('');
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
  const [thinkingDropdownOpen, setThinkingDropdownOpen] = useState(false);
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const [securityDisclosureOpen, setSecurityDisclosureOpen] = useState(false);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  // Inline Passphrase Prompt if active model is encrypted & locked
  const [passphraseInput, setPassphraseInput] = useState('');
  const [passphraseError, setPassphraseError] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [isNearBottom, setIsNearBottom] = useState(true);
  const isNearBottomRef = useRef(true);
  const scrollRafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const modelDropdownRef = useRef<HTMLDivElement>(null);

  const streamSnapshot = useStreamStore();
  const isStreamActiveOrGenerating =
    isGenerating || streamSnapshot.isStreaming;

  const handleScrollStreamContainer = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distFromBottom <= 180;
    isNearBottomRef.current = near;
    setIsNearBottom(near);
  };

  const scrollToLatestNow = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    isNearBottomRef.current = true;
    setIsNearBottom(true);
  };

  useEffect(() => {
    if (!modelDropdownOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (
        modelDropdownRef.current &&
        !modelDropdownRef.current.contains(e.target as Node)
      ) {
        setModelDropdownOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setModelDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [modelDropdownOpen]);

  const activeProfile =
    profiles.find((p) => p.id === activeModelId) || profiles[0] || null;
  const isActiveModelUnlocked = activeProfile
    ? activeProfile.storageMode === 'local_unencrypted' ||
      (activeProfile.storageMode === 'server_vault' &&
        Boolean(activeProfile.connectionId)) ||
      isLocalhostEndpoint(activeProfile.endpointUrl) ||
      Boolean(unlockedSecretsMap[activeProfile.id]?.rawApiKey)
    : false;

  const workspaceMeta =
    activeWorkspaceId === 'default'
      ? null
      : PLAYGROUND_WORKSPACES.find((w) => w.id === activeWorkspaceId) || null;

  useEffect(() => {
    if (currentThread.messages.length === 0 && !isStreamActiveOrGenerating) {
      const el = scrollContainerRef.current;
      if (el) el.scrollTop = 0;
      isNearBottomRef.current = true;
      setIsNearBottom(true);
      return;
    }
    if (!isNearBottomRef.current) return;
    if (scrollRafRef.current !== null) {
      cancelAnimationFrame(scrollRafRef.current);
    }
    const snapToBottom = () => {
      const el = scrollContainerRef.current;
      if (el && isNearBottomRef.current) {
        el.scrollTop = el.scrollHeight;
        setIsNearBottom(true);
      }
    };
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      snapToBottom();
    });
    const settleTimer = window.setTimeout(snapToBottom, 160);
    return () => {
      window.clearTimeout(settleTimer);
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, [
    currentThread.messages.length,
    isStreamActiveOrGenerating,
    streamSnapshot.text.length,
  ]);

  const handleTextareaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInputText(e.target.value);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(
        textareaRef.current.scrollHeight,
        180
      )}px`;
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setAttachmentError(null);
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    for (const file of files) {
      try {
        const isImage = file.type.startsWith('image/');
        const isAudio = file.type.startsWith('audio/');
        const isPdf = file.type === 'application/pdf' || file.name.endsWith('.pdf');

        if (isImage || isAudio || isPdf) {
          // Read binary as data URL
          const reader = new FileReader();
          const base64Data = await new Promise<string>((resolve, reject) => {
            reader.onload = () => {
              const result = String(reader.result || '');
              const base64 = result.includes(',') ? result.split(',')[1] : result;
              resolve(base64);
            };
            reader.onerror = () => reject(new Error('Failed to read file'));
            reader.readAsDataURL(file);
          });

          setAttachments((prev) => [
            ...prev,
            {
              name: file.name,
              mimeType: file.type || (isPdf ? 'application/pdf' : 'application/octet-stream'),
              sizeBytes: file.size,
              dataBase64: base64Data,
            },
          ]);
        } else {
          // Read as UTF-8 text/document
          const textReader = new FileReader();
          const fullText = await new Promise<string>((resolve, reject) => {
            textReader.onload = () => resolve(String(textReader.result || ''));
            textReader.onerror = () => reject(new Error('Failed to read text file'));
            textReader.readAsText(file);
          });

          const isTruncated = fullText.length > MAX_TEXT_ATTACHMENT_CHARS;
          setAttachments((prev) => [
            ...prev,
            {
              name: file.name,
              mimeType: file.type || 'text/plain',
              sizeBytes: file.size,
              textContent: fullText.slice(0, MAX_TEXT_ATTACHMENT_CHARS),
              isTruncated,
            },
          ]);
        }
      } catch (err) {
        setAttachmentError(`Could not attach "${file.name}": ${err instanceof Error ? err.message : 'Unknown error'}`);
      }
    }

    e.target.value = '';
  };

  const removeAttachment = (index: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const handleFormSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isGenerating) return;

    const trimmed = inputText.trim();
    if (!trimmed && attachments.length === 0) return;

    isNearBottomRef.current = true;
    setIsNearBottom(true);
    onSendMessage(
      trimmed,
      attachments,
      attachments[0]?.name,
      attachments.some((a) => a.isTruncated)
    );
    setInputText('');
    setAttachments([]);
    setAttachmentError(null);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
    requestAnimationFrame(() => scrollToLatestNow());
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      handleFormSubmit();
    }
  };

  const handleQuickUnlockActiveModel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProfile || !activeProfile.encryptedKey) return;
    setPassphraseError(null);
    try {
      const decrypted = await decryptSecretBundle(
        activeProfile.encryptedKey,
        passphraseInput
      );
      onUnlockSecretInMemory(activeProfile.id, decrypted);
      setPassphraseInput('');
    } catch {
      setPassphraseError('Invalid passphrase. Could not unlock AES-GCM key.');
    }
  };

  const thinkingLevelLabels: Record<
    ThinkingLevel,
    { label: string; description: string }
  > = {
    low: {
      label: 'Low',
      description: 'Fastest, concise answers',
    },
    medium: {
      label: 'Medium',
      description: 'Balanced reasoning & speed',
    },
    high: {
      label: 'High',
      description: 'Deep step-by-step analysis',
    },
  };

  return (
    <div className="flex-1 flex flex-col h-full min-w-0 bg-[#FFF8F3] relative overflow-hidden">
      {/* Top App Bar (Material 3 Expressive) */}
      <header className="px-4 sm:px-6 py-3 bg-[#FFF8F3]/95 border-b border-[#EBD6C8] flex items-center justify-between gap-3 shrink-0 z-20">
        {/* Left: Side panel toggle + Unified Model Selector & Thinking Level Dropdown */}
        <div className="flex items-center gap-2.5 min-w-0">
          <M3RippleButton
            tone="warm"
            onClick={onToggleSidePanel}
            className="w-11 h-11 bg-[#FCECE1] hover:bg-[#FFE1D0] flex items-center justify-center text-[#30251F] shrink-0"
            ariaLabel="Toggle side navigation panel"
          >
            <PanelLeft className="w-5 h-5" />
          </M3RippleButton>

          {/* Unified Model Selector Dropdown with Nested Thinking Level */}
          <div className="relative" ref={modelDropdownRef}>
            <M3RippleButton
              tone="warm"
              onClick={() => setModelDropdownOpen((v) => !v)}
              ariaExpanded={modelDropdownOpen}
              ariaHasPopup="menu"
              className="min-h-[44px] px-4 py-2 bg-[#FFFFFF] border border-[#EBD6C8] hover:border-[#F47F55] hover:bg-[#FFF0E5]/60 flex items-center gap-2.5 text-left shadow-[0_2px_8px_rgba(48,37,31,0.03)]"
            >
              {activeProfile ? (
                <div className="flex items-center gap-2 min-w-0">
                  <ModelGeometricAvatar
                    provider={activeProfile.provider}
                    isActive
                    size={24}
                  />
                  <div className="flex items-baseline gap-1.5 min-w-0">
                    <span className="font-heading font-bold text-[15px] sm:text-[16px] text-[#30251F] truncate max-w-[140px] sm:max-w-[200px]">
                      {activeProfile.customName}
                    </span>
                    <span className="text-[13px] font-medium text-[#6E584E] truncate hidden xs:inline max-w-[110px]">
                      {thinkingLevelLabels[thinkingLevel].label}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <PebbleBrandLogo size={24} />
                  <span className="font-heading font-bold text-[15px] sm:text-[16px] text-[#30251F]">
                    Model
                  </span>
                  <span className="text-[13px] font-medium text-[#6E584E]">
                    {thinkingLevelLabels[thinkingLevel].label}
                  </span>
                </div>
              )}
              <ChevronDown
                className={`w-4 h-4 text-[#783D28] shrink-0 transition-transform duration-200 ${
                  modelDropdownOpen ? 'rotate-180 text-[#DF6842]' : ''
                }`}
              />
            </M3RippleButton>

            {/* Dropdown Popover Menu (outer 24px - 8px p-2 = 16px items; nested well 16px - 6px p-1.5 = 10px items) */}
            <AnimatePresence>
              {modelDropdownOpen && (
                <motion.div
                  key="model-selector-popover"
                  initial={{ opacity: 0, y: -8, scale: 0.92 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.94 }}
                  transition={M3_SPRINGS.expressiveFastSpatial}
                  role="menu"
                  aria-label="Model selector and thinking level"
                  className="absolute left-0 top-[calc(100%+8px)] z-40 w-72 sm:w-80 rounded-[24px] bg-[#FFFFFF] border border-[#EBD6C8] shadow-[0_18px_44px_rgba(48,37,31,0.16)] p-2 overflow-hidden origin-top-left"
                >
                  {/* Section 1: Saved Models List */}
                  <div className="max-h-64 overflow-y-auto space-y-0.5">
                    {profiles.length > 0 ? (
                      profiles.map((prof) => {
                        const isCurrent = activeProfile?.id === prof.id;
                        return (
                          <button
                            key={prof.id}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              onSelectActiveModel(prof.id);
                              setModelDropdownOpen(false);
                            }}
                            className={`w-full min-h-[44px] text-left px-3.5 py-2.5 rounded-[16px] flex items-center gap-3 transition-colors cursor-pointer ${
                              isCurrent
                                ? 'bg-[#FFF0E5] text-[#30251F]'
                                : 'hover:bg-[#FFF8F3] text-[#30251F]'
                            }`}
                          >
                            <span className="w-5 h-5 flex items-center justify-center shrink-0">
                              {isCurrent && (
                                <Check className="w-4 h-4 text-[#DF6842]" />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="font-heading font-bold text-[15px] text-[#30251F] truncate">
                                {prof.customName}
                              </div>
                              <div className="text-[12px] text-[#7A6459] truncate">
                                {PROVIDER_PRESETS[prof.provider].label} ·{' '}
                                <span className="font-mono">{prof.modelId}</span>
                              </div>
                            </div>
                          </button>
                        );
                      })
                    ) : (
                      <div className="px-4 py-3 text-[13px] text-[#7A6459]">
                        No API key models connected yet.
                      </div>
                    )}

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setModelDropdownOpen(false);
                        onOpenModelsManager();
                      }}
                      className="w-full min-h-[44px] text-left px-3.5 py-2.5 rounded-[16px] flex items-center gap-3 text-[13px] font-semibold text-[#783D28] hover:bg-[#FFF0E5] transition-colors cursor-pointer"
                    >
                      <span className="w-5 h-5 flex items-center justify-center shrink-0">
                        <Plus className="w-4 h-4 text-[#DF6842]" />
                      </span>
                      <span>
                        {profiles.length > 0
                          ? 'Manage or Add Models'
                          : 'Connect API Key Model'}
                      </span>
                    </button>
                  </div>

                  {/* Divider */}
                  <div className="my-1.5 border-t border-[#F0DED2]" />

                  {/* Section 2: Nested Thinking Level Dropdown with Smooth Height */}
                  <div>
                    <button
                      type="button"
                      onClick={() => setThinkingDropdownOpen((v) => !v)}
                      aria-expanded={thinkingDropdownOpen}
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-[16px] hover:bg-[#FFF8F3] flex items-center justify-between text-left transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-3">
                        <span className="w-5 h-5 shrink-0" />
                        <span className="font-heading font-semibold text-[15px] text-[#30251F]">
                          Thinking level
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#783D28]">
                        <span>{thinkingLevelLabels[thinkingLevel].label}</span>
                        <ChevronDown
                          className={`w-4 h-4 text-[#7A6459] transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                            thinkingDropdownOpen ? 'rotate-180 text-[#DF6842]' : ''
                          }`}
                        />
                      </div>
                    </button>

                    <div
                      className="pebble-disclosure-grid"
                      data-open={thinkingDropdownOpen ? 'true' : 'false'}
                    >
                      <div className="pebble-disclosure-inner">
                        <div className="mt-1 pt-1 border-t border-[#F0DED2] space-y-0.5 bg-[#FFF8F3]/60 rounded-[16px] p-1.5">
                          {(['low', 'medium', 'high'] as ThinkingLevel[]).map(
                            (lvl) => {
                              const isSelected = thinkingLevel === lvl;
                              const info = thinkingLevelLabels[lvl];
                              return (
                                <button
                                  key={lvl}
                                  type="button"
                                  role="menuitemradio"
                                  aria-checked={isSelected}
                                  onClick={() => {
                                    onChangeThinkingLevel?.(lvl);
                                  }}
                                  className={`w-full min-h-[44px] text-left px-3 py-2 rounded-[10px] flex items-center gap-3 transition-colors cursor-pointer ${
                                    isSelected
                                      ? 'bg-[#FFE1D0] text-[#30251F]'
                                      : 'hover:bg-[#FFF0E5] text-[#30251F]'
                                  }`}
                                >
                                  <span className="w-5 h-5 flex items-center justify-center shrink-0">
                                    {isSelected && (
                                      <Check className="w-4 h-4 text-[#783D28]" />
                                    )}
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <div className="font-heading font-semibold text-[14px] text-[#30251F]">
                                      {info.label}
                                    </div>
                                    <div className="text-[12px] text-[#7A6459]">
                                      {info.description}
                                    </div>
                                  </div>
                                </button>
                              );
                            }
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Right: History & Connect API Key Action */}
        <div className="flex items-center gap-2">
          <M3RippleButton
            tone="warm"
            onClick={() => setHistoryDrawerOpen((v) => !v)}
            className="min-h-[44px] px-4 py-2 rounded-[12px] bg-[#FFFFFF] border border-[#EBD6C8] hover:bg-[#FFE1D0] text-[#783D28] hover:text-[#30251F] inline-flex items-center gap-1.5 text-[13px] font-semibold shrink-0"
            title="Conversation History"
          >
            <History className="w-4 h-4" />
            <span className="hidden md:inline">History</span>
          </M3RippleButton>

          {!activeProfile && (
            <M3RippleButton
              tone="dark"
              onClick={onOpenModelsManager}
              className="min-h-[44px] px-4 py-2 rounded-[12px] bg-[#F47F55] hover:bg-[#EA7348] text-[#30251F] text-[14px] font-bold inline-flex items-center gap-2 shadow-[0_3px_10px_rgba(244,127,85,0.24)]"
            >
              <KeyRound className="w-4 h-4" />
              <span className="hidden sm:inline">Connect API Key</span>
            </M3RippleButton>
          )}
        </div>
      </header>

      {/* Slide-Over Conversation History Drawer (outer 28px - 16px p-4 = 12px children) */}
      <AnimatePresence>
        {historyDrawerOpen && (
          <motion.div
            key="chat-history-drawer"
            initial={{ opacity: 0, y: -10, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.94 }}
            transition={M3_SPRINGS.expressiveFastSpatial}
            className="absolute right-4 top-16 z-30 w-80 max-w-[calc(100vw-2rem)] rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] shadow-[0_16px_42px_rgba(48,37,31,0.14)] p-4 space-y-3 origin-top-right"
          >
            <div className="flex items-center justify-between border-b border-[#F0DED2] pb-2.5">
              <span className="font-heading font-bold text-[15px] text-[#30251F]">
                {workspaceMeta ? `${workspaceMeta.title} Threads` : 'Chat History'}
              </span>
              <button
                type="button"
                onClick={() => setHistoryDrawerOpen(false)}
                aria-label="Close chat history drawer"
                className="min-w-[40px] min-h-[40px] w-10 h-10 rounded-[12px] flex items-center justify-center text-[#7A6459] hover:bg-[#FFF0E5] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[12px] text-[#7A6459] bg-[#FFF8F3] p-2.5 rounded-[12px] border border-[#F0DED2]">
              Note: While API keys are encrypted with AES-256-GCM, conversation history is saved in browser storage for quick browsing.
            </p>
            <div className="max-h-64 overflow-y-auto space-y-1.5">
              {workspaceThreads.length === 0 ? (
                <div className="py-5 px-2 text-center text-[12px] text-[#7A6459]">
                  No saved conversations yet. Send a message to start a chat history.
                </div>
              ) : (
                workspaceThreads.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      onSelectThread(t.id);
                      setHistoryDrawerOpen(false);
                    }}
                    className={`w-full min-h-[44px] text-left px-3 py-2.5 rounded-[12px] text-[13px] flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      t.id === currentThread.id
                        ? 'bg-[#FFE1D0] text-[#783D28] font-semibold'
                        : 'hover:bg-[#FFF8F3] text-[#30251F]'
                    }`}
                  >
                    <span className="truncate">{t.title}</span>
                    <span className="font-mono text-[11px] text-[#7A6459] shrink-0">
                      {t.messages.length} msg
                    </span>
                  </button>
                ))
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                onStartNewThread();
                setHistoryDrawerOpen(false);
              }}
              className="w-full min-h-[44px] py-2 rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[13px] font-semibold cursor-pointer"
            >
              + Start Fresh Thread
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Conversation Stream */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScrollStreamContainer}
        className="relative flex-1 overflow-y-auto px-4 sm:px-6 py-6"
      >
        <div className="max-w-3xl mx-auto space-y-6 pb-14">
          {/* Dedicated Info Pill for Local / Custom Endpoints */}
          {Boolean(
            activeProfile &&
              (activeProfile.provider === 'custom' ||
                isLocalhostEndpoint(activeProfile.endpointUrl))
          ) && (
            <div
              role="note"
              className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#FFF0E5] border border-[#F0DED2] text-[#7A6459] text-[13px] font-medium shadow-xs"
            >
              <Info className="w-3.5 h-3.5 text-[#DF6842] shrink-0" />
              <span>
                {isLocalhostEndpoint(activeProfile?.endpointUrl)
                  ? 'Local endpoint (localhost / 127.0.0.1): data stays on your device or local network (no external AI consent prompt required)'
                  : 'Workspace specialization is limited for local/custom endpoints'}
              </span>
            </div>
          )}

          {/* Zero-Key Empty State Onboarding Card (outer 28px - 16px = 12px..14px children) */}
          {profiles.length === 0 ? (
            <motion.div
              initial={{ opacity: 0, y: 14, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={M3_SPRINGS.expressiveDefaultSpatial}
              className="my-4 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-6 sm:p-8 text-center space-y-6 shadow-[0_8px_32px_rgba(48,37,31,0.05)]"
            >
              <M3ExpressiveShapeBadge
                isActive
                className="w-16 h-16 rounded-[14px] bg-[#FFE1D0] mx-auto shadow-[0_4px_14px_rgba(244,127,85,0.2)]"
              >
                <PebbleBrandLogo size={38} />
              </M3ExpressiveShapeBadge>
              <div className="space-y-2.5 max-w-xl mx-auto">
                <div className="text-[12px] font-semibold uppercase tracking-[0.09em] text-[#783D28]">
                  Local-First BYOK Studio · Zero Server Storage
                </div>
                <h1 className="font-heading font-extrabold text-[26px] sm:text-[32px] text-[#30251F] leading-[1.12] tracking-tight text-balance">
                  Use your favorite AI models with your own API keys.
                </h1>
                <p className="text-[15px] leading-relaxed text-[#6E584E]">
                  Your keys are encrypted on your device with AES-256-GCM, and you choose exactly where your data goes.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-1">
                <M3RippleButton
                  tone="dark"
                  onClick={onOpenModelsManager}
                  className="w-full sm:w-auto min-h-[48px] px-6 py-3 rounded-[14px] bg-[#F47F55] hover:bg-[#EA7348] text-[#30251F] font-bold text-[14px] inline-flex items-center justify-center gap-2 shadow-[0_4px_14px_rgba(244,127,85,0.26)]"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>Connect Your First API Key</span>
                </M3RippleButton>
                <M3RippleButton
                  tone="warm"
                  onClick={onOpenPlayground}
                  className="w-full sm:w-auto min-h-[48px] px-6 py-3 rounded-[14px] bg-[#FCECE1] hover:bg-[#FFE1D0] text-[#783D28] font-bold text-[14px] inline-flex items-center justify-center gap-2"
                >
                  <Layers className="w-4 h-4" />
                  <span>Explore Playground (11 Workspaces)</span>
                </M3RippleButton>
              </div>

              <details
                open={securityDisclosureOpen}
                className="max-w-xl mx-auto text-left rounded-[16px] bg-[#FFF8F3] border border-[#EBD6C8] px-5 py-2 text-[13px] text-[#5C4A40] transition-colors hover:border-[#DF6842]/50"
              >
                <summary
                  onClick={(e) => {
                    e.preventDefault();
                    setSecurityDisclosureOpen((v) => !v);
                  }}
                  aria-expanded={securityDisclosureOpen}
                  className="min-h-[44px] font-heading font-bold text-[13px] text-[#30251F] cursor-pointer select-none list-none flex items-center justify-between gap-2"
                >
                  <span>How security works</span>
                  <ChevronDown
                    className={`w-4 h-4 text-[#783D28] shrink-0 transition-transform duration-250 ease-[cubic-bezier(0.34,1.48,0.64,1)] ${
                      securityDisclosureOpen ? 'rotate-180 text-[#DF6842]' : ''
                    }`}
                  />
                </summary>
                <div
                  className="pebble-disclosure-grid"
                  data-open={securityDisclosureOpen ? 'true' : 'false'}
                >
                  <div className="pebble-disclosure-inner">
                    <ul className="pt-1.5 pb-2.5 space-y-1.5 list-disc pl-5 leading-relaxed border-t border-[#EBD6C8] mt-1">
                      <li>
                        <strong>Device-side key encryption:</strong> Saved API keys and custom HTTP headers are encrypted in your browser using AES-256-GCM with a key derived via PBKDF2-SHA256 (600,000 iterations) from your 12+ character Vault Passphrase.
                      </li>
                      <li>
                        <strong>15-minute auto-lock &amp; RAM-only mode:</strong> Unlocked keys reside only in volatile browser memory and automatically lock after 15 minutes of inactivity. You can also choose RAM-Only Session Mode so nothing is written to disk.
                      </li>
                      <li>
                        <strong>What is and isn&apos;t encrypted on your device:</strong> API keys and custom headers are encrypted in the local vault; local chat history and workspace artifacts are stored unencrypted in your browser&apos;s IndexedDB for instant browsing unless you lock or export an encrypted backup.
                      </li>
                      <li>
                        <strong>Optional zero-knowledge cloud sync:</strong> Cloud sync is off by default. If you opt in, chats are encrypted on your device with a separate sync passphrase before upload.
                      </li>
                    </ul>
                  </div>
                </div>
              </details>
            </motion.div>
          ) : activeProfile && !isActiveModelUnlocked ? (
            /* Vault Locked Banner if active model is encrypted and not unlocked in memory (outer 28px - 16px = 12px inner) */
            <motion.form
              initial={{ opacity: 0, y: 10, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={M3_SPRINGS.expressiveDefaultSpatial}
              onSubmit={handleQuickUnlockActiveModel}
              className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-5 space-y-4 shadow-[0_6px_22px_rgba(48,37,31,0.05)]"
            >
              <div className="flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-[12px] bg-[#FFE1D0] flex items-center justify-center shrink-0">
                  <Lock className="w-5 h-5 text-[#783D28]" />
                </div>
                <div className="space-y-1">
                  <h3 className="font-heading font-bold text-[16px] text-[#30251F]">
                    Vault Locked · Unlock &ldquo;{activeProfile.customName}&rdquo;
                  </h3>
                  <p className="text-[13px] text-[#7A6459]">
                    Your API key and custom headers are encrypted with AES-256-GCM. Enter your 12+ character Vault Passphrase to unlock them in memory for this session.
                  </p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="password"
                  value={passphraseInput}
                  onChange={(e) => setPassphraseInput(e.target.value)}
                  placeholder="Enter Vault Passphrase (12+ chars)..."
                  className="flex-1 min-h-[44px] px-4 py-2 rounded-[12px] bg-[#FFF8F3] border border-[#E5CFC0] text-[14px] text-[#30251F] focus:outline-none focus:ring-2 focus:ring-[#DF6842]"
                />
                <M3RippleButton
                  type="submit"
                  tone="dark"
                  morph="pill"
                  className="min-h-[44px] px-6 py-2.5 rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[14px] font-semibold cursor-pointer"
                >
                  Unlock Key
                </M3RippleButton>
              </div>
              {passphraseError && (
                <p className="text-[13px] text-[#A84436]">{passphraseError}</p>
              )}
            </motion.form>
          ) : null}

          {/* Workspace Starter Prompt Cards (outer 28px - 16px p-4 = 12px inner rows) */}
          {currentThread.messages.length === 0 && (
            <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-4 sm:p-5 space-y-4 shadow-[0_4px_20px_rgba(48,37,31,0.03)]">
              <div className="flex items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <h2 className="font-heading font-extrabold text-[18px] text-[#30251F]">
                    {workspaceMeta
                      ? `${workspaceMeta.title} Workspace`
                      : 'Start a New Conversation'}
                  </h2>
                  <p className="text-[13px] text-[#6E584E]">
                    {workspaceMeta
                      ? workspaceMeta.description
                      : 'Select a starter prompt below or compose your own message.'}
                  </p>
                </div>
                {workspaceMeta && (
                  <span className="text-[12px] font-semibold text-[#783D28] shrink-0">
                    {workspaceMeta.specialtyBadge}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2.5 pt-1">
                {(workspaceMeta
                  ? workspaceMeta.starterPrompts
                  : [
                      'Summarize the architectural advantages of client-side Web Crypto key storage',
                      'Compare functional vs object-oriented state machines in TypeScript with code',
                      'Draft a structured product launch checklist with milestones and owners',
                    ]
                ).map((promptText, idx) => (
                  <ExpressiveStarterPromptButton
                    key={idx}
                    idx={idx}
                    promptText={promptText}
                    onSelect={() => {
                      setInputText(promptText);
                      textareaRef.current?.focus();
                    }}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Conversation Messages Stream (Memoized per bubble) */}
          {currentThread.messages.map((msg: ChatMessage) => (
            <MemoizedChatMessageBubble
              key={msg.id}
              msg={msg}
              workspaceId={activeWorkspaceId}
              activeProfile={activeProfile}
              profiles={profiles}
              onRetryLastTurn={onRetryLastTurn}
              onOpenModelsManager={onOpenModelsManager}
              onSelectActiveModel={onSelectActiveModel}
              onHideAssistantMessage={onHideAssistantMessage}
            />
          ))}

          {/* Live Streaming Assistant Bubble + Stop Action (Isolated via useStreamStore) */}
          {isStreamActiveOrGenerating && (
            <StreamingBubble
              activeProfile={activeProfile}
              availableProfiles={profiles}
              fallbackPreviewText={streamingPreviewText}
              onStopGenerating={onStopGenerating}
              onRetry={onRetryLastTurn}
              onOpenModelsManager={onOpenModelsManager}
              onSwitchModel={onSelectActiveModel}
            />
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Jump to latest pill when user intentionally scrolled away from bottom */}
        {!isNearBottom &&
          (currentThread.messages.length > 0 || isStreamActiveOrGenerating) && (
            <div className="sticky bottom-2 flex justify-end pr-1 pointer-events-none z-10">
              <button
                type="button"
                onClick={scrollToLatestNow}
                aria-label="Jump to latest message"
                className="pointer-events-auto min-h-[40px] px-3.5 py-1.5 rounded-full bg-[#30251F]/92 hover:bg-[#43342C] text-[#FFF8F3] text-[12px] font-semibold shadow-[0_6px_20px_rgba(48,37,31,0.22)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <ChevronDown className="w-3.5 h-3.5 text-[#F47F55]" />
                <span>Latest</span>
              </button>
            </div>
          )}
      </div>

      {/* Fixed Bottom Composer */}
      <div className="px-4 sm:px-6 pb-4 pt-2 bg-[#FFF8F3] shrink-0">
        <div className="max-w-3xl mx-auto space-y-2">
          {/* Attachment Error Banner */}
          {attachmentError && (
            <div className="p-2.5 rounded-[12px] bg-[#FBEAE5] border border-[#A84436]/25 text-[#A84436] text-[13px] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{attachmentError}</span>
              </div>
              <button
                type="button"
                onClick={() => setAttachmentError(null)}
                aria-label="Dismiss attachment error"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center hover:bg-[#A84436]/10 rounded cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Attached Files Chips */}
          {attachments.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {attachments.map((att, idx) => (
                <div
                  key={idx}
                  className="inline-flex items-center gap-2 px-3 py-1 rounded-[12px] bg-[#FFF0E5] border border-[#F0DED2] text-[13px] text-[#783D28]"
                >
                  {att.mimeType.startsWith('image/') ? (
                    <ImageIcon className="w-3.5 h-3.5 text-[#DF6842]" />
                  ) : att.mimeType.startsWith('audio/') ? (
                    <Music className="w-3.5 h-3.5 text-[#DF6842]" />
                  ) : (
                    <FileText className="w-3.5 h-3.5 text-[#DF6842]" />
                  )}
                  <span className="font-mono truncate max-w-[200px]">{att.name}</span>
                  {att.isTruncated && (
                    <span className="text-[11px] text-[#A84436] font-semibold">(truncated)</span>
                  )}
                  <button
                    type="button"
                    onClick={() => removeAttachment(idx)}
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#7A6459] hover:text-[#30251F] cursor-pointer"
                    aria-label={`Remove ${att.name}`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <form
            onSubmit={handleFormSubmit}
            className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] focus-within:border-[#DF6842] focus-within:ring-4 focus-within:ring-[#F47F55]/18 p-2.5 flex items-end gap-2 shadow-[0_8px_28px_rgba(48,37,31,0.06)] transition-all"
          >
            {/* Multi-modal Attachment Input (Images, Audio, PDF, Text) */}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,audio/*,application/pdf,.txt,.md,.json,.csv,.ts,.tsx,.js,.py,.html,.css,.yml,.yaml,.xml,.sql"
              onChange={handleFileChange}
              className="hidden"
            />
            {/* Concentric corner button: outer 28px - 10px (p-2.5) = 18px */}
            <M3RippleButton
              tone="warm"
              onClick={() => fileInputRef.current?.click()}
              className="w-11 h-11 rounded-[18px] flex items-center justify-center text-[#783D28] hover:text-[#30251F] hover:bg-[#FCECE1] shrink-0"
              title="Attach Images (PNG/JPG), Audio (WAV/MP3), PDF, or Text/Code documents"
              ariaLabel="Attach multimodal file"
            >
              <Paperclip className="w-5 h-5" />
            </M3RippleButton>

            <textarea
              ref={textareaRef}
              rows={1}
              enterKeyHint="enter"
              value={inputText}
              onChange={handleTextareaChange}
              onKeyDown={handleKeyDown}
              placeholder={
                activeProfile
                  ? `Ask ${activeProfile.customName} anything (multimodal images, audio & docs supported)...`
                  : 'Connect an API key model first or type a prompt...'
              }
              className="flex-1 max-h-40 py-2.5 px-1.5 bg-transparent text-[15px] text-[#30251F] placeholder:text-[#7A6459] focus:outline-none resize-none leading-relaxed"
            />

            {isGenerating ? (
              <M3RippleButton
                tone="warm"
                onClick={onStopGenerating}
                className="w-11 h-11 rounded-[18px] bg-[#FBEAE5] hover:bg-[#f5d8cf] text-[#A84436] flex items-center justify-center shrink-0"
                ariaLabel="Stop generation"
                title="Stop Generation"
              >
                <Square className="w-4 h-4 fill-current" />
              </M3RippleButton>
            ) : (
              <M3RippleButton
                type="submit"
                morph="fab"
                tone="dark"
                disabled={isGenerating || (!inputText.trim() && attachments.length === 0)}
                className="w-11 h-11 rounded-[18px] bg-[#F47F55] hover:bg-[#EA7348] disabled:bg-[#F3E6DE] disabled:text-[#7A6459] text-[#30251F] flex items-center justify-center shrink-0 shadow-[0_3px_10px_rgba(244,127,85,0.28)] disabled:shadow-none"
                ariaLabel="Send message"
              >
                <ArrowUp className="w-5 h-5 stroke-[2.5]" />
              </M3RippleButton>
            )}
          </form>

          {/* Subtle Unencrypted History Notice */}
          <div className="flex items-center justify-center gap-1.5 text-[11px] text-[#6E584E] px-2">
            <Info className="w-3 h-3 shrink-0" />
            <span>
              API keys &amp; custom headers are AES-256-GCM encrypted; local chat history is saved unencrypted in browser storage.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function ExpressiveStarterPromptButton({
  idx,
  promptText,
  onSelect,
}: {
  idx: number;
  promptText: string;
  onSelect: () => void;
}) {
  const { ripples, triggerRipple } = useM3Ripple();
  // Concentric radius: outer card 28px - 16px (p-4) = 12px
  return (
    <motion.button
      type="button"
      initial={{ opacity: 0, y: 10, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{
        ...M3_SPRINGS.expressiveDefaultSpatial,
        delay: idx * 0.045,
      }}
      whileHover={{ y: -2, scale: 1.005 }}
      whileTap={{ scale: 0.985 }}
      onPointerDown={triggerRipple}
      onClick={onSelect}
      className="relative overflow-hidden group text-left px-4 py-3.5 rounded-[12px] bg-[#FFF8F3] hover:bg-[#FCECE1] hover:border-[#DF6842] border border-[#EBD6C8] text-[14px] text-[#30251F] cursor-pointer flex items-center justify-between gap-3 transition-colors"
    >
      <M3RippleLayer ripples={ripples} tone="warm" />
      <span className="relative z-10">{promptText}</span>
      <span className="relative z-10 text-[12px] font-bold text-[#A9532F] shrink-0 group-hover:translate-x-0.5 transition-transform">
        Use →
      </span>
    </motion.button>
  );
}
