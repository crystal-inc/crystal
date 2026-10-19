import { it, fc } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import {
  createDefaultGeometryStages,
  projectSceneGeometry,
  type GeometryProjectionEnvironment,
} from '../../../src/geometry-projection';

const environment: GeometryProjectionEnvironment = {
  createMeasureContext: () => ({
    font: '',
    measureText: (text) => ({ width: text.length }),
  }),
  resolveFontCoverageFallback: (runs) => [...runs],
  segmentGraphemes: (text) => Array.from(text, (_, index) => index),
  resolveAutoLayoutBaseline: () => undefined,
  compareCodeUnits: (left, right) => (left < right ? -1 : left > right ? 1 : 0),
  createStages: createDefaultGeometryStages,
};

it.prop([
  fc.integer({ min: 0, max: 320 }),
  fc.integer({ min: 0, max: 320 }),
  fc.integer({ min: 6, max: 80 }),
  fc.integer({ min: 6, max: 80 }),
])(
  'intrinsic text sizing preserves fractional Flex positions and settles at commit',
  (xUnits, yUnits, width, height) => {
    const x = (xUnits + 0.5) / 8,
      y = (yUnits + 0.5) / 8;
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 300, height: 200 },
      children: {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: { mode: 'packed', gap: 0 },
          wrap: false,
          counterAxis: { mode: 'auto' },
          stacking: 'last-on-top',
          padding: { top: y, right: 0, bottom: 0, left: x },
          strokesIncludedInLayout: false,
        },
      },
    });
    const text = createTestNode('text', {
      layoutChild: {
        sizing: { horizontal: 'hug', vertical: 'hug' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      },
    });
    graph.addNode(frame);
    graph.addNode(text, frame.id);
    graph.updateComponent(
      text.id,
      'transform',
      { x, y, width: 5, height: 5 },
      { preserveFractionalTransform: true },
    );
    const options = {
      environment,
      allowedNodeIds: [frame.id, text.id],
      maxPasses: 8,
      textLayoutMetrics: {
        internFont: () => 1,
        measureText: (request: { revision: number }) => ({
          revision: request.revision,
          logicalSize: { width: width + 0.25, height: height + 0.25 },
          firstLine: { blockSize: height + 0.25, baselineFromTop: height - 1 },
        }),
      },
    };

    const result = projectSceneGeometry(graph, options);
    expect(result.diagnostics).toEqual([]);
    for (const patch of result.patches)
      graph.updateComponent(
        patch.nodeId,
        'transform',
        patch.transform,
        patch.preserveFractionalTransform
          ? { preserveFractionalTransform: true }
          : undefined,
      );
    const transform = graph.getNode(text.id)!.components.transform;
    expect([transform.x, transform.y]).toEqual([x, y]);
    expect([transform.width, transform.height]).toEqual([
      width + 0.25,
      height + 0.25,
    ]);
    expect(projectSceneGeometry(graph, options).patches).toEqual([]);
  },
);
