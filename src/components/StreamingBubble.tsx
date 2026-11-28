'use client';

import React, { useEffect } from 'react';
import { Square } from 'lucide-react';
import { UserModelProfile } from '@/lib/types';
import { ModelGeometricAvatar } from './PebbleBrand';
import { StreamingMarkdownRenderer } from '@/lib/markdown-sanitizer';
import { useStreamStore } from '@/lib/stream-store';
import {
  SkeletonText,
  SkeletonRegion,
} from './skeletons/SkeletonPrimitives';
import { useLoadingTimeout } from './skeletons/useSkeletonTiming';
import { ActionableErrorCard } from './ActionableErrorCard';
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
  const isWaitingForFirstToken =
    (snapshot.isStreaming || !displayText) &&
    !snapshot.hasReceivedFirstToken &&
    !displayText;

  const { isTimedOut, resetTimeout } = useLoadingTimeout(
    isWaitingForFirstToken,
    12000
  );

  useEffect(() => {
    if (displayText) {
      onContentTick?.();
    }
  }, [displayText, onContentTick]);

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

      <div className="flex-1 min-w-0 rounded-[24px] rounded-bl-[8px] px-5 py-4 bg-[#FFF0E5] border border-[#EBD6C8] space-y-3 shadow-[0_2px_12px_rgba(48,37,31,0.05)]">
        {/* Material 3 Expressive Wavy Progress Indicator */}
        {!isTimedOut && (
          <M3WavyProgress
            label={`Streaming response from ${activeProfile?.customName || 'model'}`}
          />
        )}

        {displayText ? (
          <StreamingMarkdownRenderer content={displayText} />
        ) : isTimedOut && onRetry && onOpenModelsManager ? (
          <ActionableErrorCard
            rawErrorMessage="Timed out waiting for first token (> 12 seconds). You can keep waiting, retry the request, or switch models."
            modelCustomName={activeProfile?.customName || 'Active Model'}
            modelId={activeProfile?.modelId}
            availableProfiles={availableProfiles}
            activeProfileId={activeProfile?.id}
            onRetry={() => {
              resetTimeout();
              onStopGenerating();
              onRetry();
            }}
            onOpenModelsManager={onOpenModelsManager}
            onSwitchModel={onSwitchModel || onSelectActiveModel}
          />
        ) : (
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

        <div className="pt-2.5 border-t border-[#EBD6C8] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-mono text-[12px] text-[#7A6459] tabular-nums">
            <span>
              {snapshot.firstTokenMs !== null
                ? `first token ${snapshot.firstTokenMs} ms · streaming…`
                : 'Waiting for first token…'}
            </span>
          </div>

          <M3RippleButton
            tone="warm"
            onClick={onStopGenerating}
            className="min-h-[44px] px-4 py-1.5 bg-[#FBEAE5] hover:bg-[#f5d8cf] text-[#A84436] text-[13px] font-semibold inline-flex items-center gap-1.5"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span>Stop Generation</span>
          </M3RippleButton>
        </div>
      </div>
    </motion.div>
  );
}
