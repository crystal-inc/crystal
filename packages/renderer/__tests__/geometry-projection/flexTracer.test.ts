import { describe, expect, it } from 'vitest';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { moveNodePreservingWorldPosition } from '@repo/engine/operations';
import { hitTest, LocalScene } from '@repo/engine/scene';
import {
  getNodeRotatedVisualBounds,
  mapAffinePoint,
  nodeWorldAffine,
} from '@repo/engine/geometry';
import { createDefaultStroke } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';
import {
  createDefaultGeometryStages,
  projectSceneGeometry,
  type GeometryProjectionEnvironment,
} from '../../src/geometry-projection';
import { textSchema } from '@repo/engine/nodes';
import { SceneGeometryProjection } from '../../src/systems/SceneGeometryProjection';
import { DeltaSerializerV2 } from '../../src/render-core/delta/DeltaSerializerV2';
import {
  CORE_OFFSETS,
  HEADER_SIZE,
  RECORD_TAG_V2_SIZE,
} from '../../src/render-core/generated/deltaLayoutV2';
import {
  graphGeometryRead,
  localGeometryRead,
  writeGeometryPlan,
} from '../../src/systems/sceneGeometry/readPlan';

const environment: GeometryProjectionEnvironment = {
  createMeasureContext: () => ({
    font: '',
    measureText: (text) => ({ width: text.length * 10 }),
  }),
  resolveFontCoverageFallback: (runs) => [...runs],
  segmentGraphemes: (text) => Array.from(text, (_, index) => index),
  resolveAutoLayoutBaseline: () => undefined,
  compareCodeUnits: (left, right) => (left < right ? -1 : left > right ? 1 : 0),
  createStages: createDefaultGeometryStages,
};

describe('current Flex geometry tracer', () => {
  it('uses measured first-line baselines in the current Flex projection path', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 120, height: 1, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'hug' },
          alignment: { horizontal: 'start', vertical: 'baseline' },
          distribution: { mode: 'packed', gap: 0 },
          wrap: false,
          counterAxis: { mode: 'auto' },
          stacking: 'last-on-top',
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          strokesIncludedInLayout: true,
        },
      },
    });
    frame.id = 'baseline-frame';
    const small = createTestNode('text', {
      transform: { x: 0, y: 0, width: 20, height: 12, rotation: 0 },
    });
    small.id = 'small-text';
    const large = createTestNode('text', {
      transform: { x: 0, y: 0, width: 20, height: 24, rotation: 0 },
    });
    large.id = 'large-text';
    const rect = createTestNode('rect', {
      transform: { x: 0, y: 0, width: 20, height: 19, rotation: 0 },
    });
    rect.id = 'rect';
    const empty = createTestNode('text', {
      transform: { x: 0, y: 0, width: 20, height: 10, rotation: 0 },
    });
    empty.id = 'empty-text';
    graph.addNode(frame);
    graph.addNode(small, frame.id);
    graph.addNode(large, frame.id);
    graph.addNode(rect, frame.id);
    graph.addNode(empty, frame.id);
    graph.updateComponent(small.id, 'text', { autoResize: 'fixed' });
    graph.updateComponent(large.id, 'text', { autoResize: 'fixed' });
    graph.updateComponent(empty.id, 'text', { autoResize: 'fixed' });
    const baselineEnvironment: GeometryProjectionEnvironment = {
      ...environment,
      resolveAutoLayoutBaseline: (node) =>
        node.id === small.id ? 9 : node.id === large.id ? 20 : undefined,
    };

    const result = new SceneGeometryProjection({
      environment: baselineEnvironment,
    }).project(graphGeometryRead(graph));

    expect(result.diagnostics).toEqual([]);
    expect(result.patches.get(frame.id)?.transform?.height).toBe(24);
    expect(result.patches.get(small.id)?.transform?.y).toBe(11);
    expect(result.patches.get(large.id)?.transform?.y).toBe(0);
    expect(result.patches.get(rect.id)?.transform?.y).toBeCloseTo(4.8, 10);
    expect(result.patches.get(empty.id)?.transform?.y).toBe(12);
  });

  it('converges three alternating Hug/Fill levels around auto-height text', () => {
    const graph = createStandaloneSceneGraph();
    const flex = (
      direction: 'horizontal' | 'vertical',
      sizing: { horizontal: 'fixed' | 'hug'; vertical: 'fixed' | 'hug' },
    ) => ({
      mode: 'flex' as const,
      direction,
      sizing,
      alignment: { horizontal: 'start' as const, vertical: 'start' as const },
      distribution: { mode: 'packed' as const, gap: 0 },
      wrap: false,
      counterAxis: { mode: 'auto' as const },
      stacking: 'last-on-top' as const,
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      strokesIncludedInLayout: true,
    });
    const outer = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 120, height: 1, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: flex('horizontal', {
          horizontal: 'fixed',
          vertical: 'hug',
        }),
      },
    });
    outer.id = 'outer';
    const middle = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: flex('vertical', {
          horizontal: 'fixed',
          vertical: 'hug',
        }),
      },
      layoutChild: {
        sizing: { horizontal: 'fill', vertical: 'hug' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      },
    });
    middle.id = 'middle';
    const inner = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: flex('horizontal', {
          horizontal: 'fixed',
          vertical: 'hug',
        }),
      },
      layoutChild: {
        sizing: { horizontal: 'fill', vertical: 'hug' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      },
    });
    inner.id = 'inner';
    const text = createTestNode('text', {
      transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      layoutChild: {
        sizing: { horizontal: 'fill', vertical: 'hug' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      },
    });
    text.id = 'text';
    graph.addNode(outer);
    graph.addNode(middle, outer.id);
    graph.addNode(inner, middle.id);
    graph.addNode(text, inner.id);
    graph.updateComponent(text.id, 'text', { autoResize: 'auto-height' });
    const doc = textSchema.nodes.doc!.create(null, [
      textSchema.nodes.paragraph!.create(null, [
        textSchema.text('abcdefghijklmnopqrst'),
      ]),
    ]);
    prosemirrorJSONToYXmlFragment(
      textSchema,
      doc.toJSON(),
      graph.getNode(text.id)!.components.text!.doc,
    );

    const result = projectSceneGeometry(graph, {
      environment,
      textLayoutMetrics: {
        internFont: () => 1,
        measureText: (request) => ({
          revision: request.revision,
          logicalSize: { width: 120, height: 39 },
          firstLine: { blockSize: 39, baselineFromTop: 31.2 },
        }),
      },
      allowedNodeIds: [outer.id, middle.id, inner.id, text.id],
      maxPasses: 8,
    });

    expect(result.diagnostics).toEqual([]);
    expect(result.passes).toBeLessThanOrEqual(8);
    for (const id of [outer.id, middle.id, inner.id, text.id]) {
      const patch = result.patches.find((candidate) => candidate.nodeId === id);
      const current = graph.getNode(id)!.components.transform;
      expect({ ...current, ...patch?.transform }).toMatchObject({
        width: 120,
        height: 39,
      });
    }
  });

  it('keeps transformed layout reservation separate from paint and hit expansion', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'hug', vertical: 'hug' },
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: { mode: 'packed', gap: 0 },
          wrap: false,
          counterAxis: { mode: 'auto' },
          stacking: 'last-on-top',
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          strokesIncludedInLayout: true,
        },
      },
    });
    frame.id = 'paint-parent';
    const child = createTestNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 80, rotation: 45 },
      strokes: {
        strokes: [
          {
            ...createDefaultStroke(),
            position: 'outside',
            weight: uniformValue(20),
          },
        ],
      },
      effects: {
        effects: [
          { type: 'blur', visible: true, radius: 15 },
          {
            type: 'dropShadow',
            visible: true,
            radius: 12,
            spread: 4,
            offset: { x: 8, y: 8 },
          },
        ],
      },
    });
    child.id = 'paint-child';
    graph.addNode(frame);
    graph.addNode(child, frame.id);

    const request = {
      environment,
      allowedNodeIds: [frame.id, child.id],
      maxPasses: 8,
    } as const;
    const plan = projectSceneGeometry(graph, request);
    const committedPlan = new SceneGeometryProjection({ environment }).project(
      graphGeometryRead(graph),
    );
    expect(committedPlan.diagnostics).toEqual([]);
    writeGeometryPlan(graph, committedPlan.patches);

    expect(plan.diagnostics).toEqual([]);
    expect(graph.getNode(frame.id)?.components.transform).toMatchObject({
      width: 127.27922061357856,
      height: 127.27922061357856,
    });
    const visualBounds = getNodeRotatedVisualBounds(graph, child.id);
    expect(visualBounds.width).toBeGreaterThan(
      graph.getNode(frame.id)!.components.transform.width,
    );
    expect(visualBounds.height).toBeGreaterThan(
      graph.getNode(frame.id)!.components.transform.height,
    );
    const renderDelta = new DeltaSerializerV2(
      graph,
      new LocalScene(graph),
    ).serializeBulk();
    const firstCore = HEADER_SIZE + RECORD_TAG_V2_SIZE;
    const renderView = new DataView(renderDelta);
    expect(renderView.getFloat32(firstCore + CORE_OFFSETS.w, true)).toBe(
      Math.fround(127.27922061357856),
    );
    expect(renderView.getFloat32(firstCore + CORE_OFFSETS.h, true)).toBe(
      Math.fround(127.27922061357856),
    );

    const strokePoint = mapAffinePoint(nodeWorldAffine(graph, child.id), {
      x: -5,
      y: 0,
    });
    expect(hitTest(graph, strokePoint)).toBe(child.id);
    expect(projectSceneGeometry(graph, request).patches).toEqual([]);

    graph.updateComponent(frame.id, 'children', { clipContent: true });
    expect(projectSceneGeometry(graph, request).patches).toEqual([]);
    expect(hitTest(graph, strokePoint)).toBeNull();
  });

  it.each([
    { nativeFlex: true, participation: 'flow' as const, x: 29.5, y: 23.25 },
    { nativeFlex: true, participation: 'absolute' as const, x: 30, y: 23 },
    { nativeFlex: false, participation: 'flow' as const, x: 30, y: 23 },
  ])(
    'keeps intrinsic text position under the existing Flex precision policy ($nativeFlex, $participation)',
    ({ nativeFlex, participation, x, y }) => {
      const graph = createStandaloneSceneGraph();
      const frame = createTestNode('frame', {
        transform: { x: 0, y: 0, width: 320, height: 100, rotation: 0 },
        children: {
          clipContent: false,
          ...(nativeFlex
            ? {
                flexLayout: {
                  mode: 'flex' as const,
                  direction: 'horizontal' as const,
                  sizing: {
                    horizontal: 'fixed' as const,
                    vertical: 'fixed' as const,
                  },
                  alignment: {
                    horizontal: 'start' as const,
                    vertical: 'start' as const,
                  },
                  distribution: { mode: 'packed' as const, gap: 0 },
                  wrap: false,
                  counterAxis: { mode: 'auto' as const },
                  stacking: 'last-on-top' as const,
                  padding: { top: 23.25, right: 0, bottom: 0, left: 29.5 },
                  strokesIncludedInLayout: false,
                },
              }
            : {}),
        },
      });
      const text = createTestNode('text', {
        layoutChild: {
          sizing: { horizontal: 'hug', vertical: 'hug' },
          participation,
          bounds: { horizontal: {}, vertical: {} },
        },
      });
      graph.addNode(frame);
      graph.addNode(text, frame.id);
      graph.updateComponent(
        text.id,
        'transform',
        {
          x: 29.5,
          y: 23.25,
          width: 10,
          height: 10,
        },
        { preserveFractionalTransform: true },
      );
      const request = {
        environment,
        textLayoutMetrics: {
          internFont: () => 1,
          measureText: (measurement: { revision: number }) => ({
            revision: measurement.revision,
            logicalSize: { width: 25.25, height: 26.25 },
            firstLine: { blockSize: 26.25, baselineFromTop: 20 },
          }),
        },
        allowedNodeIds: [frame.id, text.id],
        maxPasses: 8,
      };

      const result = projectSceneGeometry(graph, request);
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

      expect(graph.getNode(text.id)?.components.transform).toEqual({
        x,
        y,
        width: nativeFlex && participation === 'flow' ? 25.25 : 26,
        height: nativeFlex && participation === 'flow' ? 26.25 : 27,
        rotation: 0,
      });
      expect(projectSceneGeometry(graph, request).patches).toEqual([]);
    },
  );

  it('preserves fractional transforms only for patches marked by current Flex', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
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
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          strokesIncludedInLayout: true,
        },
      },
    });
    const child = createTestNode('rect');
    graph.addNode(frame);
    graph.addNode(child, frame.id);

    writeGeometryPlan(
      graph,
      new Map([
        [
          child.id,
          {
            transform: {
              x: 1.25,
              y: 2.75,
              width: 10.25,
              height: 11.75,
              rotation: 0,
            },
          },
        ],
      ]),
    );

    expect(graph.getNode(child.id)?.components.transform).toEqual({
      x: 1,
      y: 3,
      width: 10,
      height: 12,
      rotation: 0,
    });
  });

  it('lays out a rotated nested parent in local semantic axes and maps it once', () => {
    const graph = createStandaloneSceneGraph();
    const hugLayout = {
      mode: 'flex' as const,
      direction: 'horizontal' as const,
      sizing: { horizontal: 'hug' as const, vertical: 'hug' as const },
      alignment: { horizontal: 'start' as const, vertical: 'start' as const },
      distribution: { mode: 'packed' as const, gap: 10 },
      wrap: false,
      counterAxis: { mode: 'auto' as const },
      stacking: 'last-on-top' as const,
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      strokesIncludedInLayout: true,
    };
    const outer = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      children: { clipContent: false, flexLayout: hugLayout },
    });
    outer.id = 'outer';
    const rotated = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 1, height: 1, rotation: 90 },
      children: { clipContent: false, flexLayout: hugLayout },
    });
    rotated.id = 'rotated';
    const first = createTestNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 20, rotation: 0 },
    });
    first.id = 'nested-first';
    const second = createTestNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 20, rotation: 0 },
    });
    second.id = 'nested-second';
    graph.addNode(outer);
    graph.addNode(rotated, outer.id);
    graph.addNode(first, rotated.id);
    graph.addNode(second, rotated.id);

    const request = {
      environment,
      allowedNodeIds: [outer.id, rotated.id, first.id, second.id],
      maxPasses: 8,
    } as const;
    const plan = projectSceneGeometry(graph, request);
    for (const patch of plan.patches) {
      graph.updateComponent(patch.nodeId, 'transform', patch.transform);
    }

    expect(plan.diagnostics).toEqual([]);
    expect(graph.getNode(first.id)?.components.transform).toMatchObject({
      x: 0,
      y: 0,
    });
    expect(graph.getNode(second.id)?.components.transform).toMatchObject({
      x: 50,
      y: 0,
    });
    expect(graph.getNode(rotated.id)?.components.transform).toMatchObject({
      width: 90,
      height: 20,
      rotation: 90,
    });
    expect(graph.getNode(outer.id)?.components.transform).toMatchObject({
      width: 20,
      height: 90,
    });
    expect(projectSceneGeometry(graph, request).patches).toEqual([]);
  });

  it('projects hard-minimum Inside stroke locally and independently from paint count', () => {
    const graph = createStandaloneSceneGraph();
    const baseFlex = {
      mode: 'flex' as const,
      direction: 'horizontal' as const,
      sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
      alignment: { horizontal: 'start' as const, vertical: 'start' as const },
      distribution: { mode: 'packed' as const, gap: 0 },
      wrap: false,
      counterAxis: { mode: 'auto' as const },
      stacking: 'last-on-top' as const,
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      strokesIncludedInLayout: true,
    };
    const parent = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 80, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: { ...baseFlex, strokesIncludedInLayout: false },
      },
      strokes: {
        strokes: [
          {
            ...createDefaultStroke(),
            position: 'inside',
            weight: uniformValue(20),
          },
        ],
      },
    });
    parent.id = 'parent';
    const included = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          ...baseFlex,
          padding: { top: 0, right: 20, bottom: 0, left: 20 },
        },
      },
      layoutChild: {
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      },
      strokes: {
        strokes: Array.from({ length: 3 }, () => ({
          ...createDefaultStroke(),
          position: 'inside' as const,
          weight: uniformValue(10),
        })),
      },
    });
    included.id = 'included';
    const excluded = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: { ...baseFlex, strokesIncludedInLayout: false },
      },
      layoutChild: {
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      },
      strokes: {
        strokes: [
          {
            ...createDefaultStroke(),
            position: 'inside',
            weight: uniformValue(30),
          },
        ],
      },
    });
    excluded.id = 'excluded';
    graph.addNode(parent);
    graph.addNode(included, parent.id);
    graph.addNode(excluded, parent.id);

    const plan = projectSceneGeometry(graph, {
      environment,
      allowedNodeIds: [parent.id, included.id, excluded.id],
      maxPasses: 8,
    });

    expect(plan.diagnostics).toEqual([]);
    expect(plan.patches).toEqual([
      {
        nodeId: 'excluded',
        preserveFractionalTransform: true,
        transform: { x: 230, y: 0, width: 170, height: 20, rotation: 0 },
      },
      {
        nodeId: 'included',
        preserveFractionalTransform: true,
        transform: { x: 0, y: 0, width: 230, height: 20, rotation: 0 },
      },
    ]);
  });

  it('projects Fill sizing through the current Flex contract', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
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
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          strokesIncludedInLayout: true,
        },
      },
    });
    frame.id = 'frame';
    const child = createTestNode('rect', {
      transform: { x: 50, y: 10, width: 20, height: 10, rotation: 0 },
      layoutChild: {
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      },
    });
    child.id = 'child';
    graph.addNode(frame);
    graph.addNode(child, frame.id);

    const plan = projectSceneGeometry(graph, {
      environment,
      allowedNodeIds: [frame.id, child.id],
      maxPasses: 8,
    });

    expect(plan.diagnostics).toEqual([]);
    expect(plan.patches).toEqual([
      {
        nodeId: 'child',
        preserveFractionalTransform: true,
        transform: { x: 0, y: 0, width: 200, height: 10, rotation: 0 },
      },
    ]);
  });

  it('equalizes nested Fill content areas while preserving unequal padding', () => {
    const graph = createStandaloneSceneGraph();
    const flexLayout = {
      mode: 'flex' as const,
      direction: 'horizontal' as const,
      sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
      alignment: { horizontal: 'start' as const, vertical: 'start' as const },
      distribution: { mode: 'packed' as const, gap: 10 },
      wrap: false,
      counterAxis: { mode: 'auto' as const },
      stacking: 'last-on-top' as const,
      padding: { top: 0, right: 10, bottom: 0, left: 10 },
      strokesIncludedInLayout: true,
    };
    const frame = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 40, rotation: 0 },
      children: { clipContent: false, flexLayout },
    });
    frame.id = 'frame';
    const padded = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          ...flexLayout,
          distribution: { mode: 'packed', gap: 0 },
          padding: { top: 0, right: 20, bottom: 0, left: 20 },
        },
      },
      layoutChild: {
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      },
    });
    padded.id = 'padded';
    const plain = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          ...flexLayout,
          distribution: { mode: 'packed', gap: 0 },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      },
      layoutChild: {
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      },
    });
    plain.id = 'plain';
    graph.addNode(frame);
    graph.addNode(padded, frame.id);
    graph.addNode(plain, frame.id);

    const request = {
      environment,
      allowedNodeIds: [frame.id, padded.id, plain.id],
      maxPasses: 8,
    } as const;
    const plan = projectSceneGeometry(graph, request);
    for (const patch of plan.patches) {
      graph.updateComponent(patch.nodeId, 'transform', patch.transform);
    }

    expect(plan.diagnostics).toEqual([]);
    expect(graph.getNode('padded')?.components.transform.width).toBe(205);
    expect(graph.getNode('plain')?.components.transform.width).toBe(165);
    expect(graph.getNode('padded')!.components.transform.width - 40).toBe(
      graph.getNode('plain')!.components.transform.width,
    );
    expect(projectSceneGeometry(graph, request).patches).toEqual([]);

    graph.updateComponent('padded', 'children', {
      flexLayout: {
        ...graph.getNode('padded')!.components.children!.flexLayout!,
        padding: { top: 0, right: 30, bottom: 0, left: 30 },
      },
    });
    const redistributed = projectSceneGeometry(graph, request);
    for (const patch of redistributed.patches) {
      graph.updateComponent(patch.nodeId, 'transform', patch.transform);
    }

    expect(redistributed.diagnostics).toEqual([]);
    expect(graph.getNode('padded')?.components.transform.width).toBe(215);
    expect(graph.getNode('plain')?.components.transform.width).toBe(155);
    expect(graph.getNode('padded')!.components.transform.width - 60).toBe(
      graph.getNode('plain')!.components.transform.width,
    );
  });

  it('returns one atomic closed plan and is idempotent after applying it', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { x: 100, y: 200, width: 100, height: 40, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: { mode: 'packed', gap: 8 },
          wrap: false,
          counterAxis: { mode: 'auto' },
          stacking: 'last-on-top',
          padding: { top: 4, right: 6, bottom: 4, left: 6 },
          strokesIncludedInLayout: true,
        },
      },
    });
    frame.id = 'frame';
    const first = createTestNode('rect', {
      transform: { x: 50, y: 50, width: 10, height: 12, rotation: 0 },
    });
    first.id = 'first';
    const second = createTestNode('rect', {
      transform: { x: 60, y: 50, width: 20, height: 14, rotation: 0 },
    });
    second.id = 'second';
    const foreign = createTestNode('rect', {
      transform: { x: 777, y: 888, width: 30, height: 30, rotation: 0 },
    });
    foreign.id = 'foreign';
    graph.addNode(frame);
    graph.addNode(first, frame.id);
    graph.addNode(second, frame.id);
    graph.addNode(foreign);

    const request = {
      environment,
      allowedNodeIds: [frame.id, first.id, second.id],
      maxPasses: 8,
    } as const;
    const plan = projectSceneGeometry(graph, request);

    expect(plan.diagnostics).toEqual([]);
    expect(plan.patches).toEqual([
      {
        nodeId: 'first',
        preserveFractionalTransform: true,
        transform: { x: 6, y: 4, width: 10, height: 12, rotation: 0 },
      },
      {
        nodeId: 'second',
        preserveFractionalTransform: true,
        transform: { x: 24, y: 4, width: 20, height: 14, rotation: 0 },
      },
    ]);
    expect(graph.getNode('first')?.components.transform.x).toBe(50);
    expect(graph.getNode('second')?.components.transform.x).toBe(60);
    expect(graph.getNode('foreign')?.components.transform).toEqual({
      x: 777,
      y: 888,
      width: 30,
      height: 30,
      rotation: 0,
    });
    for (const patch of plan.patches) {
      graph.updateComponent(patch.nodeId, 'transform', patch.transform);
    }

    expect(projectSceneGeometry(graph, request).patches).toEqual([]);
  });

  it('projects vertical Hug container geometry and keeps it sticky while empty', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { x: 100, y: 200, width: 150, height: 80, rotation: 0 },
      children: {
        clipContent: true,
        flexLayout: {
          mode: 'flex',
          direction: 'vertical',
          sizing: { horizontal: 'hug', vertical: 'hug' },
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: { mode: 'packed', gap: 10 },
          wrap: false,
          counterAxis: { mode: 'auto' },
          stacking: 'last-on-top',
          padding: { top: 10, right: 10, bottom: 10, left: 10 },
          strokesIncludedInLayout: true,
        },
      },
    });
    frame.id = 'frame';
    const child = createTestNode('rect', {
      transform: { x: 40, y: 40, width: 50, height: 30, rotation: 0 },
    });
    child.id = 'child';
    graph.addNode(frame);
    graph.addNode(child, frame.id);
    graph.updateComponent(child.id, 'appearance', { opacity: 0 });

    const request = {
      environment,
      allowedNodeIds: [frame.id, child.id],
      maxPasses: 8,
    } as const;
    const plan = projectSceneGeometry(graph, request);

    expect(plan.diagnostics).toEqual([]);
    expect(plan.patches).toEqual([
      {
        nodeId: 'child',
        preserveFractionalTransform: true,
        transform: { x: 10, y: 10, width: 50, height: 30, rotation: 0 },
      },
      {
        nodeId: 'frame',
        preserveFractionalTransform: true,
        transform: { x: 100, y: 200, width: 70, height: 50, rotation: 0 },
      },
    ]);
    for (const patch of plan.patches) {
      graph.updateComponent(patch.nodeId, 'transform', patch.transform);
    }
    graph.updateComponent(child.id, 'appearance', {
      visible: false,
      opacity: 1,
    });

    expect(projectSceneGeometry(graph, request).patches).toEqual([]);

    graph.updateComponent(child.id, 'appearance', {
      visible: true,
      opacity: 1,
    });
    graph.updateComponent(child.id, 'transform', {
      x: 10,
      y: 10,
      width: 80,
      height: 40,
      rotation: 0,
    });
    expect(projectSceneGeometry(graph, request).patches).toEqual([
      {
        nodeId: 'frame',
        preserveFractionalTransform: true,
        transform: { x: 100, y: 200, width: 100, height: 60, rotation: 0 },
      },
    ]);
  });

  it('[AL-PROPERTY-020] uses effective ancestor visibility without mutating descendant visibility', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createTestNode('frame', {
      appearance: {
        opacity: 1,
        visible: false,
        locked: false,
        blendMode: 'normal',
      },
    });
    outer.id = 'outer';
    const inner = createTestNode('frame', {
      transform: { x: 20, y: 20, width: 150, height: 80, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'hug', vertical: 'hug' },
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: { mode: 'packed', gap: 10 },
          wrap: false,
          counterAxis: { mode: 'auto' },
          stacking: 'last-on-top',
          padding: { top: 10, right: 10, bottom: 10, left: 10 },
          strokesIncludedInLayout: true,
        },
      },
    });
    inner.id = 'inner';
    const child = createTestNode('rect', {
      transform: { x: 70, y: 60, width: 50, height: 30, rotation: 0 },
    });
    child.id = 'child';
    graph.addNode(outer);
    graph.addNode(inner, outer.id);
    graph.addNode(child, inner.id);
    const request = {
      environment,
      allowedNodeIds: [outer.id, inner.id, child.id],
      maxPasses: 8,
    } as const;

    expect(projectSceneGeometry(graph, request).patches).toEqual([]);
    expect(graph.getNode(child.id)?.components.appearance.visible).toBe(true);
    expect(graph.getNode(child.id)?.components.transform).toMatchObject({
      x: 70,
      y: 60,
    });

    graph.updateComponent(outer.id, 'appearance', { visible: true });
    expect(projectSceneGeometry(graph, request).patches).toEqual([
      {
        nodeId: 'child',
        preserveFractionalTransform: true,
        transform: { x: 10, y: 10, width: 50, height: 30, rotation: 0 },
      },
      {
        nodeId: 'inner',
        preserveFractionalTransform: true,
        transform: { x: 20, y: 20, width: 70, height: 50, rotation: 0 },
      },
    ]);
    expect(graph.getNode(child.id)?.components.appearance.visible).toBe(true);
  });

  it('uses the effective parent chain for a reparented local preview', () => {
    const graph = createStandaloneSceneGraph();
    const visibleParent = createTestNode('frame');
    visibleParent.id = 'visible-parent';
    const hiddenParent = createTestNode('frame', {
      appearance: {
        opacity: 1,
        visible: false,
        locked: false,
        blendMode: 'normal',
      },
    });
    hiddenParent.id = 'hidden-parent';
    const frame = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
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
          padding: { top: 10, right: 10, bottom: 10, left: 10 },
          strokesIncludedInLayout: true,
        },
      },
    });
    frame.id = 'frame';
    const child = createTestNode('rect', {
      transform: { x: 70, y: 20, width: 20, height: 20, rotation: 0 },
    });
    child.id = 'child';
    graph.addNode(visibleParent);
    graph.addNode(hiddenParent);
    graph.addNode(frame, visibleParent.id);
    graph.addNode(child, frame.id);

    const localScene = new LocalScene(graph);
    localScene.forOwner('reparent-preview').reparent(frame.id, hiddenParent.id);
    const projection = new SceneGeometryProjection({ environment });

    expect(
      projection.project(localGeometryRead(localScene, 'geometry'), {
        invalidatedIds: [frame.id],
      }).patches,
    ).toEqual(new Map());
    expect(child.components.appearance.visible).toBe(true);
  });

  it('settles both current Flex parents after reparent and reloads idempotently', () => {
    const graph = createStandaloneSceneGraph();
    const flexLayout = {
      mode: 'flex' as const,
      direction: 'horizontal' as const,
      sizing: { horizontal: 'hug' as const, vertical: 'hug' as const },
      alignment: { horizontal: 'start' as const, vertical: 'start' as const },
      distribution: { mode: 'packed' as const, gap: 10 },
      wrap: false,
      counterAxis: { mode: 'auto' as const },
      stacking: 'last-on-top' as const,
      padding: { top: 10, right: 10, bottom: 10, left: 10 },
      strokesIncludedInLayout: true,
    };
    const source = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 70, height: 50, rotation: 0 },
      children: { clipContent: true, flexLayout },
    });
    source.id = 'source';
    const target = createTestNode('frame', {
      transform: { x: 200, y: 0, width: 70, height: 50, rotation: 0 },
      children: { clipContent: true, flexLayout },
    });
    target.id = 'target';
    const moved = createTestNode('rect', {
      transform: { x: 10, y: 10, width: 50, height: 30, rotation: 0 },
    });
    moved.id = 'moved';
    const existing = createTestNode('rect', {
      transform: { x: 10, y: 10, width: 50, height: 30, rotation: 0 },
    });
    existing.id = 'existing';
    graph.addNode(source);
    graph.addNode(target);
    graph.addNode(moved, source.id);
    graph.addNode(existing, target.id);

    moveNodePreservingWorldPosition(graph, moved.id, target.id);
    const request = {
      environment,
      allowedNodeIds: [source.id, target.id, moved.id, existing.id],
      maxPasses: 8,
    } as const;
    const plan = projectSceneGeometry(graph, request);
    for (const patch of plan.patches) {
      graph.updateComponent(patch.nodeId, 'transform', patch.transform);
    }

    expect(graph.getNode('source')?.components.transform).toMatchObject({
      width: 70,
      height: 50,
    });
    expect(graph.getNode('target')?.components.transform).toMatchObject({
      width: 130,
      height: 50,
    });
    expect(graph.getNode('moved')?.components.transform).toMatchObject({
      x: 70,
      y: 10,
      width: 50,
      height: 30,
    });

    const reloaded = decodeNativeSceneSnapshot(
      encodeNativeSceneSnapshot(graph, ['source', 'target']),
    );
    expect(projectSceneGeometry(reloaded, request).patches).toEqual([]);
  });

  it('projects wrapped rows through the current seam and reloads idempotently', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 250, height: 300, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          alignment: { horizontal: 'start', vertical: 'center' },
          distribution: { mode: 'packed', gap: 10 },
          wrap: true,
          counterAxis: { mode: 'space-between' },
          stacking: 'last-on-top',
          padding: { top: 10, right: 10, bottom: 10, left: 10 },
          strokesIncludedInLayout: true,
        },
      },
    });
    frame.id = 'wrapped';
    const children = [80, 80, 100].map((height, index) => {
      const child = createTestNode('rect', {
        transform: { x: 50, y: 50, width: 100, height, rotation: 0 },
      });
      child.id = `child-${index}`;
      return child;
    });
    graph.addNode(frame);
    for (const child of children) graph.addNode(child, frame.id);

    const request = {
      environment,
      allowedNodeIds: [frame.id, ...children.map(({ id }) => id)],
      maxPasses: 8,
    } as const;
    const plan = projectSceneGeometry(graph, request);
    for (const patch of plan.patches) {
      graph.updateComponent(patch.nodeId, 'transform', patch.transform);
    }

    expect(plan.diagnostics).toEqual([]);
    expect(
      children.map(({ id }) => graph.getNode(id)?.components.transform),
    ).toEqual([
      { x: 10, y: 10, width: 100, height: 80, rotation: 0 },
      { x: 120, y: 10, width: 100, height: 80, rotation: 0 },
      { x: 10, y: 190, width: 100, height: 100, rotation: 0 },
    ]);

    const reloaded = decodeNativeSceneSnapshot(
      encodeNativeSceneSnapshot(graph, [frame.id]),
    );
    expect(projectSceneGeometry(reloaded, request).patches).toEqual([]);

    graph.updateComponent(children[0]!.id, 'layoutChild', {
      sizing: { horizontal: 'fixed', vertical: 'fill' },
      participation: 'flow',
      bounds: { horizontal: {}, vertical: {} },
    });
    graph.updateComponent(children[0]!.id, 'transform', { height: 20 });
    const runtimeFallback = projectSceneGeometry(graph, request);
    expect(runtimeFallback.diagnostics).toEqual([]);
    expect(runtimeFallback.patches).toEqual([
      {
        nodeId: children[0]!.id,
        preserveFractionalTransform: true,
        transform: { x: 10, y: 40, width: 100, height: 20, rotation: 0 },
      },
    ]);
    for (const patch of runtimeFallback.patches) {
      graph.updateComponent(patch.nodeId, 'transform', patch.transform);
    }
    expect(
      graph.getNode(children[0]!.id)?.components.layoutChild?.sizing.vertical,
    ).toBe('fill');
    expect(projectSceneGeometry(graph, request).patches).toEqual([]);
  });
});
