import { afterEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import {
  getNodeBoundsRelativeToAncestor,
  getNodeWorldCorners,
} from '@repo/engine/geometry';
import {
  createDefaultGeometryStages,
  projectSceneGeometry,
  type GeometryProjectionEnvironment,
} from '@repo/renderer/geometry-projection';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { openEditorDoc } from '../../../../_editorDoc';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const environment: GeometryProjectionEnvironment = {
  createMeasureContext: () => {
    throw new Error('This scene has no text');
  },
  resolveFontCoverageFallback: (runs) => runs,
  segmentGraphemes: () => [],
  resolveAutoLayoutBaseline: () => undefined,
  compareCodeUnits: (left, right) => (left < right ? -1 : left > right ? 1 : 0),
  createStages: createDefaultGeometryStages,
};

describe('createComponent placement through canonical scene geometry', () => {
  it.each([
    { type: 'frame' as const, rotation: 90, nested: false },
    { type: 'rect' as const, rotation: 37, nested: false },
    { type: 'frame' as const, rotation: -37, nested: true },
  ])(
    'keeps a rotated $type in place and its set fitted (nested=$nested)',
    async ({ type, rotation, nested }) => {
      const { graph, cleanup } = await openEditorDoc('rotated-component');
      cleanups.push(cleanup);
      const parent = createTestNode('frame', {
        transform: { x: 300, y: 200, width: 600, height: 500, rotation: 24 },
      });
      if (nested) graph.addNode(parent);
      const node = createTestNode(type, {
        transform: {
          x: 80,
          y: 60,
          width: 120,
          height: 70,
          rotation,
          flipHorizontal: nested,
        },
      });
      graph.addNode(node, nested ? parent.id : null);
      const before = getNodeWorldCorners(graph, node.id)!;
      const result = await createComponent({ nodeIds: [node.id] });
      expect(result.ok).toBe(true);

      const options = {
        environment,
        allowedNodeIds: [...graph.getAllNodes().keys()],
        maxPasses: 16,
      };
      const projection = projectSceneGeometry(graph, options);
      expect(projection.diagnostics).toEqual([]);
      graph.batchUpdate(() => {
        for (const patch of projection.patches)
          graph.updateComponent(patch.nodeId, 'transform', patch.transform);
      });
      const after = getNodeWorldCorners(graph, node.id)!;
      for (const [index, point] of before.entries()) {
        expect(after[index]!.x).toBeCloseTo(point.x, 7);
        expect(after[index]!.y).toBeCloseTo(point.y, 7);
      }
      const setId = result.data!.setId;
      const bounds = getNodeBoundsRelativeToAncestor(
        graph,
        result.data!.variantIds[0]!,
        setId,
      );
      const set = graph.getNode(setId)!.components.transform;
      expect(Math.abs(bounds.x)).toBeLessThan(0.2);
      expect(Math.abs(bounds.y)).toBeLessThan(0.2);
      expect(Math.abs(set.width - bounds.width)).toBeLessThan(0.2);
      expect(Math.abs(set.height - bounds.height)).toBeLessThan(0.2);
      const repeated = projectSceneGeometry(graph, options);
      expect(repeated.diagnostics).toEqual([]);
      // Frame writes round to whole pixels, so a nested rotated parent can
      // retain subpixel projection patches without changing the visible result.
      if (!nested) expect(repeated.patches).toHaveLength(0);
    },
  );
});
