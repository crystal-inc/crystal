import { perCornerValue, uniformValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  createPresenceModifierBridge,
  type ModifierSink,
  type BaseLocalBox,
} from '../../../src/render-core/preview/PresenceModifierBridge';
import type {
  GesturePresence,
  NodeComponentOverride,
} from '../../../src/core/PresenceProvider';

/**
 * A recording {@link ModifierSink}: every call is appended to `calls` so a test
 * can assert the exact wasm-modifier traffic the bridge would emit, without a
 * real render-core module.
 */
type Call =
  | { kind: 'modifier'; id: number; tx: number; ty: number }
  | {
      kind: 'box';
      id: number;
      x: number;
      y: number;
      w: number;
      h: number;
      rotation: number;
      skew: number;
      flipHorizontal: boolean;
    }
  | {
      kind: 'corner';
      id: number;
      r0: number;
      r1: number;
      r2: number;
      r3: number;
    }
  | { kind: 'group'; ids: number[]; tx: number; ty: number }
  | { kind: 'group-update'; tx: number; ty: number }
  | { kind: 'clean' };

function recordingSink(): { sink: ModifierSink; calls: Call[] } {
  const calls: Call[] = [];
  const sink: ModifierSink = {
    setModifier: (id, tx, ty) => calls.push({ kind: 'modifier', id, tx, ty }),
    setModifierBox: (id, x, y, w, h, rotation, skew, flipHorizontal) =>
      calls.push({
        kind: 'box',
        id,
        x,
        y,
        w,
        h,
        rotation,
        skew,
        flipHorizontal,
      }),
    setModifierCorner: (id, r0, r1, r2, r3) =>
      calls.push({ kind: 'corner', id, r0, r1, r2, r3 }),
    cleanModifiers: () => calls.push({ kind: 'clean' }),
  };
  return { sink, calls };
}

function groupedRecordingSink(): { sink: ModifierSink; calls: Call[] } {
  const recorded = recordingSink();
  recorded.sink.setModifierGroup = (ids, tx, ty) =>
    recorded.calls.push({ kind: 'group', ids: [...ids], tx, ty });
  recorded.sink.updateModifierGroup = (tx, ty) =>
    recorded.calls.push({ kind: 'group-update', tx, ty });
  return recorded;
}

/** Trivial resolver for the fixture's three nodes. */
function resolver(id: string): number | undefined {
  const map: Record<string, number> = { a: 1, b: 2, c: 3 };
  return map[id];
}

/** Committed local boxes for drag-delta math + missing-field fallback. */
function baseLocalBox(id: string): BaseLocalBox | undefined {
  const map: Record<string, BaseLocalBox> = {
    a: {
      x: 10,
      y: 20,
      width: 40,
      height: 50,
      rotation: 0,
      skew: 0,
      flipHorizontal: false,
    },
    b: {
      x: 100,
      y: 200,
      width: 80,
      height: 90,
      rotation: 0,
      skew: 0,
      flipHorizontal: false,
    },
    c: {
      x: 200,
      y: 300,
      width: 60,
      height: 70,
      rotation: 0,
      skew: 0,
      flipHorizontal: false,
    },
  };
  return map[id];
}

/**
 * Build a full-transform override. Drag reads x/y as true world values. Box
 * gestures read x/y and rotation as the hybrid slots documented by
 * NodeComponentOverride; their simple root-like tests make those slots equal
 * the supplied local values. The remaining fields are inert for drag.
 */
function boxOverride(
  x: number,
  y: number,
  width: number,
  height: number,
  rotation: number,
): NodeComponentOverride {
  return { transform: { x, y, width, height, rotation } };
}

function presence(
  kind: GesturePresence['kind'],
  overrides: Iterable<[string, NodeComponentOverride]>,
  gestureId = 'g1',
): GesturePresence {
  const map = new Map(overrides);
  return {
    gestureId,
    kind,
    nodeIds: [...map.keys()],
    overrides: map,
  };
}

describe('PresenceModifierBridge', () => {
  it('groups a rigid fractional drag using the exact f32 values received by both hosts', () => {
    const { sink, calls } = groupedRecordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);
    const dx = 5.017125;
    const dy = -3.017125;
    const expectedX = Math.fround(10 + dx - 10);
    const expectedY = Math.fround(20 + dy - 20);
    // Subtracting different committed positions recovers different doubles,
    // although the native codec and WASM ABI send the identical f32 delta.
    expect(10 + dx - 10).not.toBe(100 + dx - 100);
    expect(Math.fround(100 + dx - 100)).toBe(expectedX);
    bridge.apply(
      presence('drag', [
        ['a', boxOverride(10 + dx, 20 + dy, 40, 50, 0)],
        ['b', boxOverride(100 + dx, 200 + dy, 80, 90, 0)],
      ]),
    );
    expect(calls).toEqual([
      { kind: 'clean' },
      { kind: 'group', ids: [1, 2], tx: expectedX, ty: expectedY },
    ]);
  });

  it('keeps translations with different f32 values separate even when their difference is tiny', () => {
    const { sink, calls } = groupedRecordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);
    const dx = 5.017125;
    const otherDx = dx + 0.000001;
    expect(Math.fround(dx)).not.toBe(Math.fround(otherDx));
    bridge.apply(
      presence('drag', [
        ['a', boxOverride(10 + dx, 20, 40, 50, 0)],
        ['b', boxOverride(100 + otherDx, 200, 80, 90, 0)],
      ]),
    );
    expect(calls.map((call) => call.kind)).toEqual([
      'clean',
      'modifier',
      'modifier',
    ]);
  });

  it('sends shared drag membership once and only scalar updates afterwards', () => {
    const { sink, calls } = groupedRecordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(
      presence('drag', [
        ['a', boxOverride(15, 26, 40, 50, 0)],
        ['b', boxOverride(105, 206, 80, 90, 0)],
      ]),
    );
    expect(calls).toEqual([
      { kind: 'clean' },
      { kind: 'group', ids: [1, 2], tx: 5, ty: 6 },
    ]);

    calls.length = 0;
    bridge.apply(
      presence('drag', [
        ['a', boxOverride(18, 29, 40, 50, 0)],
        ['b', boxOverride(108, 209, 80, 90, 0)],
      ]),
    );
    expect(calls).toEqual([{ kind: 'group-update', tx: 8, ty: 9 }]);
  });

  it('restarts a shared group when equal-sized membership changes', () => {
    const { sink, calls } = groupedRecordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(
      presence('drag', [
        ['a', boxOverride(15, 26, 40, 50, 0)],
        ['b', boxOverride(105, 206, 80, 90, 0)],
      ]),
    );
    calls.length = 0;

    bridge.apply(
      presence('drag', [
        ['a', boxOverride(18, 29, 40, 50, 0)],
        ['c', boxOverride(208, 309, 60, 70, 0)],
      ]),
    );

    expect(calls).toEqual([
      { kind: 'clean' },
      { kind: 'group', ids: [1, 3], tx: 8, ty: 9 },
    ]);
  });

  it('cleans and materializes every node when a shared drag becomes heterogeneous', () => {
    const { sink, calls } = groupedRecordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(
      presence('drag', [
        ['a', boxOverride(15, 26, 40, 50, 0)],
        ['b', boxOverride(105, 206, 80, 90, 0)],
      ]),
    );
    calls.length = 0;

    bridge.apply(
      presence('drag', [
        ['a', boxOverride(15, 26, 40, 50, 0)],
        ['b', boxOverride(110, 210, 80, 90, 0)],
      ]),
    );

    expect(calls).toEqual([
      { kind: 'clean' },
      { kind: 'modifier', id: 1, tx: 5, ty: 6 },
      { kind: 'modifier', id: 2, tx: 10, ty: 10 },
    ]);
  });

  it('cleans and starts one group when heterogeneous drag values converge', () => {
    const { sink, calls } = groupedRecordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(
      presence('drag', [
        ['a', boxOverride(15, 26, 40, 50, 0)],
        ['b', boxOverride(110, 210, 80, 90, 0)],
      ]),
    );
    calls.length = 0;

    bridge.apply(
      presence('drag', [
        ['a', boxOverride(15, 26, 40, 50, 0)],
        ['b', boxOverride(105, 206, 80, 90, 0)],
      ]),
    );

    expect(calls).toEqual([
      { kind: 'clean' },
      { kind: 'group', ids: [1, 2], tx: 5, ty: 6 },
    ]);
  });

  it('dispatches a local-transform override verbatim through setModifierBox', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(
      sink,
      resolver,
      baseLocalBox,
      () => ({ x: 900, y: -700 }),
      () => ({ rotation: -120 }),
      () => ({ x: 500, y: 400 }),
    );

    bridge.apply(
      presence('local-transform', [
        [
          'a',
          {
            transform: {
              x: 15,
              y: -26,
              width: 64,
              height: 33,
              rotation: 47,
              skew: -12,
              flipHorizontal: true,
            },
          },
        ],
      ]),
    );

    expect(calls).toEqual([
      { kind: 'clean' },
      {
        kind: 'box',
        id: 1,
        x: 15,
        y: -26,
        w: 64,
        h: 33,
        rotation: 47,
        skew: -12,
        flipHorizontal: true,
      },
    ]);
  });

  it('dispatches creation geometry in parent-local space and cleans it up', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(
      sink,
      resolver,
      baseLocalBox,
      () => ({ x: 900, y: -700 }),
      () => ({ rotation: -120 }),
      () => ({ x: 500, y: 400 }),
    );

    bridge.apply(
      presence('creation', [
        [
          'a',
          {
            transform: {
              x: 15,
              y: -26,
              width: 64,
              height: 33,
              rotation: 47,
              skew: -12,
              flipHorizontal: true,
            },
          },
        ],
      ]),
    );
    bridge.apply(null);

    expect(calls).toEqual([
      { kind: 'clean' },
      {
        kind: 'box',
        id: 1,
        x: 15,
        y: -26,
        w: 64,
        h: 33,
        rotation: 47,
        skew: -12,
        flipHorizontal: true,
      },
      { kind: 'clean' },
    ]);
  });

  it('roundtrip: every finite hybrid box encoding decodes to its target local transform', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('resize', 'rotate', 'scale'),
        fc.record({
          committedX: fc.integer({ min: -2_000, max: 2_000 }),
          committedY: fc.integer({ min: -2_000, max: 2_000 }),
          committedRotation: fc.integer({ min: -720, max: 720 }),
          committedWorldRotation: fc.integer({ min: -180, max: 179 }),
          offsetX: fc.integer({ min: -2_000, max: 2_000 }),
          offsetY: fc.integer({ min: -2_000, max: 2_000 }),
          targetX: fc.integer({ min: -2_000, max: 2_000 }),
          targetY: fc.integer({ min: -2_000, max: 2_000 }),
          targetWidth: fc.integer({ min: 0, max: 2_000 }),
          targetHeight: fc.integer({ min: 0, max: 2_000 }),
          rotationDelta: fc.integer({ min: -179, max: 179 }),
          targetSkew: fc.integer({ min: -89, max: 89 }),
          targetFlip: fc.boolean(),
        }),
        (kind, sample) => {
          const { sink, calls } = recordingSink();
          const committed = {
            x: sample.committedX,
            y: sample.committedY,
            width: 40,
            height: 50,
            rotation: sample.committedRotation,
            skew: 0,
            flipHorizontal: false,
          };
          const targetRotation =
            sample.committedRotation + sample.rotationDelta;
          const bridge = createPresenceModifierBridge(
            sink,
            resolver,
            () => committed,
            () => ({ x: sample.offsetX, y: sample.offsetY }),
            () => ({ rotation: sample.committedWorldRotation }),
          );

          bridge.apply(
            presence(kind, [
              [
                'a',
                {
                  transform: {
                    x: sample.targetX + sample.offsetX,
                    y: sample.targetY + sample.offsetY,
                    width: sample.targetWidth,
                    height: sample.targetHeight,
                    rotation:
                      sample.committedWorldRotation -
                      sample.committedRotation +
                      targetRotation,
                    skew: sample.targetSkew,
                    flipHorizontal: sample.targetFlip,
                  },
                },
              ],
            ]),
          );

          expect(calls.find((call) => call.kind === 'box')).toEqual({
            kind: 'box',
            id: 1,
            x: sample.targetX,
            y: sample.targetY,
            w: sample.targetWidth,
            h: sample.targetHeight,
            rotation: targetRotation,
            skew: sample.targetSkew,
            flipHorizontal: sample.targetFlip,
          });
        },
      ),
    );
  });

  it.each(['resize', 'rotate', 'scale'] as const)(
    'decodes %s hybrid rotation with the wrapped world delta before setModifierBox',
    (kind) => {
      const { sink, calls } = recordingSink();
      const committedLocal = () => ({
        x: 10,
        y: 20,
        width: 40,
        height: 50,
        rotation: 170,
        skew: -8,
        flipHorizontal: true,
      });
      const committedOffset = () => ({ x: 100, y: 50 });
      const committedWorld = () => ({
        x: 0,
        y: 0,
        rotation: -170,
        skew: 0,
        scaleX: 1,
        scaleY: 1,
      });
      const bridge = createPresenceModifierBridge(
        sink,
        resolver,
        committedLocal,
        committedOffset,
        committedWorld,
      );

      // Target local rotation -175° is transported as
      // committedWorld(-170) - committedLocal(170) + target(-175) = -515.
      // The inverse is 170 + wrap(-515 - -170) = 185, the same orientation as
      // the canonical -175 committed value without a seam-dependent full turn.
      bridge.apply(
        presence(kind, [
          [
            'a',
            {
              transform: {
                x: 115,
                y: 76,
                width: 64,
                height: 33,
                rotation: -515,
                skew: 12,
                flipHorizontal: false,
              },
            },
          ],
        ]),
      );

      expect(calls).toEqual([
        { kind: 'clean' },
        {
          kind: 'box',
          id: 1,
          x: 15,
          y: 26,
          w: 64,
          h: 33,
          rotation: 185,
          skew: 12,
          flipHorizontal: false,
        },
      ]);
    },
  );

  it('dispatches resize → setModifierBox with the local box', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(presence('resize', [['a', boxOverride(5, 6, 40, 50, 0)]]));

    // Each apply re-applies from a clean slate, then sets the overrides. Committed
    // parent = root (offset 0), so the world box x/y pass through as local x/y.
    expect(calls).toEqual([
      { kind: 'clean' },
      {
        kind: 'box',
        id: 1,
        x: 5,
        y: 6,
        w: 40,
        h: 50,
        rotation: 0,
        skew: 0,
        flipHorizontal: false,
      },
    ]);
  });

  it('resize with a committed-parent offset: world box x/y convert to committed-local', () => {
    const { sink, calls } = recordingSink();
    // Node 'a' committed inside a frame at world (100, 50). The override box x/y are
    // WORLD; set_modifier_box wants LOCAL, so the bridge subtracts the committed
    // offset: x = 115−100 = 15, y = 76−50 = 26. Size/rotation are unaffected.
    const committedOffset = (id: string) =>
      id === 'a' ? { x: 100, y: 50 } : { x: 0, y: 0 };
    const bridge = createPresenceModifierBridge(
      sink,
      resolver,
      baseLocalBox,
      committedOffset,
    );

    bridge.apply(presence('resize', [['a', boxOverride(115, 76, 40, 50, 0)]]));

    expect(calls).toEqual([
      { kind: 'clean' },
      {
        kind: 'box',
        id: 1,
        x: 15,
        y: 26,
        w: 40,
        h: 50,
        rotation: 0,
        skew: 0,
        flipHorizontal: false,
      },
    ]);
  });

  it('box decoding ignores a different effective drag parent and uses the committed offset', () => {
    const { sink, calls } = recordingSink();
    const effectiveDragOffset = () => ({ x: 900, y: 800 });
    const committedWorld = () => ({ rotation: 0 });
    const committedOffset = () => ({ x: 100, y: 50 });
    const bridge = createPresenceModifierBridge(
      sink,
      resolver,
      baseLocalBox,
      effectiveDragOffset,
      committedWorld,
      committedOffset,
    );

    bridge.apply(presence('resize', [['a', boxOverride(115, 76, 40, 50, 0)]]));

    expect(calls).toEqual([
      { kind: 'clean' },
      {
        kind: 'box',
        id: 1,
        x: 15,
        y: 26,
        w: 40,
        h: 50,
        rotation: 0,
        skew: 0,
        flipHorizontal: false,
      },
    ]);
  });

  /**
   * A multi-selection resize SHEARS a member that sits at an angle to the
   * selection box and MIRRORS it once the drag passes the anchor. Both are
   * fields of the override's transform, and both must reach render-core or the
   * canvas draws a rectangle where the document holds a parallelogram and
   * shows the reflection only on release.
   */
  it('carries the override shear and mirror bit onto the box call', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(
      presence('resize', [
        [
          'a',
          {
            transform: {
              x: 5,
              y: 6,
              width: 40,
              height: 50,
              rotation: 30,
              skew: -12.5,
              flipHorizontal: true,
            },
          },
        ],
      ]),
    );

    expect(calls).toEqual([
      { kind: 'clean' },
      {
        kind: 'box',
        id: 1,
        x: 5,
        y: 6,
        w: 40,
        h: 50,
        rotation: 30,
        skew: -12.5,
        flipHorizontal: true,
      },
    ]);
  });

  /**
   * A gesture that does not touch the shear leaves the COMMITTED one showing —
   * the same fallback every other box field takes. `skew` and `flipHorizontal`
   * are OPTIONAL on a transform, so an override can legitimately arrive without
   * them; the node here is committed sheared and mirrored.
   */
  it('falls back to the committed shear and mirror when the override omits them', () => {
    const { sink, calls } = recordingSink();
    const shearedBase = (id: string): BaseLocalBox | undefined =>
      id === 'a'
        ? {
            x: 10,
            y: 20,
            width: 40,
            height: 50,
            rotation: 0,
            skew: 18,
            flipHorizontal: true,
          }
        : baseLocalBox(id);
    const bridge = createPresenceModifierBridge(sink, resolver, shearedBase);

    bridge.apply(presence('resize', [['a', boxOverride(10, 20, 99, 50, 0)]]));

    expect(calls).toEqual([
      { kind: 'clean' },
      {
        kind: 'box',
        id: 1,
        x: 10,
        y: 20,
        w: 99,
        h: 50,
        rotation: 0,
        skew: 18,
        flipHorizontal: true,
      },
    ]);
  });

  /**
   * The diff is what keeps an unchanged frame free of FFI calls, and it has to
   * see the two new fields: a frame that changes ONLY the shear (a rotated
   * member stretched a little further) must still be re-sent.
   */
  it('re-sends a box whose only change is the shear', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);
    const at = (skew: number, flipHorizontal: boolean) =>
      presence('resize', [
        [
          'a',
          {
            transform: {
              x: 0,
              y: 0,
              width: 10,
              height: 10,
              rotation: 0,
              skew,
              flipHorizontal,
            },
          },
        ],
      ]);

    bridge.apply(at(0, false));
    calls.length = 0;
    bridge.apply(at(0, false)); // byte-identical → no traffic
    expect(calls).toEqual([]);

    bridge.apply(at(-7, false)); // shear moved
    expect(calls).toEqual([
      {
        kind: 'box',
        id: 1,
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        rotation: 0,
        skew: -7,
        flipHorizontal: false,
      },
    ]);

    calls.length = 0;
    bridge.apply(at(-7, true)); // mirror flipped
    expect(calls).toEqual([
      {
        kind: 'box',
        id: 1,
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        rotation: 0,
        skew: -7,
        flipHorizontal: true,
      },
    ]);
  });

  it('dispatches rotate → setModifierBox', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(presence('rotate', [['a', boxOverride(0, 0, 30, 30, 45)]]));

    expect(calls).toEqual([
      { kind: 'clean' },
      {
        kind: 'box',
        id: 1,
        x: 0,
        y: 0,
        w: 30,
        h: 30,
        rotation: 45,
        skew: 0,
        flipHorizontal: false,
      },
    ]);
  });

  it('dispatches scale → setModifierBox', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(presence('scale', [['a', boxOverride(1, 2, 80, 90, 10)]]));

    expect(calls).toEqual([
      { kind: 'clean' },
      {
        kind: 'box',
        id: 1,
        x: 1,
        y: 2,
        w: 80,
        h: 90,
        rotation: 10,
        skew: 0,
        flipHorizontal: false,
      },
    ]);
  });

  it('fills every box field from the committed base when the override omits the transform', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    // A box gesture whose override carries no transform component — every field
    // (x/y/w/h/rotation) falls back to the committed base box for 'a'.
    bridge.apply(presence('rotate', [['a', {}]]));

    expect(calls).toEqual([
      { kind: 'clean' },
      {
        kind: 'box',
        id: 1,
        x: 10,
        y: 20,
        w: 40,
        h: 50,
        rotation: 0,
        skew: 0,
        flipHorizontal: false,
      },
    ]);
  });

  it('dispatches corner-radius (scalar) → setModifierCorner as a 4-tuple', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(
      presence('corner-radius', [
        ['a', { cornerRadius: { cornerRadius: uniformValue(8) } }],
      ]),
    );

    expect(calls).toEqual([
      { kind: 'clean' },
      { kind: 'corner', id: 1, r0: 8, r1: 8, r2: 8, r3: 8 },
    ]);
  });

  it('dispatches corner-radius (per-corner tuple) → setModifierCorner verbatim', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(
      presence('corner-radius', [
        [
          'a',
          {
            cornerRadius: {
              cornerRadius: perCornerValue({
                topLeft: 1,
                topRight: 2,
                bottomRight: 3,
                bottomLeft: 4,
              }),
            },
          },
        ],
      ]),
    );

    expect(calls).toEqual([
      { kind: 'clean' },
      { kind: 'corner', id: 1, r0: 1, r1: 2, r2: 3, r3: 4 },
    ]);
  });

  it('dispatches drag → setModifier with the translation delta (world override − committed)', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    // base a = (10, 20); WORLD override (15, 26), committed parent = root (offset 0)
    // → delta = world − offset − base = (5, 6).
    bridge.apply(presence('drag', [['a', boxOverride(15, 26, 40, 50, 0)]]));

    expect(calls).toEqual([
      { kind: 'clean' },
      { kind: 'modifier', id: 1, tx: 5, ty: 6 },
    ]);
  });

  it('drag with a committed-parent offset: world override re-anchors to a committed-local delta', () => {
    const { sink, calls } = recordingSink();
    // Node 'a' is committed INSIDE a frame at world (100, 50); base (10, 20) is
    // frame-local. The override is WORLD (115, 76). render-core draws under the
    // committed parent, so the bridge subtracts the committed offset:
    //   tx = world − committedOffset − base = (115−100−10, 76−50−20) = (5, 6).
    // This is the drag-into/out-of-frame correctness: the world target is parent-
    // agnostic, re-anchored to whatever frame the core actually draws in.
    const committedOffset = (id: string) =>
      id === 'a' ? { x: 100, y: 50 } : { x: 0, y: 0 };
    const bridge = createPresenceModifierBridge(
      sink,
      resolver,
      baseLocalBox,
      committedOffset,
    );

    bridge.apply(presence('drag', [['a', boxOverride(115, 76, 40, 50, 0)]]));

    expect(calls).toEqual([
      { kind: 'clean' },
      { kind: 'modifier', id: 1, tx: 5, ty: 6 },
    ]);
  });

  it('drag with no committed-parent offset (root default): world override = plain delta off base', () => {
    const { sink, calls } = recordingSink();
    // Default committedParentOffset = root (0, 0): tx = world − base.
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(presence('drag', [['a', boxOverride(15, 26, 40, 50, 0)]]));

    expect(calls).toEqual([
      { kind: 'clean' },
      { kind: 'modifier', id: 1, tx: 5, ty: 6 },
    ]);
  });

  it('drag override with no transform component → zero translation (tx/ty 0)', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    // No transform on the override → both axes fall to the no-translation guard.
    // The base box IS known, so the id is still dispatched (a zero modifier).
    bridge.apply(presence('drag', [['a', {}]]));

    expect(calls).toEqual([
      { kind: 'clean' },
      { kind: 'modifier', id: 1, tx: 0, ty: 0 },
    ]);
  });

  it('emits one modifier call per overridden id for multi-id gestures', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(
      presence('resize', [
        ['a', boxOverride(0, 0, 10, 10, 0)],
        ['b', boxOverride(5, 5, 20, 20, 0)],
      ]),
    );

    expect(calls).toContainEqual({ kind: 'clean' });
    expect(calls).toContainEqual({
      kind: 'box',
      id: 1,
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      rotation: 0,
      skew: 0,
      flipHorizontal: false,
    });
    expect(calls).toContainEqual({
      kind: 'box',
      id: 2,
      x: 5,
      y: 5,
      w: 20,
      h: 20,
      rotation: 0,
      skew: 0,
      flipHorizontal: false,
    });
    // Exactly: one clean + two boxes.
    expect(calls).toHaveLength(3);
  });

  it('cleans on null presence (gesture ended)', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    // First a live edit, then end it.
    bridge.apply(presence('resize', [['a', boxOverride(0, 0, 10, 10, 0)]]));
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
      presence('resize', [['unknown', boxOverride(0, 0, 10, 10, 0)]]),
    );

    // Only the clean fired — the unresolvable id produced no box call.
    expect(calls).toEqual([{ kind: 'clean' }]);
  });

  it('skips a drag id whose base box is unknown (no delta computable)', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(
      sink,
      resolver,
      () => undefined,
    );

    bridge.apply(presence('drag', [['a', boxOverride(15, 26, 40, 50, 0)]]));

    expect(calls).toEqual([{ kind: 'clean' }]);
  });

  it('skips a box dispatch when the override omits the transform AND the base is unknown', () => {
    const { sink, calls } = recordingSink();
    // base resolver returns undefined → no fallback dims available, and the
    // override carries no transform → nothing supplies the box dims.
    const bridge = createPresenceModifierBridge(
      sink,
      resolver,
      () => undefined,
    );

    bridge.apply(presence('resize', [['a', {}]]));

    expect(calls).toEqual([{ kind: 'clean' }]);
  });
});

/**
 * P0 #20 (render-core audit, docs/render-core-audit/02-modifiers-presence.md):
 * the bridge used to `cleanModifiers()` + re-`set*` EVERY gesture frame,
 * unconditionally — even when nothing actually changed between frames, or when
 * only one of several dragged nodes moved. That re-dirties + re-bakes tiles at
 * the COMMITTED position every frame and doubles the per-node subtree DFS. The
 * fix diffs the resolved (post base/offset) call against the previous frame's
 * and only touches the sink for what's new, changed, or gone.
 */
describe('PresenceModifierBridge — frame-to-frame diffing (P0 #20)', () => {
  it('a NEW gesture on the very next frame (no null in between) forces a clean — no stale-kind lingering', () => {
    // pointerup + pointerdown can land inside ONE rAF interval, so the bridge
    // can see gesture B's presence right after gesture A's with no `null`
    // frame between them. If B reuses a node id with a DIFFERENT modifier
    // kind, a plain value-diff would dispatch only B's call and A's entry
    // would LINGER in render-core's per-kind overlay maps (double-applied
    // until gesture end). The gestureId change must force the clean path.
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    // Gesture A: drag on 'a' (translation modifier).
    bridge.apply(
      presence('drag', [['a', boxOverride(15, 26, 40, 50, 0)]], 'gesture-A'),
    );
    calls.length = 0;

    // Gesture B, next frame, SAME node, different kind (corner-radius).
    bridge.apply(
      presence(
        'corner-radius',
        [['a', { cornerRadius: { cornerRadius: uniformValue(8) } }]],
        'gesture-B',
      ),
    );

    expect(calls[0]).toEqual({ kind: 'clean' });
    expect(calls.slice(1)).toEqual([
      { kind: 'corner', id: 1, r0: 8, r1: 8, r2: 8, r3: 8 },
    ]);
  });

  it('re-applying an identical presence on the next frame emits zero FFI calls', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(presence('drag', [['a', boxOverride(15, 26, 40, 50, 0)]]));
    calls.length = 0;

    // A FRESH presence object (as a gesture would republish on a frame with no
    // pointer movement) carrying byte-identical values.
    bridge.apply(presence('drag', [['a', boxOverride(15, 26, 40, 50, 0)]]));

    expect(calls).toEqual([]);
  });

  it('only the changed node among three gets re-dispatched; the other two stay silent', () => {
    const { sink, calls } = recordingSink();
    const threeResolver = (id: string): number | undefined =>
      ({ a: 1, b: 2, c: 3 })[id as 'a' | 'b' | 'c'];
    const threeBase = (id: string): BaseLocalBox | undefined =>
      (
        ({
          a: {
            x: 10,
            y: 20,
            width: 40,
            height: 50,
            rotation: 0,
            skew: 0,
            flipHorizontal: false,
          },
          b: {
            x: 100,
            y: 200,
            width: 80,
            height: 90,
            rotation: 0,
            skew: 0,
            flipHorizontal: false,
          },
          c: {
            x: 5,
            y: 5,
            width: 10,
            height: 10,
            rotation: 0,
            skew: 0,
            flipHorizontal: false,
          },
        }) as Record<string, BaseLocalBox>
      )[id];
    const bridge = createPresenceModifierBridge(sink, threeResolver, threeBase);

    bridge.apply(
      presence('drag', [
        ['a', boxOverride(15, 26, 40, 50, 0)],
        ['b', boxOverride(105, 206, 80, 90, 0)],
        ['c', boxOverride(7, 7, 10, 10, 0)],
      ]),
    );
    calls.length = 0;

    // Only 'b' actually moves this frame — 'a' and 'c' republish identical values.
    bridge.apply(
      presence('drag', [
        ['a', boxOverride(15, 26, 40, 50, 0)],
        ['b', boxOverride(110, 210, 80, 90, 0)],
        ['c', boxOverride(7, 7, 10, 10, 0)],
      ]),
    );

    expect(calls).toEqual([{ kind: 'modifier', id: 2, tx: 10, ty: 10 }]);
  });

  it('a node dropped from the presence mid-gesture triggers a clean + reapply of the survivors only', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(
      presence('drag', [
        ['a', boxOverride(15, 26, 40, 50, 0)],
        ['b', boxOverride(105, 206, 80, 90, 0)],
      ]),
    );
    calls.length = 0;

    // Frame 2: unchanged for both — proves the diff-skip path is live BEFORE
    // the shrink (i.e. the clean below is really shrink-triggered, not just
    // "always cleans" leftover behavior).
    bridge.apply(
      presence('drag', [
        ['a', boxOverride(15, 26, 40, 50, 0)],
        ['b', boxOverride(105, 206, 80, 90, 0)],
      ]),
    );
    expect(calls).toEqual([]);

    // Frame 3: 'b' drops out of the presence (gesture continues on 'a' alone —
    // e.g. 'b' was removed from the graph mid-drag).
    bridge.apply(presence('drag', [['a', boxOverride(15, 26, 40, 50, 0)]]));

    expect(calls).toEqual([
      { kind: 'clean' },
      { kind: 'modifier', id: 1, tx: 5, ty: 6 },
    ]);
  });

  it('end of gesture after several unchanged frames still cleans exactly once', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(presence('drag', [['a', boxOverride(15, 26, 40, 50, 0)]]));
    bridge.apply(presence('drag', [['a', boxOverride(15, 26, 40, 50, 0)]]));
    bridge.apply(presence('drag', [['a', boxOverride(15, 26, 40, 50, 0)]]));
    calls.length = 0;

    bridge.apply(null);

    expect(calls).toEqual([{ kind: 'clean' }]);
  });

  it('a value change after several unchanged frames still emits exactly one call, no clean', () => {
    const { sink, calls } = recordingSink();
    const bridge = createPresenceModifierBridge(sink, resolver, baseLocalBox);

    bridge.apply(presence('drag', [['a', boxOverride(15, 26, 40, 50, 0)]]));
    bridge.apply(presence('drag', [['a', boxOverride(15, 26, 40, 50, 0)]]));
    calls.length = 0;

    bridge.apply(presence('drag', [['a', boxOverride(20, 26, 40, 50, 0)]]));

    expect(calls).toEqual([{ kind: 'modifier', id: 1, tx: 10, ty: 6 }]);
  });
});
