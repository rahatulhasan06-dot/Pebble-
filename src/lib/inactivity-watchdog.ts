import { DecryptedSecretBundle } from './types';

export const DEFAULT_INACTIVITY_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes

export interface InactivityLockDependencies {
  setUnlockedSecretsMap: (
    updater:
      | Record<string, DecryptedSecretBundle>
      | ((
          prev: Record<string, DecryptedSecretBundle>
        ) => Record<string, DecryptedSecretBundle>)
  ) => void;
  onClearWorkspaceEncryptionKey?: () => void;
  onLockCallback?: () => void;
}

/**
 * Real vault lock function exported and used by `app/page.tsx` and the Check #12 test hook.
 * Wipes all decrypted API keys from volatile RAM, clears any active workspace encryption key,
 * and fires the lock notification callback.
 */
export function executeVaultInactivityLock(
  deps: InactivityLockDependencies
): void {
  deps.setUnlockedSecretsMap({});
  deps.onClearWorkspaceEncryptionKey?.();
  deps.onLockCallback?.();
}

export interface InactivityWatchdogController {
  recordActivity: () => void;
  stop: () => void;
  getTimeoutMs: () => number;
}

/**
 * Creates a configurable inactivity watchdog timer.
 * Used in `app/page.tsx` with `DEFAULT_INACTIVITY_TIMEOUT_MS` (15m) and in Check #12 with `50ms`.
 */
export function createInactivityWatchdog(params: {
  timeoutMs?: number;
  hasUnlockedState: () => boolean;
  onTimeoutLock: () => void;
}): InactivityWatchdogController {
  const timeoutMs =
    typeof params.timeoutMs === 'number' && params.timeoutMs > 0
      ? params.timeoutMs
      : DEFAULT_INACTIVITY_TIMEOUT_MS;

  let timerId: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  };

  const armTimer = () => {
    clearTimer();
    if (!params.hasUnlockedState()) return;
    timerId = setTimeout(() => {
      if (params.hasUnlockedState()) {
        params.onTimeoutLock();
      }
    }, timeoutMs);
  };

  const recordActivity = () => {
    if (!params.hasUnlockedState()) {
      clearTimer();
      return;
    }
    armTimer();
  };

  // Arm immediately if state is already unlocked
  if (params.hasUnlockedState()) {
    armTimer();
  }

  return {
    recordActivity,
    stop: clearTimer,
    getTimeoutMs: () => timeoutMs,
  };
}

export const INACTIVITY_LOCK_DEFAULT_MS = DEFAULT_INACTIVITY_TIMEOUT_MS;

let liveWatchdogUnlockedState: Record<string, DecryptedSecretBundle> = {};
let activeGlobalLockCallback: (() => void) | null = null;

export function setUnlockedKeysStateForWatchdog(
  map: Record<string, DecryptedSecretBundle>
): void {
  liveWatchdogUnlockedState = { ...map };
}

export function executeVaultLock(): void {
  executeVaultInactivityLock({
    setUnlockedSecretsMap: () => {
      liveWatchdogUnlockedState = {};
    },
    onLockCallback: () => {
      activeGlobalLockCallback?.();
    },
  });
}

export function startInactivityWatchdog(params: {
  timeoutMs?: number;
  onLock: () => void;
}): () => void {
  activeGlobalLockCallback = params.onLock;
  const controller = createInactivityWatchdog({
    timeoutMs: params.timeoutMs ?? DEFAULT_INACTIVITY_TIMEOUT_MS,
    hasUnlockedState: () => true,
    onTimeoutLock: () => {
      executeVaultInactivityLock({
        setUnlockedSecretsMap: () => {
          liveWatchdogUnlockedState = {};
        },
        onLockCallback: params.onLock,
      });
    },
  });

  if (typeof window === 'undefined') {
    return () => controller.stop();
  }

  const events = [
    'mousemove',
    'keydown',
    'mousedown',
    'touchstart',
    'scroll',
    'pointerdown',
    'click',
  ];
  const onActivity = () => controller.recordActivity();
  events.forEach((ev) =>
    window.addEventListener(ev, onActivity, { passive: true })
  );

  return () => {
    controller.stop();
    events.forEach((ev) => window.removeEventListener(ev, onActivity));
  };
}

/**
 * Security Audit Check #12 Test Hook:
 * - Configures a 50ms inactivity timeout on the real watchdog + `executeVaultInactivityLock`.
 * - Places a dummy key in an unlocked-keys state object.
 * - Simulates user activity at 30ms and asserts at 60ms that the timer reset (state still unlocked).
 * - Waits for the 50ms window to expire without activity and asserts the unlocked-keys state is empty
 *   and the lock callback fired.
 */
export async function runInactivityWatchdogTestHook(): Promise<{
  passed: boolean;
  details: string;
}> {
  let unlockedKeysState: Record<string, DecryptedSecretBundle> = {
    dummy_audit_profile: {
      rawApiKey: 'sk-dummy-inactivity-watchdog-test-key',
    },
  };
  let workspaceKeyCleared = false;
  let lockCallbackFired = false;

  const setUnlockedSecretsMap: InactivityLockDependencies['setUnlockedSecretsMap'] =
    (updater) => {
      if (typeof updater === 'function') {
        unlockedKeysState = updater(unlockedKeysState);
      } else {
        unlockedKeysState = updater;
      }
    };

  const watchdog = createInactivityWatchdog({
    timeoutMs: 50,
    hasUnlockedState: () => Object.keys(unlockedKeysState).length > 0,
    onTimeoutLock: () => {
      executeVaultInactivityLock({
        setUnlockedSecretsMap,
        onClearWorkspaceEncryptionKey: () => {
          workspaceKeyCleared = true;
        },
        onLockCallback: () => {
          lockCallbackFired = true;
        },
      });
    },
  });

  try {
    // 1. Wait 28ms (less than 50ms), then simulate user activity to reset the 50ms timer
    await new Promise((r) => setTimeout(r, 28));
    watchdog.recordActivity();

    // 2. Wait another 28ms (total 56ms > 50ms initial window). Because activity reset the timer at 28ms,
    // the vault MUST still be unlocked at this point.
    await new Promise((r) => setTimeout(r, 28));
    const timerResetVerified =
      Object.keys(unlockedKeysState).length === 1 && !lockCallbackFired;

    // 3. Now wait 65ms without any activity so the 50ms inactivity timer fires.
    await new Promise((r) => setTimeout(r, 65));

    const stateIsEmpty = Object.keys(unlockedKeysState).length === 0;
    const passed =
      timerResetVerified &&
      stateIsEmpty &&
      lockCallbackFired &&
      workspaceKeyCleared;

    return {
      passed,
      details: passed
        ? 'Live 50ms Inactivity Watchdog test hook verified: simulated activity reset the timer, and subsequent 50ms inactivity wiped unlocked keys state, cleared the workspace key, and fired the lock callback.'
        : `Inactivity Watchdog test hook failed (timerResetVerified=${timerResetVerified}, stateIsEmpty=${stateIsEmpty}, lockCallbackFired=${lockCallbackFired}, workspaceKeyCleared=${workspaceKeyCleared}).`,
    };
  } finally {
    watchdog.stop();
  }
}
