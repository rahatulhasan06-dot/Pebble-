'use client';

import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  FileCode2,
  Search,
  Eye,
  RotateCcw,
  Sparkles,
  ListTodo,
  Layers,
  BookOpen,
} from 'lucide-react';
import { AgentStepTrace } from '@/lib/coding-agent/agent-loop';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3RippleButton,
  M3WavyProgress,
  M3WavySpinner,
} from '@/components/m3/M3ExpressivePrimitives';

export function AgentTraceCard({
  traces,
  isRunning,
  maxSteps = 12,
  canRollback,
  onRollbackToCheckpoint,
}: {
  traces: AgentStepTrace[];
  isRunning: boolean;
  maxSteps?: number;
  canRollback: boolean;
  onRollbackToCheckpoint?: () => void;
}) {
  const [expanded, setExpanded] = useState(true);

  if (traces.length === 0 && !isRunning) return null;

  const effectiveMaxSteps =
    traces.find((t) => t.maxSteps)?.maxSteps || maxSteps;
  const highestMainStep = traces.reduce(
    (max, t) => (t.stepNumber > max ? t.stepNumber : max),
    0
  );
  const displayStep =
    highestMainStep > 0 ? Math.min(highestMainStep, effectiveMaxSteps) : 1;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={M3_SPRINGS.expressiveDefaultSpatial}
      className="rounded-[24px] bg-[#FFF8F3] border border-[#EBD6C8] overflow-hidden shadow-xs my-2"
    >
      {/* Header Bar */}
      <div className="px-4 py-2.5 bg-[#FFF2E9] border-b border-[#EBD6C8] space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="min-h-[44px] flex items-center gap-2 text-left text-[13px] font-heading font-bold text-[#30251F] cursor-pointer"
          >
            <motion.span
              animate={{ rotate: expanded ? 0 : -90 }}
              transition={M3_SPRINGS.expressiveFastSpatial}
              className="inline-flex text-[#783D28]"
            >
              <ChevronDown className="w-4 h-4" />
            </motion.span>
            {isRunning ? (
              <M3WavySpinner size="xs" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-[#2E6F4E]" />
            )}
            <span>
              {isRunning
                ? `Autonomous Agent Working · Step ${displayStep} / ${effectiveMaxSteps}`
                : `Agent Trace · Step ${highestMainStep} / ${effectiveMaxSteps}`}
            </span>
          </button>

          {canRollback && !isRunning && onRollbackToCheckpoint && (
            <M3RippleButton
              type="button"
              tone="warm"
              onClick={onRollbackToCheckpoint}
              className="min-h-[44px] px-3.5 py-1.5 bg-[#FFFFFF] hover:bg-[#FFE1D0] border border-[#EBD6C8] text-[#783D28] text-[12px] font-semibold inline-flex items-center gap-1.5"
              title="Restore files to pre-agent checkpoint"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Revert Agent Turn</span>
            </M3RippleButton>
          )}
        </div>

        {isRunning && (
          <M3WavyProgress
            label={`Agent working on step ${displayStep} of ${effectiveMaxSteps}`}
          />
        )}
      </div>

      {/* Collapsible Step List */}
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={M3_SPRINGS.expressiveDefaultEffects}
            className="overflow-hidden"
          >
            <div className="p-3.5 space-y-2 max-h-64 overflow-y-auto font-mono text-[12px]">
              {traces.map((t, idx) => (
                <motion.div
                  key={`${t.stepNumber}-${idx}`}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={M3_SPRINGS.expressiveFastSpatial}
                  className={`p-3 rounded-[16px] border flex items-start justify-between gap-3 ${
                    t.skillBadge === 'SUB-AGENT'
                      ? 'bg-[#FFF8F3] border-[#E5CFC0] ml-3'
                      : 'bg-[#FFFFFF] border-[#EBD6C8]'
                  }`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-[#783D28]">
                        Step {t.stepNumber}/{t.maxSteps || effectiveMaxSteps} · {t.tool}
                      </span>
                      {t.skillBadge && (
                        <span className="text-[#783D28] font-bold text-[10px] uppercase tracking-wider inline-flex items-center gap-1">
                          {t.tool === 'load_skill' ? (
                            <Sparkles className="w-3 h-3 text-[#DF6842]" />
                          ) : t.skillBadge === 'SUB-AGENT' ||
                            t.tool === 'spawn_subagent' ? (
                            <Layers className="w-3 h-3 text-[#DF6842]" />
                          ) : t.tool === 'todo_write' ? (
                            <ListTodo className="w-3 h-3 text-[#DF6842]" />
                          ) : t.tool === 'save_memory' ? (
                            <BookOpen className="w-3 h-3 text-[#DF6842]" />
                          ) : (
                            <FileCode2 className="w-3 h-3 text-[#DF6842]" />
                          )}
                          <span>{t.skillBadge}</span>
                        </span>
                      )}
                      {t.targetPath && (
                        <span className="text-[#30251F] font-semibold inline-flex items-center gap-1">
                          <FileCode2 className="w-3 h-3 text-[#DF6842]" />
                          {t.targetPath}
                        </span>
                      )}
                      {(t.linesAdded !== undefined ||
                        t.linesRemoved !== undefined) && (
                        <span className="text-[11px] tabular-nums">
                          <span className="text-[#2E6F4E]">
                            +{t.linesAdded || 0}
                          </span>{' '}
                          /{' '}
                          <span className="text-[#A84436]">
                            -{t.linesRemoved || 0}
                          </span>
                        </span>
                      )}
                    </div>
                    <p className="text-[#7A6459] font-sans text-[12px] leading-snug">
                      {t.thought}
                    </p>
                    {t.outputPreview && (
                      <p className="text-[#5C493F] font-mono text-[11px] bg-[#FFF8F3] px-2.5 py-1.5 rounded-[10px] border border-[#EBD6C8]/70 whitespace-pre-wrap line-clamp-3">
                        {t.outputPreview}
                      </p>
                    )}
                  </div>

                  <div className="shrink-0 mt-0.5">
                    {t.tool === 'verify_preview' ? (
                      <Eye
                        className={`w-4 h-4 ${
                          t.success ? 'text-[#2E6F4E]' : 'text-[#A84436]'
                        }`}
                      />
                    ) : t.tool === 'search_code' ? (
                      <Search className="w-4 h-4 text-[#783D28]" />
                    ) : t.success ? (
                      <CheckCircle2 className="w-4 h-4 text-[#2E6F4E]" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-[#A84436]" />
                    )}
                  </div>
                </motion.div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
