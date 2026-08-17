/**
 * Property-based invariants for the pointing allowance.
 *
 * The grab resolver MEASURES a node with `nodeHitDistance` and then PROBES
 * `hitTest` at exactly the number it got back. Nothing about that round trip is
 * obvious — the two paths take the same measurement twice, through separate
 * calls, with the answer of the first standing as the ceiling of the second —
 * and it has already been wrong twice, in two different ways: once because the
 * cheap reject measured the node's world box while the answer was built in its
 * local space, and once because the ceiling set the flattening tolerance, so
 * the second pass resolved a curve more finely and reported a slightly larger
 * distance. Both showed up as a shape the pointer was demonstrably near that
 * simply could not be grabbed.
 *
 * Neither is the kind of thing an example finds, because both are invisible
 * except on the exact points where two floating-point routes disagree. So the
 * rule is stated over the whole plane instead:
 *
 *   for any node and any point, if the node reports a finite distance, then
 *   asking the hit test to forgive exactly that distance must find it.
 */
import { describe, expect } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import { createStandaloneSceneGraph } from '../../../src/testing';
import { createNode } from '../../../src/nodes/factory';
import { hitTest, nodeHitDistance } from '../../../src/scene/traversal';
import { getNodeVisualBounds } from '../../../src/geometry/bounds';
import type { Bounds } from '../../../src/geometry/types';
import type { NodeType } from '../../../src/nodes/types';

/** Every node type that answers with a contour, plus the two that do not. */
const arbNodeType = fc.constantFrom<NodeType>(
  'rect',
  'ellipse',
  'star',
  'polygon',
  'line',
  'text',
  'slice',
  'frame',
);

const arbPlacement = fc.record({
  width: fc.integer({ min: 1, max: 100 }),
  height: fc.integer({ min: 1, max: 100 }),
  rotation: fc.integer({ min: -180, max: 180 }),
  skew: fc.integer({ min: -40, max: 40 }),
});

/**
 * Points over a shape placed at the origin and in a band around it. The window
 * is kept tight on purpose: what these properties are about only happens just
 * OUTSIDE an outline, so a sample far away carries no information and a wide
 * window would spend the whole run collecting them.
 */
const arbPoint = fc.record({
  x: fc.double({ min: -12, max: 112, noNaN: true }),
  y: fc.double({ min: -12, max: 112, noNaN: true }),
});

const RUNS = { numRuns: 3000 };

const CEILING = 5;
const SLICE_BAND = 6;

function sceneWith(
  type: NodeType,
  placement: { width: number; height: number; rotation: number; skew: number },
) {
  const graph = createStandaloneSceneGraph();
  const node = createNode(type, {
    transform: { x: 0, y: 0, ...placement },
  });
  graph.addNode(node);
  const worldBox = (id: string): Bounds => getNodeVisualBounds(graph, id);
  return { graph, id: node.id, worldBox };
}

describe('the allowance — measuring a node and admitting it are one question', () => {
  it.prop([arbNodeType, arbPlacement, arbPoint], RUNS)(
    'a node found at some distance is admitted at exactly that distance',
    (type, placement, point) => {
      const { graph, id, worldBox } = sceneWith(type, placement);
      const measured = nodeHitDistance(
        graph,
        id,
        point,
        worldBox,
        SLICE_BAND,
        undefined,
        CEILING,
      );
      if (!Number.isFinite(measured)) return;
      expect(measured).toBeLessThanOrEqual(CEILING);
      expect(
        hitTest(graph, point, worldBox, SLICE_BAND, undefined, undefined, measured),
      ).toBe(id);
    },
  );

  it.prop([arbNodeType, arbPlacement, arbPoint], RUNS)(
    'and a node NOT found within the reach is not admitted at that reach either',
    (type, placement, point) => {
      const { graph, id, worldBox } = sceneWith(type, placement);
      const measured = nodeHitDistance(
        graph,
        id,
        point,
        worldBox,
        SLICE_BAND,
        undefined,
        CEILING,
      );
      if (Number.isFinite(measured)) return;
      expect(
        hitTest(graph, point, worldBox, SLICE_BAND, undefined, undefined, CEILING),
      ).toBeNull();
    },
  );

  it.prop([arbNodeType, arbPlacement, arbPoint], RUNS)(
    'and asking for less reach never finds more',
    (type, placement, point) => {
      const { graph, worldBox } = sceneWith(type, placement);
      const near = hitTest(
        graph,
        point,
        worldBox,
        SLICE_BAND,
        undefined,
        undefined,
        CEILING / 2,
      );
      if (near === null) return;
      expect(
        hitTest(graph, point, worldBox, SLICE_BAND, undefined, undefined, CEILING),
      ).toBe(near);
    },
  );
});
