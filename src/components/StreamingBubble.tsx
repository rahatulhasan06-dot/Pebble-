'use client';

import React, { useEffect, useState } from 'react';
import { Square, Clock, RefreshCw, Settings2, Brain } from 'lucide-react';
import { UserModelProfile } from '@/lib/types';
import { ModelGeometricAvatar } from './PebbleBrand';
import { StreamingMarkdownRenderer } from '@/lib/markdown-sanitizer';
import { useStreamStore } from '@/lib/stream-store';
import {
  SkeletonText,
  SkeletonRegion,
} from './skeletons/SkeletonPrimitives';
import { useLoadingTimeout } from './skeletons/useSkeletonTiming';
import { motion } from 'motion/react';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3WavyProgress,
  M3RippleButton,
} from './m3/M3ExpressivePrimitives';

export interface StreamingBubbleProps {
  activeProfile: UserModelProfile | null;
  availableProfiles?: UserModelProfile[];
  fallbackPreviewText?: string;
  onStopGenerating: () => void;
  onRetry?: () => void;
  onOpenModelsManager?: () => void;
  onSelectActiveModel?: (id: string) => void;
  onSwitchModel?: (id: string) => void;
  onContentTick?: () => void;
}

/**
 * Isolated component that subscribes to `streamStore` via `useSyncExternalStore`.
 * Only `<StreamingBubble />` re-renders on token ticks (~80ms); the sidebar, header,
 * composer, and completed message bubbles do not re-render.
 */
export function StreamingBubble({
  activeProfile,
  availableProfiles = [],
  fallbackPreviewText = '',
  onStopGenerating,
  onRetry,
  onOpenModelsManager,
  onSelectActiveModel,
  onSwitchModel,
  onContentTick,
}: StreamingBubbleProps) {
  const snapshot = useStreamStore();
  const displayText = snapshot.text || fallbackPreviewText;
  const reasoningText = snapshot.reasoningText || '';
  const isWaitingForFirstToken =
    (snapshot.isStreaming || !displayText) &&
    !snapshot.hasReceivedFirstToken &&
    !displayText;

  // Show a calm slow-response notice after 30s without falsely declaring the active stream "Request Failed"
  const { isTimedOut: isSlowResponse, resetTimeout } = useLoadingTimeout(
    isWaitingForFirstToken && !reasoningText,
    30000
  );

  const [waitingSeconds, setWaitingSeconds] = useState(0);

  useEffect(() => {
    if (!isWaitingForFirstToken) {
      setWaitingSeconds(0);
      return;
    }
    const startedAt = Date.now();
    setWaitingSeconds(0);
    const interval = setInterval(() => {
      setWaitingSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => clearInterval(interval);
  }, [isWaitingForFirstToken]);

  useEffect(() => {
    if (displayText || reasoningText) {
      onContentTick?.();
    }
  }, [displayText, reasoningText, onContentTick]);

  const switchHandler = onSwitchModel || onSelectActiveModel;
  const otherProfiles = availableProfiles.filter(
    (p) => p.id !== activeProfile?.id
  );
  const modelIdHasSpaces = Boolean(
    activeProfile?.modelId && /\s/.test(activeProfile.modelId.trim())
  );

  return (
    <motion.div
      initial={{ opacity: 0, y: 10, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={M3_SPRINGS.expressiveDefaultSpatial}
      className="flex items-start gap-3 max-w-[95%] sm:max-w-[88%]"
    >
      <div className="mt-1">
        <ModelGeometricAvatar
          provider={activeProfile?.provider || 'gemini'}
          isActive
          size={34}
        />
      </div>

      <div className="flex-1 min-w-0 rounded-[24px] rounded-bl-[8px] px-5 py-4 bg-[#FFF0E5] border border-[#EBD6C8] space-y-3 shadow-[0_2px_12px_rgba(48,37,31,0.05)] overflow-hidden">
        {/* Material 3 Expressive Wavy Progress Indicator */}
        <M3WavyProgress
          label={`Streaming response from ${activeProfile?.customName || 'model'}`}
        />

        {reasoningText && (
          <details
            open={!displayText}
            className="rounded-[12px] bg-[#FFFFFF]/80 border border-[#E5CFC0] px-3.5 py-2.5 text-[13px] text-[#5C4A40]"
          >
            <summary className="cursor-pointer select-none font-semibold text-[#783D28] flex items-center gap-2 list-none">
              <Brain className="w-4 h-4 text-[#DF6842] shrink-0" />
              <span>
                {displayText
                  ? 'Model reasoning'
                  : `Thinking… (${reasoningText.length.toLocaleString()} chars)`}
              </span>
            </summary>
            <div className="mt-2 pt-2 border-t border-[#F0DED2] max-h-40 overflow-y-auto whitespace-pre-wrap font-mono text-[12px] leading-relaxed text-[#6E584E]">
              {reasoningText}
            </div>
          </details>
        )}

        {displayText ? (
          <StreamingMarkdownRenderer content={displayText} />
        ) : (
          <div className="space-y-3">
            {!reasoningText && (
              <SkeletonRegion
                label={`response from ${activeProfile?.customName || 'model'}`}
                className="space-y-2.5 py-1"
              >
                <div className="text-[13px] font-semibold text-[#783D28] mb-1">
                  {activeProfile?.customName || 'Model'} is composing response…
                </div>
                <SkeletonText
                  lines={3}
                  tone="warm"
                  widths={['w-[88%]', 'w-[74%]', 'w-[56%]']}
                />
              </SkeletonRegion>
            )}

            {isSlowResponse && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-[12px] bg-[#FFFFFF] border border-[#E5CFC0] p-3 space-y-2.5 overflow-hidden"
              >
                <div className="flex items-start gap-2.5">
                  <Clock className="w-4 h-4 text-[#DF6842] shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1 space-y-1 text-[13px] leading-relaxed text-[#5C4A40]">
                    <p className="font-semibold text-[#30251F]">
                      Still waiting for first token ({waitingSeconds}s)
                    </p>
                    <p>
                      {snapshot.statusMessage
                        ? `${snapshot.statusMessage} Reasoning models or busy endpoints can take 30–60s before streaming begins.`
                        : 'The request is still running. Reasoning models or busy endpoints can take 30–60s before streaming begins.'}
                    </p>
                    {modelIdHasSpaces && activeProfile?.modelId && (
                      <p className="text-[#783D28] font-medium break-words">
                        Tip: Model ID{' '}
                        <span className="font-mono">
                          {activeProfile.modelId}
                        </span>{' '}
                        contains spaces — most APIs expect an exact slug (e.g.{' '}
                        <span className="font-mono">gemini-2.5-flash</span>).
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {onRetry && (
                    <button
                      type="button"
                      onClick={() => {
                        resetTimeout();
                        onStopGenerating();
                        onRetry();
                      }}
                      className="min-h-[40px] px-3.5 py-1.5 rounded-[8px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry</span>
                    </button>
                  )}

                  {otherProfiles.length > 0 && switchHandler && (
                    <select
                      aria-label="Switch to another saved model"
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value) {
                          onStopGenerating();
                          switchHandler(e.target.value);
                        }
                      }}
                      className="min-h-[40px] w-full sm:w-auto max-w-full min-w-0 truncate px-3 py-1.5 rounded-[8px] bg-[#FFF8F3] border border-[#E5CFC0] text-[12px] font-semibold text-[#30251F] cursor-pointer"
                    >
                      <option value="" disabled>
                        Switch model…
                      </option>
                      {otherProfiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.customName} ({p.modelId})
                        </option>
                      ))}
                    </select>
                  )}

                  {onOpenModelsManager && (
                    <button
                      type="button"
                      onClick={onOpenModelsManager}
                      className="min-h-[40px] px-3 py-1.5 rounded-[8px] text-[12px] font-semibold text-[#783D28] hover:bg-[#FFF0E5] inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                    >
                      <Settings2 className="w-3.5 h-3.5" />
                      <span>Model Settings</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="pt-2.5 border-t border-[#EBD6C8] flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex items-center gap-2 font-mono text-[12px] text-[#7A6459] tabular-nums">
            <span className="truncate">
              {snapshot.firstTokenMs !== null
                ? `first token ${snapshot.firstTokenMs} ms · streaming…`
                : reasoningText
                ? `Thinking… (${waitingSeconds}s)`
                : snapshot.statusMessage
                ? `${snapshot.statusMessage}${waitingSeconds > 0 ? ` (${waitingSeconds}s)` : ''}`
                : waitingSeconds > 0
                ? `Waiting for first token… (${waitingSeconds}s)`
                : 'Waiting for first token…'}
            </span>
          </div>

          <M3RippleButton
            tone="warm"
            onClick={onStopGenerating}
            className="min-h-[40px] px-3.5 py-1.5 rounded-[10px] bg-[#FBEAE5] hover:bg-[#f5d8cf] text-[#A84436] text-[13px] font-semibold inline-flex items-center gap-1.5 shrink-0"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span>Stop Generation</span>
          </M3RippleButton>
        </div>
      </div>
    </motion.div>
  );
}
