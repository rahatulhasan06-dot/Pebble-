'use client';

import { WorkspaceId } from './types';

export type PrefetchTarget = WorkspaceId | 'playground' | 'models';

const prefetchedSet = new Set<PrefetchTarget>();

/**
 * Workspace views are statically bundled into the primary client bundle
 * to guarantee zero runtime ChunkLoadError failures.
 */
export function prefetchWorkspaceChunk(target: PrefetchTarget): void {
  if (typeof window === 'undefined') return;
  prefetchedSet.add(target);
}

export function scheduleIdleWorkspacePrefetch(): void {
  // No-op: workspace components are statically bundled.
}
