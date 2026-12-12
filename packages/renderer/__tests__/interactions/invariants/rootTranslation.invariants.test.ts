import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { createNode, normalizeTransformForWrite } from '@repo/engine/nodes';
import { getWorldTransform } from '@repo/engine/geometry';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { getPreparedTranslationTransport } from '../../../src/core/PreparedRootTranslation';
import { plan } from '../_translationReadoutFixtures';

const finite = fc.oneof(
  fc.double({ min: -1e7, max: 1e7, noNaN: true }),
  fc.constant(-0),
  fc.constant(0),
);
const extent = fc.oneof(
  fc.double({ min: 0, max: 10000, noNaN: true }),
  fc.constant(-0),
  fc.constant(0),
);
const member = fc.record({
  type: fc.constantFrom(
    'rect' as const,
    'ellipse' as const,
    'path' as const,
    'line' as const,
    'text' as const,
  ),
  x: finite,
  y: finite,
  width: extent,
  height: extent,
  visible: fc.boolean(),
});

it.prop(
  [
    fc.array(member, { minLength: 1, maxLength: 40 }),
    fc.array(fc.record({ x: finite, y: finite }), {
      minLength: 1,
      maxLength: 6,
    }),
  ],
  { numRuns: 120 },
)(
  'matches per-node placement and exact bounds; a certified host group equals every ordinary f32 modifier',
  (inputs, deltas) => {
    const graph = createStandaloneSceneGraph();
    graph.batchUpdate(() => {
      inputs.forEach((input, i) => {
        const node = createNode(input.type, {
          appearance: { visible: input.visible },
        });
        node.id = `n${i}`;
        node.components.transform = {
          ...node.components.transform,
          x: input.x,
          y: input.y,
          width: input.width,
          height: input.height,
        };
        graph.addNode(node, null, undefined, {
          preserveFractionalTransform: true,
        });
      });
    });
    const nodes = [...graph.getAllNodes().values()];
    const starts = new Map(
      nodes.map((n) => [n.id, getWorldTransform(graph, n.id)]),
    );
    const { prepared, start } = plan(graph, nodes);
    const saved = [];
    try {
      for (const delta of deltas) {
        const target = { x: start.x + delta.x, y: start.y + delta.y };
        const dx = target.x - start.x,
          dy = target.y - start.y;
        const frame = prepared.project(target);
        const expected = new Map();
        let minX = Infinity,
          minY = Infinity,
          maxX = -Infinity,
          maxY = -Infinity;
        for (const node of nodes) {
          const beginning = starts.get(node.id)!;
          let p =
            node.id === nodes[0]!.id
              ? target
              : { x: beginning.x + dx, y: beginning.y + dy };
          // A root has no flow to place it: the preview shows the whole-pixel
          // write, except back at the start, where nothing is written.
          if (dx !== 0 || dy !== 0)
            p = normalizeTransformForWrite(node.type, p);
          const t = { ...node.components.transform, ...p };
          expected.set(node.id, { transform: t });
          minX = Math.min(minX, t.x, t.x + t.width);
          minY = Math.min(minY, t.y, t.y + t.height);
          maxX = Math.max(maxX, t.x, t.x + t.width);
          maxY = Math.max(maxY, t.y, t.y + t.height);
          if (frame.presence.rigidTranslation) {
            expect(Math.abs(t.x - beginning.x - dx)).toBeLessThanOrEqual(
              frame.presence.rigidTranslation.errorX,
            );
            expect(Math.abs(t.y - beginning.y - dy)).toBeLessThanOrEqual(
              frame.presence.rigidTranslation.errorY,
            );
          }
        }
        expect(new Map(frame.presence.overrides)).toEqual(expected);
        expect(frame.bounds).toEqual({
          x: minX,
          y: minY,
          width: maxX - minX,
          height: maxY - minY,
        });
        const presence = {
          gestureId: 'proof',
          kind: 'drag' as const,
          ...frame.presence,
        };
        const transport = getPreparedTranslationTransport(graph, presence);
        if (transport)
          for (const node of nodes) {
            const t = frame.presence.overrides.get(node.id)!.transform!;
            expect(Math.fround(t.x! - 0 - node.components.transform.x)).toBe(
              transport.tx,
            );
            expect(Math.fround(t.y! - 0 - node.components.transform.y)).toBe(
              transport.ty,
            );
          }
        saved.push({ frame, expected });
      }
      prepared.dispose();
      for (const { frame, expected } of saved)
        expect(new Map(frame.presence.overrides)).toEqual(expected);
    } finally {
      prepared.dispose();
      graph.destroy();
    }
  },
);
