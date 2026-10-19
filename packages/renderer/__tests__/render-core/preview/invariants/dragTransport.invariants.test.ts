import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import type { GesturePresence } from '../../../../src/core/PresenceProvider';
import {
  createPresenceModifierBridge,
  type ModifierSink,
} from '../../../../src/render-core/preview/PresenceModifierBridge';

const coordinate = fc.double({
  min: -1_000_000,
  max: 1_000_000,
  noNaN: true,
  noDefaultInfinity: true,
});
const translation = fc.double({
  min: -1000,
  max: 1000,
  noNaN: true,
  noDefaultInfinity: true,
});

it.prop([
  fc.array(
    fc.record({
      x: coordinate,
      y: coordinate,
      parentX: coordinate,
      parentY: coordinate,
    }),
    { minLength: 1, maxLength: 30 },
  ),
  fc.array(fc.tuple(translation, translation), { minLength: 2, maxLength: 5 }),
])(
  'grouped drag and per-node drag give every host the same f32 geometry throughout updates and teardown',
  (nodes, moves) => {
    function setup(grouped: boolean) {
      const values = new Map<number, [number, number]>();
      const sink: ModifierSink = {
        // Signed zero has the same geometric translation. The bridge's numeric
        // equality deliberately treats +0 and -0 as one value on both paths.
        setModifier: (id, x, y) => {
          values.set(id, [Math.fround(x) || 0, Math.fround(y) || 0]);
        },
        setModifierBox: () => {
          throw new Error('drag must not become a box edit');
        },
        setModifierCorner: () => {
          throw new Error('drag must not become a corner edit');
        },
        cleanModifiers: () => {
          values.clear();
        },
      };
      let members = new Uint32Array();
      if (grouped) {
        sink.setModifierGroup = (ids, x, y) => {
          members = Uint32Array.from(ids);
          for (const id of members) sink.setModifier(id, x, y);
        };
        sink.updateModifierGroup = (x, y) => {
          for (const id of members) sink.setModifier(id, x, y);
        };
      }
      const bridge = createPresenceModifierBridge(
        sink,
        (id) => Number(id),
        (id) => {
          const node = nodes[Number(id) - 1]!;
          return {
            ...node,
            width: 12,
            height: 12,
            rotation: 0,
            skew: 0,
            flipHorizontal: false,
          };
        },
        (id) => {
          const node = nodes[Number(id) - 1]!;
          return { x: node.parentX, y: node.parentY };
        },
      );
      return { bridge, values };
    }
    const baseline = setup(false);
    const grouped = setup(true);
    for (const [dx, dy] of moves) {
      const presence: GesturePresence = {
        gestureId: 'rigid-drag',
        kind: 'drag',
        nodeIds: nodes.map((_, index) => String(index + 1)),
        overrides: new Map(
          nodes.map((node, index) => [
            String(index + 1),
            {
              transform: {
                x: node.x + node.parentX + dx,
                y: node.y + node.parentY + dy,
                width: 12,
                height: 12,
                rotation: 0,
              },
            },
          ]),
        ),
      };
      baseline.bridge.apply(presence);
      grouped.bridge.apply(presence);
      expect(grouped.values).toEqual(baseline.values);
    }
    baseline.bridge.apply(null);
    grouped.bridge.apply(null);
    expect(grouped.values.size).toBe(0);
    expect(grouped.values).toEqual(baseline.values);
  },
);
