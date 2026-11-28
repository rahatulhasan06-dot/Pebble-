import type { WorkspaceDefinition, WorkspaceId } from './types';

export interface M3SpringConfig {
  type: 'spring';
  stiffness: number;
  damping: number;
  mass: number;
}

/**
 * Material 3 Expressive Motion Scheme (Spatial & Effects spring physics).
 * Spatial springs allow controlled expressive overshoot for position, scale, and shape morphs.
 * Effects springs are critically damped for crisp opacity and color transitions.
 */
export const M3_SPRINGS = {
  expressiveFastSpatial: {
    type: 'spring',
    stiffness: 760,
    damping: 32,
    mass: 1,
  },
  expressiveDefaultSpatial: {
    type: 'spring',
    stiffness: 380,
    damping: 26,
    mass: 1,
  },
  expressiveSlowSpatial: {
    type: 'spring',
    stiffness: 220,
    damping: 24,
    mass: 1,
  },
  expressiveFastEffects: {
    type: 'spring',
    stiffness: 1200,
    damping: 68,
    mass: 1,
  },
  expressiveDefaultEffects: {
    type: 'spring',
    stiffness: 600,
    damping: 48,
    mass: 1,
  },
} as const satisfies Record<string, M3SpringConfig>;

export interface RippleRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface RippleGeometry {
  x: number;
  y: number;
  diameter: number;
}

/**
 * Computes pointer-origin ripple coordinates and the minimum diameter required
 * to smoothly cover the farthest corner of the interactive surface.
 * Falls back to centered origin for keyboard activation (0, 0 coordinates).
 */
export function computeRippleGeometry(
  rect: RippleRect,
  clientX: number,
  clientY: number
): RippleGeometry {
  const safeWidth = Math.max(rect.width, 1);
  const safeHeight = Math.max(rect.height, 1);
  const isKeyboardOrSyntheticZero = clientX === 0 && clientY === 0;

  const localX = isKeyboardOrSyntheticZero
    ? safeWidth / 2
    : Math.min(Math.max(clientX - rect.left, 0), safeWidth);
  const localY = isKeyboardOrSyntheticZero
    ? safeHeight / 2
    : Math.min(Math.max(clientY - rect.top, 0), safeHeight);

  const distTopLeft = Math.hypot(localX, localY);
  const distTopRight = Math.hypot(safeWidth - localX, localY);
  const distBottomLeft = Math.hypot(localX, safeHeight - localY);
  const distBottomRight = Math.hypot(safeWidth - localX, safeHeight - localY);

  const maxRadius = Math.max(
    distTopLeft,
    distTopRight,
    distBottomLeft,
    distBottomRight
  );

  return {
    x: Math.round(localX * 100) / 100,
    y: Math.round(localY * 100) / 100,
    diameter: Math.ceil(maxRadius * 2),
  };
}

export type M3MorphVariant = 'button' | 'fab' | 'card' | 'chip';
export type M3InteractionState = 'rest' | 'hover' | 'pressed' | 'selected';

/**
 * Returns Material 3 Expressive corner radii (in px) for shape-morphing controls.
 */
export function getM3ShapeMorphRadius(
  variant: M3MorphVariant,
  state: M3InteractionState
): number {
  switch (variant) {
    case 'button':
      if (state === 'pressed') return 14;
      return 9999;
    case 'fab':
      if (state === 'pressed') return 14;
      if (state === 'hover') return 26;
      return 20;
    case 'card':
      if (state === 'pressed') return 22;
      if (state === 'selected') return 28;
      return 28;
    case 'chip':
      if (state === 'selected') return 9999;
      if (state === 'pressed') return 10;
      return 14;
  }
}

export type PlaygroundCategory =
  | 'all'
  | 'engineering'
  | 'creative'
  | 'strategy';

export const PLAYGROUND_CATEGORY_OPTIONS: Array<{
  id: PlaygroundCategory;
  label: string;
}> = [
  { id: 'all', label: 'All Workspaces' },
  { id: 'engineering', label: 'Build & Data' },
  { id: 'creative', label: 'Create Media' },
  { id: 'strategy', label: 'Research & Ops' },
];

const WORKSPACE_CATEGORY_MAP: Record<
  Exclude<WorkspaceId, 'default'>,
  Exclude<PlaygroundCategory, 'all'>
> = {
  'code-chat': 'engineering',
  'data-analyst': 'engineering',
  documentation: 'engineering',
  'prompt-engineer': 'engineering',
  'image-gen': 'creative',
  'video-gen': 'creative',
  'voice-gen': 'creative',
  'tutor-learning': 'strategy',
  'business-manager': 'strategy',
  'web-research': 'strategy',
  'multi-agent': 'strategy',
};

export function getWorkspaceCategory(
  id: WorkspaceId
): Exclude<PlaygroundCategory, 'all'> {
  if (id === 'default') return 'strategy';
  return WORKSPACE_CATEGORY_MAP[id] ?? 'strategy';
}

export function filterWorkspacesByCategory(
  workspaces: WorkspaceDefinition[],
  category: PlaygroundCategory,
  searchQuery: string
): WorkspaceDefinition[] {
  const q = searchQuery.trim().toLowerCase();
  return workspaces.filter((ws) => {
    if (category !== 'all' && getWorkspaceCategory(ws.id) !== category) {
      return false;
    }
    if (!q) return true;
    return (
      ws.title.toLowerCase().includes(q) ||
      ws.description.toLowerCase().includes(q) ||
      ws.specialtyBadge.toLowerCase().includes(q)
    );
  });
}
