// packages/renderer/__tests__/systems/LodSystem.test.ts
import { describe, it, expect, vi } from 'vitest';
import { LodSystem } from '../../src/systems/LodSystem';
import { FULL_DETAIL, type LodFlags } from '../../src/core/lod';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import type { DirtyFlags } from '../../src/types';

function makeDirty(over: Partial<DirtyFlags> = {}): DirtyFlags {
  return {
    isEmpty: false,
    nodes: new Set<string>(),
    nodeTouches: new Map(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    tokens: false,
    presence: false,
    ...over,
  };
}

function makeContext(initialScale: number) {
  const markAll = vi.fn();
  const viewport = { x: 0, y: 0, scale: initialScale };
  const lodFlags: LodFlags = { ...FULL_DETAIL };
  const context = {
    state: { getViewport: () => viewport },
    dirtyTracker: { markAll, flush: () => makeDirty(), markNode: () => {} },
    lodFlags,
  } as unknown as SharedEngineContext;
  return { context, markAll, viewport, lodFlags };
}

describe('LodSystem', () => {
  it('seeds lodFlags from the initial viewport on init', () => {
    const { context, lodFlags } = makeContext(0.05); // very far out
    new LodSystem().init(context);
    // text hidden at 0.05, shadows off, labels off, fills flat
    expect(lodFlags.showText).toBe(false);
    expect(lodFlags.showShadows).toBe(false);
    expect(lodFlags.showContainerLabels).toBe(false);
    expect(lodFlags.solidFills).toBe(true);
  });

  it('does nothing when the frame is not a viewport change (O(1) on pan)', () => {
    const { context, markAll } = makeContext(1);
    const sys = new LodSystem();
    sys.init(context);
    sys.update(makeDirty({ viewport: false, nodes: new Set(['a']) }));
    expect(markAll).not.toHaveBeenCalled();
  });

  it('does nothing on a viewport change that stays in the same band', () => {
    const { context, markAll, viewport } = makeContext(1);
    const sys = new LodSystem();
    sys.init(context);
    // 1 → 1.5 is still the [1, 2) band → same step → no markAll.
    viewport.scale = 1.5;
    sys.update(makeDirty({ viewport: true }));
    expect(markAll).not.toHaveBeenCalled();
  });

  it('updates flags without invalidating the scene when zoom crosses a boundary', () => {
    const { context, markAll, viewport, lodFlags } = makeContext(1);
    const sys = new LodSystem();
    sys.init(context);
    expect(lodFlags.showShadows).toBe(true);

    // Zoom well out, clearly below the shadow + label thresholds (and their
    // hysteresis dead-bands) but still above the text threshold.
    viewport.scale = 0.15;
    sys.update(makeDirty({ viewport: true }));

    expect(markAll).not.toHaveBeenCalled();
    expect(lodFlags.showShadows).toBe(false);
    expect(lodFlags.showContainerLabels).toBe(false);
    expect(lodFlags.solidFills).toBe(true);
    expect(lodFlags.showText).toBe(true); // text only hides VERY far out
  });

  it('restores flags without invalidating the scene when zooming back in', () => {
    const { context, markAll, viewport, lodFlags } = makeContext(0.15);
    const sys = new LodSystem();
    sys.init(context);
    expect(lodFlags.showShadows).toBe(false);

    viewport.scale = 1;
    sys.update(makeDirty({ viewport: true }));

    expect(markAll).not.toHaveBeenCalled();
    expect(lodFlags).toEqual(FULL_DETAIL);
  });

  it('does not flip flags when jittering within the hysteresis band at a threshold', () => {
    // Sit just above the shadow threshold (0.25), then jitter across it.
    const { context, markAll, viewport, lodFlags } = makeContext(0.26);
    const sys = new LodSystem();
    sys.init(context);
    expect(lodFlags.showShadows).toBe(true);

    // Jitter within ±5% of 0.25 (the dead-band is [0.2375, 0.2625]).
    for (const s of [0.255, 0.245, 0.26, 0.24, 0.2525]) {
      viewport.scale = s;
      sys.update(makeDirty({ viewport: true }));
    }
    // All within the hysteresis dead-band around the threshold → flag held ON.
    expect(markAll).not.toHaveBeenCalled();
    expect(lodFlags.showShadows).toBe(true);
  });
});
