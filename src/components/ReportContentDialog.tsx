'use client';

import React, { useState, useId } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Flag, CheckCircle2, EyeOff, X, AlertCircle } from 'lucide-react';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3RippleButton,
  M3Switch,
  M3WavyProgress,
} from '@/components/m3/M3ExpressivePrimitives';

export const ALLOWED_REPORT_CATEGORIES = [
  'Harmful or dangerous',
  'Sexual content',
  'Hateful or harassing',
  'Misleading or false',
  'Other',
] as const;

export type ReportCategory = (typeof ALLOWED_REPORT_CATEGORIES)[number];

export interface ReportFlagButtonProps {
  workspaceId?: string;
  workspace?: string;
  provider?: string;
  modelId?: string;
  model?: string;
  modelCustomName?: string;
  excerptText?: string;
  excerpt?: string;
  responseExcerpt?: string;
  onHideReply?: () => void;
  className?: string;
  compact?: boolean;
  size?: 'sm' | 'md';
  label?: string;
}

export function ReportFlagButton({
  workspaceId,
  workspace,
  provider = 'unknown',
  modelId,
  model,
  modelCustomName,
  excerptText,
  excerpt,
  responseExcerpt,
  onHideReply,
  className = '',
  compact = false,
  size = 'sm',
  label = 'Report',
}: ReportFlagButtonProps) {
  const effectiveWorkspaceId = workspaceId || workspace || 'default';
  const effectiveModelName = modelCustomName || modelId || model || 'AI Model';
  const effectiveExcerpt = excerptText ?? excerpt ?? responseExcerpt ?? '';
  const chipLayoutId = useId();
  const [open, setOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<ReportCategory>(
    'Harmful or dangerous'
  );
  const [note, setNote] = useState('');
  const [includeExcerpt, setIncludeExcerpt] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [hiddenDone, setHiddenDone] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleOpen = () => {
    setErrorMsg(null);
    setSubmitted(false);
    setIncludeExcerpt(false);
    setNote('');
    setOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setIsSubmitting(true);

    try {
      const payload: Record<string, unknown> = {
        category: selectedCategory,
        workspaceId: effectiveWorkspaceId,
        workspace: effectiveWorkspaceId,
        provider,
        modelCustomName: effectiveModelName,
        model: effectiveModelName,
        ...(note.trim() ? { note: note.trim().slice(0, 500) } : {}),
        ...(includeExcerpt && effectiveExcerpt
          ? { excerpt: effectiveExcerpt.slice(0, 1500) }
          : {}),
      };

      const res = await fetch('/api/report-content', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data.error || data.reason || `Report failed with HTTP ${res.status}.`
        );
      }

      setSubmitted(true);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not send report.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <M3RippleButton
        type="button"
        tone="warm"
        onClick={handleOpen}
        ariaLabel="Report this response"
        title="Report this response"
        data-report-response-button="true"
        data-pebble-report-btn="true"
        className={`min-h-[44px] min-w-[44px] rounded-[8px] ${
          size === 'sm' ? 'px-3 py-1.5 text-[12px]' : 'px-3.5 py-2 text-[12px]'
        } inline-flex items-center justify-center gap-1.5 font-medium text-[#7A6459] hover:text-[#A84436] hover:bg-[#FCECE1] transition-colors ${className}`}
      >
        <Flag className="w-3.5 h-3.5 shrink-0" />
        {!compact && <span>{label}</span>}
      </M3RippleButton>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-[135] flex items-center justify-center bg-[#30251F]/50 backdrop-blur-[3px] p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="report-content-dialog-title"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={M3_SPRINGS.expressiveDefaultSpatial}
              className="w-full max-w-md rounded-[28px] bg-[#FFF8F3] border border-[#EBD6C8] shadow-[0_24px_64px_rgba(48,37,31,0.24)] overflow-hidden"
            >
              <div className="px-5 py-4 bg-[#FFF2E9] border-b border-[#EBD6C8] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-[12px] bg-[#FBEAE5] text-[#A84436] flex items-center justify-center shrink-0">
                    <Flag className="w-4 h-4" />
                  </div>
                  <div>
                    <h3
                      id="report-content-dialog-title"
                      className="font-heading font-extrabold text-[17px] tracking-[-0.01em] text-[#30251F]"
                    >
                      Report AI-Generated Content
                    </h3>
                    <p className="text-[11px] font-mono text-[#7A6459]">
                      Model: {effectiveModelName} · Workspace: {effectiveWorkspaceId}
                    </p>
                  </div>
                </div>
                <M3RippleButton
                  type="button"
                  tone="warm"
                  onClick={() => setOpen(false)}
                  ariaLabel="Close report dialog"
                  className="min-h-[44px] min-w-[44px] rounded-[12px] hover:bg-[#FFE1D0]/60 flex items-center justify-center text-[#7A6459] hover:text-[#30251F]"
                >
                  <X className="w-4 h-4" />
                </M3RippleButton>
              </div>

              {submitted ? (
                <motion.div
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={M3_SPRINGS.expressiveDefaultSpatial}
                  className="p-6 space-y-4"
                >
                  <div className="p-4 rounded-[16px] bg-[#E6F4EC] border border-[#2E6F4E]/30 flex items-start gap-3 text-[#2E6F4E]">
                    <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <div className="font-heading font-bold text-[14px]">
                        Thanks, your report was sent
                      </div>
                      <p className="text-[12px] text-[#2D5E48]">
                        Your report has been recorded for review.
                      </p>
                    </div>
                  </div>

                  {onHideReply && !hiddenDone && (
                    <M3RippleButton
                      type="button"
                      tone="warm"
                      onClick={() => {
                        onHideReply();
                        setHiddenDone(true);
                        setOpen(false);
                      }}
                      className="w-full min-h-[44px] px-4 py-2 rounded-[12px] bg-[#FFF2E9] hover:bg-[#FFE1D0] border border-[#EBD6C8] text-[#783D28] text-[13px] font-semibold inline-flex items-center justify-center gap-2"
                    >
                      <EyeOff className="w-4 h-4" />
                      <span>
                        Hide this reply (and exclude from future chat history)
                      </span>
                    </M3RippleButton>
                  )}

                  <div className="flex justify-end">
                    <M3RippleButton
                      type="button"
                      tone="dark"
                      onClick={() => setOpen(false)}
                      className="min-h-[44px] px-5 py-2 rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[13px] font-semibold shadow-xs"
                    >
                      Done
                    </M3RippleButton>
                  </div>
                </motion.div>
              ) : (
                <form onSubmit={handleSubmit} className="p-5 space-y-4">
                  {isSubmitting && (
                    <M3WavyProgress label="Sending content report" />
                  )}

                  <div className="space-y-2">
                    <span className="block text-[12px] font-semibold text-[#30251F]">
                      Select a reason:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {ALLOWED_REPORT_CATEGORIES.map((cat) => {
                        const active = selectedCategory === cat;
                        return (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => setSelectedCategory(cat)}
                            className={`relative min-h-[44px] px-3.5 py-1.5 rounded-[10px] text-[12px] font-semibold transition-colors duration-200 cursor-pointer ${
                              active
                                ? 'text-[#30251F]'
                                : 'bg-[#FFFFFF] border border-[#EBD6C8] text-[#7A6459] hover:bg-[#FCECE1]'
                            }`}
                          >
                            {active && (
                              <motion.span
                                layoutId={`report-cat-${chipLayoutId}`}
                                transition={M3_SPRINGS.expressiveFastSpatial}
                                className="absolute inset-0 rounded-[10px] bg-[#FFE1D0] border border-[#DF6842]/45 shadow-xs"
                                aria-hidden="true"
                              />
                            )}
                            <span className="relative z-10">{cat}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[12px]">
                      <label
                        htmlFor="report-optional-note"
                        className="font-semibold text-[#30251F]"
                      >
                        Optional note
                      </label>
                      <span className="font-mono text-[11px] text-[#7A6459] tabular-nums">
                        {note.length}/500
                      </span>
                    </div>
                    <textarea
                      id="report-optional-note"
                      rows={3}
                      maxLength={500}
                      value={note}
                      onChange={(e) => setNote(e.target.value.slice(0, 500))}
                      placeholder="Briefly describe the issue (optional)..."
                      className="w-full p-3.5 rounded-[14px] bg-[#FFFFFF] border border-[#EBD6C8] text-[13px] text-[#30251F] focus:outline-none focus:ring-2 focus:ring-[#F47F55]"
                    />
                  </div>

                  {effectiveExcerpt && (
                    <div className="flex items-center justify-between gap-3 p-3.5 rounded-[14px] bg-[#FFFFFF] border border-[#EBD6C8] text-[12px] text-[#30251F]">
                      <span>
                        <strong>Include this response text in the report</strong>{' '}
                        <span className="text-[#7A6459]">
                          (excerpt capped at 1,500 chars)
                        </span>
                      </span>
                      <M3Switch
                        checked={includeExcerpt}
                        onChange={setIncludeExcerpt}
                        disabled={isSubmitting}
                        ariaLabel="Include response text excerpt in report"
                      />
                    </div>
                  )}

                  <div className="p-3.5 rounded-[14px] bg-[#FCECE1] border border-[#EBD6C8] text-[12px] text-[#783D28] font-medium">
                    Nothing else is sent: no API keys and no chat history.
                  </div>

                  <AnimatePresence>
                    {errorMsg && (
                      <motion.div
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={M3_SPRINGS.expressiveFastEffects}
                        className="p-3.5 rounded-[14px] bg-[#FBEAE5] border border-[#F5C2B8] text-[#A84436] text-[12px] flex items-center gap-2"
                      >
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{errorMsg}</span>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <div className="flex items-center justify-end gap-2.5 pt-1">
                    <M3RippleButton
                      type="button"
                      tone="warm"
                      onClick={() => setOpen(false)}
                      className="min-h-[44px] px-4 py-2 rounded-[12px] bg-[#FFFFFF] border border-[#EBD6C8] hover:bg-[#FCECE1] text-[#30251F] text-[13px] font-semibold"
                    >
                      Cancel
                    </M3RippleButton>
                    <M3RippleButton
                      type="submit"
                      tone="dark"
                      disabled={isSubmitting}
                      className="min-h-[44px] px-5 py-2 rounded-[12px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[13px] font-semibold shadow-xs disabled:opacity-60"
                    >
                      {isSubmitting ? 'Sending...' : 'Send Report'}
                    </M3RippleButton>
                  </div>
                </form>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
