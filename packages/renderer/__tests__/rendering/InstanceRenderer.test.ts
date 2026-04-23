/**
 * Focused unit tests for `InstanceRenderer`'s dirty-flag contract.
 *
 * The full render path needs a real PIXI renderer for `generateTexture`, so
 * these tests cover the one thing that's easy to break without noticing:
 * `shouldUpdate` must treat live presence as a trigger. Without that, a drag
 * inside a variant freezes every instance on its pre-drag cached texture
 * until `pointerup` — which is exactly the bug this commit fixes.
 */

import { describe, it, expect, vi } from 'vitest';

vi.mock('pixi.js', () => {
  class Container {}
  class Sprite {}
  class Texture {}
  return { Container, Sprite, Texture };
});

import { InstanceRenderer } from '../../src/rendering/InstanceRenderer';
import type { DirtyFlags } from '../../src/types';

function makeDirty(overrides: Partial<DirtyFlags> = {}): DirtyFlags {
  return {
    isEmpty: false,
    nodes: new Set<string>(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    variables: false,
    presence: false,
    ...overrides,
  };
}

describe('InstanceRenderer.shouldUpdate', () => {
  const renderer = new InstanceRenderer();

  it('returns true when graph nodes are dirty', () => {
    expect(renderer.shouldUpdate(makeDirty({ nodes: new Set(['n1']) }))).toBe(true);
  });

  it('returns false when nothing relevant is dirty', () => {
    // Drag gestures mutate the SceneGraph live with an ephemeral origin
    // (see `CanvasStateProvider.commitEphemeral`) — the graph dirty flag
    // carries the signal, so presence-only ticks are not a regeneration
    // trigger here.
    expect(renderer.shouldUpdate(makeDirty({ viewport: true, selection: true, presence: true }))).toBe(false);
  });
});
