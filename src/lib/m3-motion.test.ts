import test from 'node:test';
import assert from 'node:assert/strict';
import {
  M3_SPRINGS,
  computeRippleGeometry,
  getM3ShapeMorphRadius,
  filterWorkspacesByCategory,
  getWorkspaceCategory,
} from './m3-motion.ts';
import { PLAYGROUND_WORKSPACES } from './types.ts';

test('M3_SPRINGS exposes valid positive spatial and effects spring physics', () => {
  for (const [name, cfg] of Object.entries(M3_SPRINGS)) {
    assert.equal(cfg.type, 'spring', `${name} must use spring physics`);
    assert.ok(cfg.stiffness > 0, `${name} stiffness must be positive`);
    assert.ok(cfg.damping > 0, `${name} damping must be positive`);
    assert.ok(cfg.mass > 0, `${name} mass must be positive`);
  }

  // Spatial springs should be under-damped (expressive bounce), effects springs should be heavily damped
  const spatialDampingRatio =
    M3_SPRINGS.expressiveDefaultSpatial.damping /
    (2 * Math.sqrt(M3_SPRINGS.expressiveDefaultSpatial.stiffness * M3_SPRINGS.expressiveDefaultSpatial.mass));
  const effectsDampingRatio =
    M3_SPRINGS.expressiveFastEffects.damping /
    (2 * Math.sqrt(M3_SPRINGS.expressiveFastEffects.stiffness * M3_SPRINGS.expressiveFastEffects.mass));

  assert.ok(spatialDampingRatio < 0.85, 'expressiveDefaultSpatial should allow subtle expressive bounce');
  assert.ok(effectsDampingRatio >= 0.95, 'expressiveFastEffects should be critically damped with no overshoot');
});

test('computeRippleGeometry covers farthest corner from pointer coordinates', () => {
  const rect = { left: 100, top: 50, width: 200, height: 60 };
  const cornerTap = computeRippleGeometry(rect, 110, 60);

  assert.equal(cornerTap.x, 10);
  assert.equal(cornerTap.y, 10);
  const farthestCornerDist = Math.hypot(190, 50);
  assert.ok(cornerTap.diameter >= farthestCornerDist * 2);

  // Keyboard activation (0, 0) centers the ripple
  const keyboardTap = computeRippleGeometry(rect, 0, 0);
  assert.equal(keyboardTap.x, 100);
  assert.equal(keyboardTap.y, 30);
  assert.ok(keyboardTap.diameter >= Math.hypot(100, 30) * 2);
});

test('getM3ShapeMorphRadius morphs buttons, FABs, and chips per M3 Expressive spec', () => {
  assert.equal(getM3ShapeMorphRadius('button', 'rest'), 9999);
  assert.equal(getM3ShapeMorphRadius('button', 'pressed'), 14);
  assert.equal(getM3ShapeMorphRadius('fab', 'rest'), 20);
  assert.equal(getM3ShapeMorphRadius('fab', 'hover'), 26);
  assert.equal(getM3ShapeMorphRadius('fab', 'pressed'), 14);
  assert.equal(getM3ShapeMorphRadius('chip', 'rest'), 14);
  assert.equal(getM3ShapeMorphRadius('chip', 'selected'), 9999);
});

test('filterWorkspacesByCategory covers all 11 workspaces and filters accurately', () => {
  assert.equal(PLAYGROUND_WORKSPACES.length, 11);

  const all = filterWorkspacesByCategory(PLAYGROUND_WORKSPACES, 'all', '');
  assert.equal(all.length, 11);

  const engineering = filterWorkspacesByCategory(PLAYGROUND_WORKSPACES, 'engineering', '');
  const creative = filterWorkspacesByCategory(PLAYGROUND_WORKSPACES, 'creative', '');
  const strategy = filterWorkspacesByCategory(PLAYGROUND_WORKSPACES, 'strategy', '');

  assert.equal(engineering.length + creative.length + strategy.length, 11);
  assert.equal(getWorkspaceCategory('code-chat'), 'engineering');
  assert.equal(getWorkspaceCategory('image-gen'), 'creative');
  assert.equal(getWorkspaceCategory('multi-agent'), 'strategy');

  const queryMatch = filterWorkspacesByCategory(PLAYGROUND_WORKSPACES, 'engineering', 'data');
  assert.equal(queryMatch.length, 1);
  assert.equal(queryMatch[0].id, 'data-analyst');
});
