'use client';

import { useState, useEffect, useRef } from 'react';

export interface DelayedLoadingOptions {
  delayMs?: number;
  minShowMs?: number;
}

/**
 * Prevents skeleton flash for sub-150ms loads and holds visible skeletons
 * for at least minShowMs (350ms) once shown to avoid jarring flicker.
 */
export function useDelayedLoading(
  isLoading: boolean,
  options?: DelayedLoadingOptions
): boolean {
  const delayMs = options?.delayMs ?? 150;
  const minShowMs = options?.minShowMs ?? 350;

  const [visible, setVisible] = useState<boolean>(false);
  const shownAtRef = useRef<number | null>(null);

  useEffect(() => {
    let delayTimer: ReturnType<typeof setTimeout> | null = null;
    let hideTimer: ReturnType<typeof setTimeout> | null = null;

    if (isLoading) {
      if (!visible) {
        if (delayMs <= 0) {
          shownAtRef.current = Date.now();
          setVisible(true);
        } else {
          delayTimer = setTimeout(() => {
            shownAtRef.current = Date.now();
            setVisible(true);
          }, delayMs);
        }
      }
    } else {
      if (visible) {
        const elapsed = shownAtRef.current
          ? Date.now() - shownAtRef.current
          : minShowMs;
        const remaining = Math.max(0, minShowMs - elapsed);
        if (remaining <= 0) {
          shownAtRef.current = null;
          setVisible(false);
        } else {
          hideTimer = setTimeout(() => {
            shownAtRef.current = null;
            setVisible(false);
          }, remaining);
        }
      } else {
        shownAtRef.current = null;
      }
    }

    return () => {
      if (delayTimer) clearTimeout(delayTimer);
      if (hideTimer) clearTimeout(hideTimer);
    };
  }, [isLoading, visible, delayMs, minShowMs]);

  return visible;
}

/**
 * Returns true if `isLoading` remains true continuously for `timeoutMs` (default 12,000ms),
 * allowing callers to swap an endless skeleton for an ActionableErrorCard with Retry.
 */
export function useLoadingTimeout(
  isLoading: boolean,
  timeoutMs = 12000
): { isTimedOut: boolean; resetTimeout: () => void } {
  const [isTimedOut, setIsTimedOut] = useState(false);
  const [resetCounter, setResetCounter] = useState(0);

  useEffect(() => {
    if (!isLoading) {
      setIsTimedOut(false);
      return;
    }

    setIsTimedOut(false);
    const timer = setTimeout(() => {
      setIsTimedOut(true);
    }, timeoutMs);

    return () => clearTimeout(timer);
  }, [isLoading, timeoutMs, resetCounter]);

  const resetTimeout = () => {
    setIsTimedOut(false);
    setResetCounter((c) => c + 1);
  };

  return { isTimedOut, resetTimeout };
}
