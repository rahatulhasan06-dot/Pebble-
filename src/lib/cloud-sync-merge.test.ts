import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeChatThreadsWithConflictResolution,
  readPendingSyncThreadIds,
  recordPendingSyncThreadId,
  clearPendingSyncThreadId,
  StorageLike,
} from './cloud-sync-merge';
import { ChatThread } from './types';

function createMockStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

describe('cloud-sync-merge', () => {
  it('merges divergent offline messages on the same thread without losing either device', () => {
    const now = 1_700_000_000_000;
    const localThread: ChatThread = {
      id: 'thread_shared',
      workspaceId: 'default',
      title: 'Updated Title (Local)',
      updatedAt: now - 1000,
      messages: [
        { id: 'm1', role: 'user', content: 'Hello', timestamp: now - 5000, modelCustomName: 'Gemini' },
        { id: 'm2_local', role: 'assistant', content: 'Offline reply A', timestamp: now - 3000, modelCustomName: 'Gemini' },
      ],
    };
    const cloudThread: ChatThread = {
      id: 'thread_shared',
      workspaceId: 'default',
      title: 'Old Title (Cloud)',
      updatedAt: now - 2000,
      messages: [
        { id: 'm1', role: 'user', content: 'Hello', timestamp: now - 5000, modelCustomName: 'Gemini' },
        { id: 'm2_cloud', role: 'user', content: 'Follow-up from phone', timestamp: now - 2000, modelCustomName: 'Gemini' },
      ],
    };

    const { threads, conflictsResolved } = mergeChatThreadsWithConflictResolution(
      [localThread],
      [cloudThread],
      now
    );

    assert.equal(conflictsResolved, 1);
    assert.equal(threads.length, 1);
    assert.equal(threads[0].title, 'Updated Title (Local)');
    assert.deepEqual(
      threads[0].messages.map((m) => m.id),
      ['m1', 'm2_local', 'm2_cloud']
    );
  });

  it('tracks and clears interrupted-sync pending thread IDs without storing message data', () => {
    const store = createMockStorage();
    recordPendingSyncThreadId('user_1', 'thread_alpha', store);
    recordPendingSyncThreadId('user_1', 'thread_beta', store);
    recordPendingSyncThreadId('user_1', '../invalid-id', store);

    assert.deepEqual(readPendingSyncThreadIds('user_1', store), [
      'thread_alpha',
      'thread_beta',
    ]);

    clearPendingSyncThreadId('user_1', 'thread_alpha', store);
    assert.deepEqual(readPendingSyncThreadIds('user_1', store), ['thread_beta']);

    clearPendingSyncThreadId('user_1', 'thread_beta', store);
    assert.deepEqual(readPendingSyncThreadIds('user_1', store), []);
  });
});
