'use client';

import React, { useState, useEffect, useRef } from 'react';
import { Activity, Play, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { streamStore, useStreamStore } from '@/lib/stream-store';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3RippleButton,
  M3WavyProgress,
} from './m3/M3ExpressivePrimitives';

export interface PerfDiagnosticHudProps {
  onStart8000WordSimulation?: () => void;
  isSimulating?: boolean;
}

const SAMPLE_BENCHMARK_PARAGRAPH =
  '### Section Benchmark Analysis\nPebble BYOK Studio isolates token streaming inside an external store (`useSyncExternalStore`) throttled to 80ms via `requestAnimationFrame`, while completed top-level markdown blocks (`0..n-2`) remain memoized and only the trailing block (`n-1`) re-parses and sanitizes on each tick.\n\n```typescript\nexport function verifyZeroMainThreadStall(frameMs: number): boolean {\n  return frameMs < 50;\n}\n```\n\n';

/**
 * Optional diagnostic HUD enabled ONLY when `?perf=1` is present in the URL.
 */
export function PerfDiagnosticHud({
  onStart8000WordSimulation,
  isSimulating: externalSimulating,
}: PerfDiagnosticHudProps = {}) {
  const [enabled, setEnabled] = useState(false);
  const [longTaskCount, setLongTaskCount] = useState(0);
  const [clsScore, setClsScore] = useState(0);
  const [internalSimulating, setInternalSimulating] = useState(false);
  const simTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const streamSnapshot = useStreamStore();
  const isSimulating = externalSimulating ?? internalSimulating;

  const runBuiltIn8000WordSimulation = () => {
    if (onStart8000WordSimulation) {
      onStart8000WordSimulation();
      return;
    }
    if (internalSimulating) return;
    setInternalSimulating(true);
    streamStore.recordSimulationFrame(0);
    streamStore.beginStream();

    const fullText = Array.from(
      { length: 160 },
      (_, idx) => `## Block ${idx + 1}\n` + SAMPLE_BENCHMARK_PARAGRAPH
    ).join('\n');

    let cursor = 0;
    const stepChars = 900;
    let maxFrame = 0;

    if (simTimerRef.current) clearInterval(simTimerRef.current);
    simTimerRef.current = setInterval(() => {
      const t0 = performance.now();
      cursor = Math.min(fullText.length, cursor + stepChars);
      streamStore.pushChunk(fullText.slice(0, cursor));
      const frameElapsed = performance.now() - t0;
      if (frameElapsed > maxFrame) {
        maxFrame = frameElapsed;
        streamStore.recordSimulationFrame(maxFrame);
      }

      if (cursor >= fullText.length) {
        if (simTimerRef.current) {
          clearInterval(simTimerRef.current);
          simTimerRef.current = null;
        }
        streamStore.finishStream();
        setInternalSimulating(false);
      }
    }, 30);
  };

  useEffect(() => {
    return () => {
      if (simTimerRef.current) {
        clearInterval(simTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('perf') === '1') {
      setEnabled(true);
    }
  }, []);

  useEffect(() => {
    if (!enabled || typeof PerformanceObserver === 'undefined') return;

    let longTaskObs: PerformanceObserver | null = null;
    let clsObs: PerformanceObserver | null = null;

    try {
      longTaskObs = new PerformanceObserver((list) => {
        setLongTaskCount((c) => c + list.getEntries().length);
      });
      longTaskObs.observe({ entryTypes: ['longtask'] });
    } catch {
      // Browser may not support longtask observer
    }

    try {
      clsObs = new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as any[]) {
          if (!entry.hadRecentInput && typeof entry.value === 'number') {
            setClsScore((prev) => Number((prev + entry.value).toFixed(4)));
          }
        }
      });
      clsObs.observe({ type: 'layout-shift', buffered: true });
    } catch {
      // Browser may not support layout-shift observer
    }

    return () => {
      longTaskObs?.disconnect();
      clsObs?.disconnect();
    };
  }, [enabled]);

  return (
    <AnimatePresence>
      {enabled && (
        <motion.aside
          key="perf-diagnostic-hud"
          initial={{ opacity: 0, y: 18, scale: 0.94 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 14, scale: 0.94 }}
          transition={M3_SPRINGS.expressiveDefaultSpatial}
          aria-label="Performance Diagnostic HUD"
          className="fixed bottom-4 right-4 z-50 w-76 rounded-[28px] bg-[#30251F] text-[#FFF8F3] border border-[#7A6459]/45 p-4 shadow-[0_20px_48px_rgba(32,22,18,0.34)] space-y-3 text-[12px]"
        >
          <div className="flex items-center justify-between border-b border-[#4A3A31] pb-2.5">
            <div className="flex items-center gap-2 font-heading font-bold text-[13px] text-[#FFE1D0]">
              <span className="w-7 h-7 rounded-[12px] bg-[#4A3A31] flex items-center justify-center text-[#F47F55]">
                <Activity className="w-4 h-4" />
              </span>
              <span>Pebble Perf HUD (?perf=1)</span>
            </div>
            <M3RippleButton
              type="button"
              tone="light"
              morph="pill"
              onClick={() => setEnabled(false)}
              className="w-8 h-8 rounded-full flex items-center justify-center text-[#FFE1D0]/75 hover:text-[#FFF8F3] hover:bg-[#4A3A31] cursor-pointer"
              ariaLabel="Close Performance HUD"
            >
              <X className="w-3.5 h-3.5" />
            </M3RippleButton>
          </div>

          <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
            <div className="p-2.5 rounded-[18px] bg-[#251C17] border border-[#4A3A31]">
              <div className="text-[#FFE1D0]/70">Last TTFT</div>
              <div className="text-[13px] font-bold text-[#FFF8F3] tabular-nums">
                {streamSnapshot.firstTokenMs !== null
                  ? `${streamSnapshot.firstTokenMs} ms`
                  : '—'}
              </div>
            </div>
            <div className="p-2.5 rounded-[18px] bg-[#251C17] border border-[#4A3A31]">
              <div className="text-[#FFE1D0]/70">CLS Score</div>
              <div className="text-[13px] font-bold text-[#FFF8F3] tabular-nums">
                {clsScore}
              </div>
            </div>
            <div className="p-2.5 rounded-[18px] bg-[#251C17] border border-[#4A3A31]">
              <div className="text-[#FFE1D0]/70">Long Tasks</div>
              <div className="text-[13px] font-bold text-[#FFF8F3] tabular-nums">
                {longTaskCount}
              </div>
            </div>
            <div className="p-2.5 rounded-[18px] bg-[#251C17] border border-[#4A3A31]">
              <div className="text-[#FFE1D0]/70">Max Frame</div>
              <div className="text-[13px] font-bold text-[#FFF8F3] tabular-nums">
                {streamSnapshot.maxSimulationFrameMs > 0
                  ? `${streamSnapshot.maxSimulationFrameMs} ms`
                  : '< 16 ms'}
              </div>
            </div>
          </div>

          {isSimulating && (
            <M3WavyProgress
              label="Running 8,000-word streaming benchmark"
              className="bg-[#4A3A31]"
            />
          )}

          <M3RippleButton
            type="button"
            tone="dark"
            morph="pill"
            disabled={isSimulating}
            onClick={runBuiltIn8000WordSimulation}
            className="w-full min-h-[42px] px-4 py-2 rounded-full bg-[#F47F55] hover:bg-[#DF6842] disabled:opacity-50 text-[#30251F] font-semibold text-[12px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>
              {isSimulating
                ? 'Streaming 8,000-word reply…'
                : 'Simulate 8,000-word reply'}
            </span>
          </M3RippleButton>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
