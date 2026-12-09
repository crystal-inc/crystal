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
  const getViewport = vi.fn(() => viewport);
  const context = {
    state: { getViewport },
    dirtyTracker: { markAll, flush: () => makeDirty(), markNode: () => {} },
    lodFlags,
  } as unknown as SharedEngineContext;
  return { context, getViewport, markAll, viewport, lodFlags };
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

    const dim = makeContext(0.15);
    const cold = new LodSystem();
    cold.init(dim.context);
    expect(dim.lodFlags.showShadows).toBe(false);
    dim.viewport.scale = 1;
    cold.update(makeDirty({ viewport: true }));
    expect(dim.lodFlags).toEqual(FULL_DETAIL);
    expect(dim.markAll).not.toHaveBeenCalled();
  });

  it('only reads viewport dirtiness and publishes changes without invalidating the scene', () => {
    const { context, getViewport, markAll, viewport, lodFlags } =
      makeContext(1);
    const system = new LodSystem();
    system.init(context);
    expect(lodFlags).toEqual(FULL_DETAIL);
    getViewport.mockClear();

    viewport.scale = 0.15;
    system.update(makeDirty({ viewport: false, nodes: new Set(['a']) }));
    expect(getViewport).not.toHaveBeenCalled();
    expect(lodFlags).toEqual(FULL_DETAIL);
    expect(markAll).not.toHaveBeenCalled();

    viewport.scale = 1.5;
    system.update(makeDirty({ viewport: true }));
    expect(lodFlags).toEqual(FULL_DETAIL);
    expect(markAll).not.toHaveBeenCalled();

    viewport.scale = 0.15;
    system.update(makeDirty({ viewport: true }));
    expect(lodFlags).toEqual({
      showShadows: false,
      showContainerLabels: false,
      solidFills: true,
      showText: true,
    });
    expect(markAll).not.toHaveBeenCalled();

    viewport.scale = 1;
    system.update(makeDirty({ viewport: true }));
    expect(lodFlags).toEqual(FULL_DETAIL);
    expect(markAll).not.toHaveBeenCalled();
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
