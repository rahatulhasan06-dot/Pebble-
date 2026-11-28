'use client';

import { useSyncExternalStore } from 'react';

export interface StreamStoreSnapshot {
  isStreaming: boolean;
  hasReceivedFirstToken: boolean;
  text: string;
  startedAtMs: number | null;
  firstTokenMs: number | null;
  maxSimulationFrameMs: number;
}

const STREAM_THROTTLE_MS = 80;

let currentSnapshot: StreamStoreSnapshot = {
  isStreaming: false,
  hasReceivedFirstToken: false,
  text: '',
  startedAtMs: null,
  firstTokenMs: null,
  maxSimulationFrameMs: 0,
};

let pendingText = '';
let lastFlushTime = 0;
let rafId: number | null = null;
let timeoutId: ReturnType<typeof setTimeout> | null = null;

const listeners = new Set<() => void>();

function emitChange() {
  for (const listener of listeners) {
    listener();
  }
}

function clearScheduledTimers() {
  if (rafId !== null && typeof window !== 'undefined') {
    window.cancelAnimationFrame(rafId);
    rafId = null;
  }
  if (timeoutId !== null) {
    clearTimeout(timeoutId);
    timeoutId = null;
  }
}

function flushPendingTextNow() {
  clearScheduledTimers();
  lastFlushTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (
    currentSnapshot.text !== pendingText ||
    (!currentSnapshot.hasReceivedFirstToken && pendingText.length > 0)
  ) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const firstTokenMs =
      currentSnapshot.firstTokenMs !== null
        ? currentSnapshot.firstTokenMs
        : pendingText.length > 0 && currentSnapshot.startedAtMs !== null
        ? Math.max(1, Math.round(now - currentSnapshot.startedAtMs))
        : null;

    currentSnapshot = {
      ...currentSnapshot,
      hasReceivedFirstToken:
        currentSnapshot.hasReceivedFirstToken || pendingText.length > 0,
      text: pendingText,
      firstTokenMs,
    };
    emitChange();
  }
}

export const streamStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  getSnapshot(): StreamStoreSnapshot {
    return currentSnapshot;
  },

  getServerSnapshot(): StreamStoreSnapshot {
    return currentSnapshot;
  },

  beginStream(): void {
    clearScheduledTimers();
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    pendingText = '';
    lastFlushTime = 0;
    currentSnapshot = {
      isStreaming: true,
      hasReceivedFirstToken: false,
      text: '',
      startedAtMs: now,
      firstTokenMs: null,
      maxSimulationFrameMs: currentSnapshot.maxSimulationFrameMs,
    };
    emitChange();
  },

  /**
   * Buffers incoming token text and flushes to React subscribers at most once
   * every 80ms via requestAnimationFrame (flushing the very first token immediately
   * so TTFT skeleton swaps without artificial delay).
   */
  pushChunk(accumulatedText: string): void {
    pendingText = accumulatedText;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();

    if (
      currentSnapshot.firstTokenMs === null &&
      accumulatedText.length > 0 &&
      currentSnapshot.startedAtMs !== null
    ) {
      currentSnapshot = {
        ...currentSnapshot,
        firstTokenMs: Math.max(1, Math.round(now - currentSnapshot.startedAtMs)),
      };
    }

    // Flush the very first token immediately so the waiting-for-first-token skeleton swaps right away
    if (!currentSnapshot.hasReceivedFirstToken && accumulatedText.length > 0) {
      flushPendingTextNow();
      return;
    }

    const elapsed = now - lastFlushTime;
    if (elapsed >= STREAM_THROTTLE_MS) {
      if (typeof window !== 'undefined' && 'requestAnimationFrame' in window) {
        if (rafId === null) {
          rafId = window.requestAnimationFrame(() => {
            rafId = null;
            flushPendingTextNow();
          });
        }
      } else {
        flushPendingTextNow();
      }
      return;
    }

    if (timeoutId === null) {
      const waitMs = Math.max(16, STREAM_THROTTLE_MS - elapsed);
      timeoutId = setTimeout(() => {
        timeoutId = null;
        if (typeof window !== 'undefined' && 'requestAnimationFrame' in window) {
          if (rafId === null) {
            rafId = window.requestAnimationFrame(() => {
              rafId = null;
              flushPendingTextNow();
            });
          }
        } else {
          flushPendingTextNow();
        }
      }, waitMs);
    }
  },

  /**
   * Synchronously flushes any buffered tokens on stream completion, error, or user Stop
   * so zero characters are ever lost.
   */
  finishStream(): StreamStoreSnapshot {
    flushPendingTextNow();
    const finalSnapshot: StreamStoreSnapshot = {
      ...currentSnapshot,
      isStreaming: false,
      text: pendingText,
    };
    currentSnapshot = finalSnapshot;
    emitChange();
    return finalSnapshot;
  },

  reset(): void {
    clearScheduledTimers();
    pendingText = '';
    currentSnapshot = {
      ...currentSnapshot,
      isStreaming: false,
      hasReceivedFirstToken: false,
      text: '',
      startedAtMs: null,
    };
    emitChange();
  },

  recordSimulationFrame(durationMs: number): void {
    const rounded = Math.round(durationMs * 10) / 10;
    if (rounded !== currentSnapshot.maxSimulationFrameMs) {
      currentSnapshot = {
        ...currentSnapshot,
        maxSimulationFrameMs: rounded,
      };
      emitChange();
    }
  },

  startStream(): void {
    this.beginStream();
  },

  appendChunk(accumulatedText: string): void {
    this.pushChunk(accumulatedText);
  },

  resetStream(): void {
    this.reset();
  },
};

export function useStreamStore(): StreamStoreSnapshot {
  return useSyncExternalStore(
    streamStore.subscribe,
    streamStore.getSnapshot,
    streamStore.getServerSnapshot
  );
}
