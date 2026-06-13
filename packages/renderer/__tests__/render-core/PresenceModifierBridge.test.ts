import { describe, it, expect } from 'vitest';
import {
  createPresenceModifierBridge,
  type ModifierSink,
  type BaseLocalBox,
} from '../../src/render-core/PresenceModifierBridge';
import type { GesturePresence, NodeTransformOverride } from '../../src/core/PresenceProvider';

/**
 * A recording {@link ModifierSink}: every call is appended to `calls` so a test
 * can assert the exact wasm-modifier traffic the bridge would emit, without a
 * real render-core module.
 */
type Call =
  | { kind: 'modifier'; id: number; tx: number; ty: number }
  | { kind: 'box'; id: number; x: number; y: number; w: number; h: number; rotation: number }
  | { kind: 'corner'; id: number; r0: number; r1: number; r2: number; r3: number }
  | { kind: 'clean' };

function recordingSink(): { sink: ModifierSink; calls: Call[] } {
  const calls: Call[] = [];
  const sink: ModifierSink = {
    setModifier: (id, tx, ty) => calls.push({ kind: 'modifier', id, tx, ty }),
    setModifierBox: (id, x, y, w, h, rotation) =>
      calls.push({ kind: 'box', id, x, y, w, h, rotation }),
    setModifierCorner: (id, r0, r1, r2, r3) =>
      calls.push({ kind: 'corner', id, r0, r1, r2, r3 }),
    cleanModifiers: () => calls.push({ kind: 'clean' }),
  };
  return { sink, calls };
}

/** Trivial resolver: maps `'a' → 1`, `'b' → 2`, everything else undefined. */
function resolver(id: string): number | undefined {
  const map: Record<string, number> = { a: 1, b: 2 };
  return map[id];
}

/** Committed local boxes for drag-delta math + missing-field fallback. */
function baseLocalBox(id: string): BaseLocalBox | undefined {
  const map: Record<string, BaseLocalBox> = {
    a: { x: 10, y: 20, width: 40, height: 50, rotation: 0 },
    b: { x: 100, y: 200, width: 80, height: 90, rotation: 0 },
  };
  return map[id];
}

function presence(
  kind: GesturePresence['kind'],
  overrides: Iterable<[string, NodeTransformOverride]>,
): GesturePresence {
  const map = new Map(overrides);
  return {
    gestureId: 'g1',
    kind,
    nodeIds: [...map.keys()],
    overrides: map,
  };
}

describe('PresenceModifierBridge', () => {
  it('dispatches resize → setModifierBox with the local box', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(
      presence('resize', [['a', { x: 5, y: 6, width: 40, height: 50, rotation: 0 }]]),
    );

    // Each apply re-applies from a clean slate, then sets the overrides.
    expect(calls).toEqual([
      { kind: 'clean' },
      { kind: 'box', id: 1, x: 5, y: 6, w: 40, h: 50, rotation: 0 },
    ]);
  });

  it('dispatches rotate → setModifierBox', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(
      presence('rotate', [['a', { x: 0, y: 0, width: 30, height: 30, rotation: 45 }]]),
    );

    expect(calls).toEqual([
      { kind: 'clean' },
      { kind: 'box', id: 1, x: 0, y: 0, w: 30, h: 30, rotation: 45 },
    ]);
  });

  it('dispatches scale → setModifierBox', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(
      presence('scale', [['a', { x: 1, y: 2, width: 80, height: 90, rotation: 10 }]]),
    );

    expect(calls).toEqual([
      { kind: 'clean' },
      { kind: 'box', id: 1, x: 1, y: 2, w: 80, h: 90, rotation: 10 },
    ]);
  });

  it('fills missing box fields from the committed base box', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    // A rotate that only carries rotation — x/y/w/h fall back to base a.
    bridge.apply(presence('rotate', [['a', { rotation: 90 }]]));

    expect(calls).toEqual([
      { kind: 'clean' },
      { kind: 'box', id: 1, x: 10, y: 20, w: 40, h: 50, rotation: 90 },
    ]);
  });

  it('dispatches corner-radius (scalar) → setModifierCorner as a 4-tuple', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(presence('corner-radius', [['a', { cornerRadius: 8 }]]));

    expect(calls).toEqual([
      { kind: 'clean' },
      { kind: 'corner', id: 1, r0: 8, r1: 8, r2: 8, r3: 8 },
    ]);
  });

  it('dispatches corner-radius (per-corner tuple) → setModifierCorner verbatim', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(presence('corner-radius', [['a', { cornerRadius: [1, 2, 3, 4] }]]));

    expect(calls).toEqual([
      { kind: 'clean' },
      { kind: 'corner', id: 1, r0: 1, r1: 2, r2: 3, r3: 4 },
    ]);
  });

  it('dispatches drag → setModifier with the translation delta (override − base)', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    // base a = (10, 20); override local (15, 26) → delta (5, 6).
    bridge.apply(presence('drag', [['a', { x: 15, y: 26 }]]));

    expect(calls).toEqual([
      { kind: 'clean' },
      { kind: 'modifier', id: 1, tx: 5, ty: 6 },
    ]);
  });

  it('emits one modifier call per overridden id for multi-id gestures', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(
      presence('resize', [
        ['a', { x: 0, y: 0, width: 10, height: 10, rotation: 0 }],
        ['b', { x: 5, y: 5, width: 20, height: 20, rotation: 0 }],
      ]),
    );

    expect(calls).toContainEqual({ kind: 'clean' });
    expect(calls).toContainEqual({ kind: 'box', id: 1, x: 0, y: 0, w: 10, h: 10, rotation: 0 });
    expect(calls).toContainEqual({ kind: 'box', id: 2, x: 5, y: 5, w: 20, h: 20, rotation: 0 });
    // Exactly: one clean + two boxes.
    expect(calls).toHaveLength(3);
  });

  it('cleans on null presence (gesture ended)', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    // First a live gesture, then end it.
    bridge.apply(presence('resize', [['a', { x: 0, y: 0, width: 10, height: 10, rotation: 0 }]]));
    calls.length = 0;
    bridge.apply(null);

    expect(calls).toEqual([{ kind: 'clean' }]);
  });

  it('does not re-emit clean for repeated null applies (idle)', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(null);
    bridge.apply(null);

    // First null while already idle still cleans once (start-from-unknown), but a
    // second null is a no-op — no modifier traffic when nothing is active.
    expect(calls).toEqual([{ kind: 'clean' }]);
  });

  it('skips ids the resolver cannot intern', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(
      presence('resize', [['unknown', { x: 0, y: 0, width: 10, height: 10, rotation: 0 }]]),
    );

    // Only the clean fired — the unresolvable id produced no box call.
    expect(calls).toEqual([{ kind: 'clean' }]);
  });

  it('skips a drag id whose base box is unknown (no delta computable)', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, () => undefined);

    bridge.apply(presence('drag', [['a', { x: 15, y: 26 }]]));

    expect(calls).toEqual([{ kind: 'clean' }]);
  });

  it('skips a box dispatch when neither override nor base supplies the dims', () => {
    const { sink, calls } = recordingSink();
    // base resolver returns undefined → no fallback dims available.
    const bridge = createPresenceModifierBridge(sink, resolver, () => undefined);

    bridge.apply(presence('resize', [['a', { x: 5, y: 6, rotation: 0 }]]));

    expect(calls).toEqual([{ kind: 'clean' }]);
  });
});
