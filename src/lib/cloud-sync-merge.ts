import { ChatMessage, ChatThread } from './types';

const MAX_FUTURE_CLOCK_SKEW_MS = 5 * 60 * 1000;

export function clampSyncTimestamp(ts: unknown, now = Date.now()): number {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) {
    return now;
  }
  return ts > now + MAX_FUTURE_CLOCK_SKEW_MS ? now : ts;
}

/**
 * Merges two divergent message lists for the same thread ID without losing messages
 * authored offline on either device. Deduplicates by message `id`, keeping the fuller
 * content if the same message ID exists on both sides, and orders chronologically.
 */
export function mergeThreadMessagesLossless(
  localMessages: ChatMessage[],
  cloudMessages: ChatMessage[]
): { messages: ChatMessage[]; hadDivergentMessages: boolean } {
  const byId = new Map<string, { msg: ChatMessage; order: number }>();
  const localIds = new Set<string>();
  const cloudIds = new Set<string>();

  let seq = 0;
  for (const m of cloudMessages) {
    if (!m || !m.id) continue;
    cloudIds.add(m.id);
    byId.set(m.id, { msg: m, order: seq++ });
  }

  for (const m of localMessages) {
    if (!m || !m.id) continue;
    localIds.add(m.id);
    const existing = byId.get(m.id);
    if (!existing) {
      byId.set(m.id, { msg: m, order: seq++ });
    } else if (
      (m.content || '').length > (existing.msg.content || '').length ||
      (m.timestamp || 0) > (existing.msg.timestamp || 0)
    ) {
      byId.set(m.id, { msg: m, order: existing.order });
    }
  }

  let hasLocalOnly = false;
  let hasCloudOnly = false;
  for (const id of localIds) {
    if (!cloudIds.has(id)) hasLocalOnly = true;
  }
  for (const id of cloudIds) {
    if (!localIds.has(id)) hasCloudOnly = true;
  }

  const merged = Array.from(byId.values())
    .sort((a, b) => {
      const tsDiff = (a.msg.timestamp || 0) - (b.msg.timestamp || 0);
      if (tsDiff !== 0) return tsDiff;
      return a.order - b.order;
    })
    .map((entry) => entry.msg);

  return {
    messages: merged,
    hadDivergentMessages: hasLocalOnly && hasCloudOnly,
  };
}

/**
 * Merges local and cloud chat threads with message-level lossless conflict resolution.
 * When both devices modified the same thread independently, merges their messages by ID
 * chronologically instead of discarding the older device's offline messages.
 */
export function mergeChatThreadsWithConflictResolution(
  localThreads: ChatThread[],
  cloudThreads: ChatThread[],
  now = Date.now()
): { threads: ChatThread[]; conflictsResolved: number } {
  const map = new Map<string, ChatThread>();
  let conflictsResolved = 0;

  for (const ct of cloudThreads) {
    if (!ct || !ct.id || !Array.isArray(ct.messages) || ct.messages.length === 0) {
      continue;
    }
    map.set(ct.id, {
      ...ct,
      updatedAt: clampSyncTimestamp(ct.updatedAt, now),
    });
  }

  for (const lt of localThreads) {
    if (!lt || !lt.id || !Array.isArray(lt.messages) || lt.messages.length === 0) {
      continue;
    }
    const normalizedLocal: ChatThread = {
      ...lt,
      updatedAt: clampSyncTimestamp(lt.updatedAt, now),
    };
    const existingCloud = map.get(normalizedLocal.id);
    if (!existingCloud) {
      map.set(normalizedLocal.id, normalizedLocal);
      continue;
    }

    const { messages, hadDivergentMessages } = mergeThreadMessagesLossless(
      normalizedLocal.messages,
      existingCloud.messages
    );
    if (hadDivergentMessages) {
      conflictsResolved += 1;
    }

    const localIsNewer =
      normalizedLocal.updatedAt > existingCloud.updatedAt ||
      (normalizedLocal.updatedAt === existingCloud.updatedAt &&
        normalizedLocal.messages.length >= existingCloud.messages.length);

    const winner = localIsNewer ? normalizedLocal : existingCloud;
    map.set(normalizedLocal.id, {
      ...winner,
      messages,
      updatedAt: Math.max(normalizedLocal.updatedAt, existingCloud.updatedAt),
    });
  }

  const threads = Array.from(map.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  return { threads, conflictsResolved };
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const VALID_JOURNAL_ID_RE = /^[a-zA-Z0-9_-]{1,160}$/;

function getPendingJournalKey(uid: string): string {
  return `pebble_sync_pending_ids_v1_${uid}`;
}

/**
 * Persists ONLY sanitized thread IDs (zero message content, zero secrets)
 * that failed or were interrupted mid-push so they are automatically retried on reconnect.
 */
export function readPendingSyncThreadIds(
  uid: string,
  storage?: StorageLike | null
): string[] {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!uid || !store) return [];
  try {
    const raw = store.getItem(getPendingJournalKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (id): id is string => typeof id === 'string' && VALID_JOURNAL_ID_RE.test(id)
    );
  } catch {
    return [];
  }
}

export function recordPendingSyncThreadId(
  uid: string,
  threadId: string,
  storage?: StorageLike | null
): string[] {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!uid || !store || !VALID_JOURNAL_ID_RE.test(threadId)) return [];
  const current = new Set(readPendingSyncThreadIds(uid, store));
  current.add(threadId);
  const next = Array.from(current).slice(-300);
  try {
    store.setItem(getPendingJournalKey(uid), JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

export function clearPendingSyncThreadId(
  uid: string,
  threadId: string,
  storage?: StorageLike | null
): string[] {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!uid || !store) return [];
  const next = readPendingSyncThreadIds(uid, store).filter((id) => id !== threadId);
  try {
    if (next.length === 0) {
      store.removeItem(getPendingJournalKey(uid));
    } else {
      store.setItem(getPendingJournalKey(uid), JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
  return next;
}
