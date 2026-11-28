'use client';

import React, { useState, useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  RotateCcw,
  KeyRound,
  Layers,
  Clock,
  ChevronDown,
} from 'lucide-react';
import { UserModelProfile } from '@/lib/types';
import { sanitizeErrorMessage, SanitizedErrorInfo } from '@/lib/phase3-error-interceptor';
import { M3_SPRINGS } from '@/lib/m3-motion';
import { M3RippleButton } from '@/components/m3/M3ExpressivePrimitives';

export function ActionableErrorCard({
  rawErrorMessage,
  modelCustomName,
  modelId,
  availableProfiles = [],
  activeProfileId,
  onRetry,
  onOpenModelsManager,
  onSwitchModel,
}: {
  rawErrorMessage: string;
  modelCustomName: string;
  modelId?: string;
  availableProfiles?: UserModelProfile[];
  activeProfileId?: string;
  onRetry: () => void;
  onOpenModelsManager: () => void;
  onSwitchModel?: (newProfileId: string) => void;
}) {
  const errorInfo: SanitizedErrorInfo = sanitizeErrorMessage(rawErrorMessage);
  const isRateLimit =
    errorInfo.category === 'rate_limit' ||
    errorInfo.category === 'rate_limit_429';
  const isUnauthorized =
    errorInfo.category === 'unauthorized' ||
    errorInfo.category === 'auth_invalid_key';

  const parsedRetryAfterSec = React.useMemo(() => {
    const match =
      rawErrorMessage.match(/Retry-After:\s*(\d+)s?/i) ||
      rawErrorMessage.match(/Try again in\s*(\d+)\s*s/i) ||
      rawErrorMessage.match(/wait\s*(\d+)\s*s/i);
    if (match && Number.isFinite(Number(match[1])) && Number(match[1]) > 0) {
      return Number(match[1]);
    }
    return 20;
  }, [rawErrorMessage]);

  const [countdown, setCountdown] = useState<number>(
    isRateLimit ? parsedRetryAfterSec : 0
  );
  const [showSwitchDropdown, setShowSwitchDropdown] = useState(false);

  useEffect(() => {
    if (!isRateLimit) return;
    setCountdown(parsedRetryAfterSec);
    const interval = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [isRateLimit, parsedRetryAfterSec, rawErrorMessage]);

  const otherProfiles = availableProfiles.filter((p) => p.id !== activeProfileId);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={M3_SPRINGS.expressiveDefaultSpatial}
      className="w-full rounded-[24px] p-4 sm:p-5 bg-[#FBEAE5] border border-[#A84436]/25 text-[#A84436] space-y-3 shadow-xs"
    >
      {/* Error Header & Sanitized Message */}
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-[14px] bg-[#FFFFFF]/80 border border-[#A84436]/20 flex items-center justify-center shrink-0 mt-0.5">
          <AlertCircle className="w-4.5 h-4.5 text-[#A84436]" />
        </div>
        <div className="space-y-1.5 min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="font-heading font-bold text-[15px] tracking-[-0.01em]">
              {isUnauthorized && 'Authentication Error · Key Rejected'}
              {isRateLimit && 'Rate Limit / Quota Exceeded (HTTP 429)'}
              {errorInfo.category === 'cors_network' && 'Connection / CORS Blocked'}
              {errorInfo.category === 'model_error' && 'Model Request Error'}
              {!isUnauthorized &&
                !isRateLimit &&
                errorInfo.category !== 'cors_network' &&
                errorInfo.category !== 'model_error' &&
                'Request Failed'}
              <span className="ml-1.5 text-[12px] font-mono text-[#A84436]/80 font-normal">
                ({modelCustomName}{modelId ? ` · ${modelId}` : ''})
              </span>
            </span>

            {typeof errorInfo.httpStatus === 'number' && (
              <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#A84436]">
                HTTP {errorInfo.httpStatus}
              </span>
            )}
          </div>

          <p className="text-[13px] font-mono leading-relaxed break-words bg-[#FFFFFF]/70 p-3 rounded-[14px] border border-[#A84436]/20">
            {errorInfo.sanitizedMessage}
          </p>

          {isUnauthorized && (
            <p className="text-[12px] text-[#A84436]/90">
              The API key for <strong>{modelCustomName}</strong> was rejected by the provider. Verify your API key or permissions in API Keys &amp; Models.
            </p>
          )}

          {isRateLimit && (
            <div className="flex items-center gap-2 text-[12px] font-medium pt-0.5">
              <Clock className="w-3.5 h-3.5" />
              <span>
                {countdown > 0 ? (
                  <>Auto-retry window cooling down: <strong className="font-mono tabular-nums">{countdown}s</strong></>
                ) : (
                  <span className="text-[#2E6F4E]">Cooldown elapsed. Ready to retry or switch models.</span>
                )}
              </span>
            </div>
          )}

          {errorInfo.category === 'cors_network' && (
            <p className="text-[12px] text-[#A84436]/90">
              The browser direct fetch failed. If using a local endpoint (Ollama / vLLM), ensure CORS is enabled and the server is running.
            </p>
          )}
        </div>
      </div>

      {/* 1-Click Action Buttons */}
      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#A84436]/15">
        <M3RippleButton
          type="button"
          tone="light"
          onClick={onRetry}
          className="min-h-[44px] px-4 py-1.5 bg-[#A84436] hover:bg-[#8D3427] text-[#FFFFFF] text-[13px] font-semibold inline-flex items-center gap-1.5 shadow-xs"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>{isRateLimit ? 'Retry Request Now' : 'Retry Request'}</span>
        </M3RippleButton>

        {isUnauthorized && (
          <M3RippleButton
            type="button"
            tone="warm"
            onClick={onOpenModelsManager}
            className="min-h-[44px] px-4 py-1.5 bg-[#FFFFFF] hover:bg-[#FFF8F3] text-[#30251F] border border-[#EBD6C8] text-[13px] font-semibold inline-flex items-center gap-1.5"
          >
            <KeyRound className="w-3.5 h-3.5 text-[#DF6842]" />
            <span>Fix API Key in Models</span>
          </M3RippleButton>
        )}

        {otherProfiles.length > 0 && onSwitchModel && (
          <div className="relative inline-block">
            <M3RippleButton
              type="button"
              tone="warm"
              onClick={() => setShowSwitchDropdown((v) => !v)}
              ariaExpanded={showSwitchDropdown}
              ariaHasPopup="menu"
              className="min-h-[44px] px-4 py-1.5 bg-[#FFFFFF] hover:bg-[#FFF8F3] text-[#30251F] border border-[#EBD6C8] text-[13px] font-semibold inline-flex items-center gap-1.5"
            >
              <Layers className="w-3.5 h-3.5 text-[#DF6842]" />
              <span>Switch to Another Saved Model</span>
              <motion.span
                animate={{ rotate: showSwitchDropdown ? 180 : 0 }}
                transition={M3_SPRINGS.expressiveFastSpatial}
                className="inline-flex"
              >
                <ChevronDown className="w-3.5 h-3.5 text-[#7A6459]" />
              </motion.span>
            </M3RippleButton>

            <AnimatePresence>
              {showSwitchDropdown && (
                <motion.div
                  initial={{ opacity: 0, y: -6, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.97 }}
                  transition={M3_SPRINGS.expressiveFastSpatial}
                  className="absolute left-0 mt-1.5 w-64 rounded-[20px] bg-[#FFF8F3] border border-[#EBD6C8] shadow-[0_14px_34px_rgba(48,37,31,0.16)] p-1.5 z-30 space-y-1"
                >
                  <div className="px-2.5 py-1 text-[11px] font-mono font-semibold text-[#7A6459] uppercase tracking-wider">
                    Select Fallback Model
                  </div>
                  {otherProfiles.map((p) => (
                    <M3RippleButton
                      key={p.id}
                      type="button"
                      tone="warm"
                      morph="none"
                      onClick={() => {
                        onSwitchModel(p.id);
                        setShowSwitchDropdown(false);
                        onRetry();
                      }}
                      className="w-full min-h-[44px] text-left px-3 py-2 rounded-[14px] hover:bg-[#FCECE1] text-[12px] text-[#30251F] flex items-center justify-between"
                    >
                      <span className="font-semibold truncate">{p.customName}</span>
                      <span className="text-[11px] font-mono text-[#7A6459]">{p.provider}</span>
                    </M3RippleButton>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        <M3RippleButton
          type="button"
          tone="warm"
          onClick={onOpenModelsManager}
          className="min-h-[44px] px-3.5 py-1.5 text-[12px] font-semibold text-[#A84436] hover:bg-[#FFFFFF]/60 ml-auto"
        >
          Model Settings
        </M3RippleButton>
      </div>
    </motion.div>
  );
}
