import { geometryTestScene } from './_geometryTestScene';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createNode,
  textSchema,
  type NodeComponents,
} from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { SceneGraphLike } from '@repo/engine/scene';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import {
  SceneGeometryProjection,
  SceneGeometrySystem,
  type GeometryReadView,
  type GeometryStage,
  type SceneGeometryPlan,
} from '../../src/systems/SceneGeometryProjection';
import { setActiveTextLayoutMetricsProvider } from '../../src/text-metrics';
import type { CanvasStateProvider, DirtyFlags } from '../../src/types';
import { GeometryResourcePendingError } from '../../src/geometry-projection';

afterEach(() => {
  setActiveTextLayoutMetricsProvider(null);
});

function readGraph(graph: SceneGraphLike): GeometryReadView {
  return {
    getNode: (id) => graph.getNode(id),
    getParentId: (id) => graph.getNode(id)?.parentId,
    getChildIds: (id) => graph.getChildIds(id),
    getRootIds: () => graph.getRootIds(),
  };
}

function applyPlan(graph: SceneGraphLike, plan: SceneGeometryPlan): void {
  for (const [id, patch] of plan) {
    for (const [key, component] of Object.entries(patch)) {
      graph.updateComponent(
        id,
        key as keyof NodeComponents,
        component as never,
      );
    }
  }
}

function serialize(plan: SceneGeometryPlan): unknown {
  return [...plan.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([id, patch]) => [id, patch]);
}

function emptyDirty(ids: readonly string[]): DirtyFlags {
  return {
    isEmpty: ids.length === 0,
    nodes: new Set(ids),
    nodeTouches: new Map(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    tokens: false,
    presence: false,
  };
}

function writeText(graph: SceneGraphLike, id: string, value: string): void {
  const node = graph.getNode(id);
  if (!node?.components.text) throw new Error(`Expected text node ${id}`);
  const fragment = node.components.text.doc;
  while (fragment.length > 0) fragment.delete(0);
  const doc = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(
      null,
      value ? [textSchema.text(value)] : [],
    ),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, doc.toJSON(), fragment);
}

describe('SceneGeometryProjection pipeline', () => {
  it('returns one immutable plan for constraints without mutating the source graph', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    });
    const child = createNode('rect', {
      transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 },
      constraints: { horizontal: 'max', vertical: 'min' },
    });
    graph.addNode(frame);
    graph.addNode(child, frame.id);

    const result = new SceneGeometryProjection().project(readGraph(graph), {
      invalidatedIds: [frame.id],
      previousContainerSizes: new Map([
        [frame.id, { width: 100, height: 100 }],
      ]),
    });

    expect(graph.getNode(child.id)?.components.transform.x).toBe(10);
    expect(result.patches.get(child.id)?.transform?.x).toBe(110);
    expect(result.diagnostics).toEqual([]);

    applyPlan(graph, result.patches);
    const settled = new SceneGeometryProjection().project(readGraph(graph), {
      invalidatedIds: [frame.id],
      previousContainerSizes: new Map([
        [frame.id, { width: 200, height: 100 }],
      ]),
    });
    expect(settled.patches.size).toBe(0);
  });

  it('scales a fill group children and internal gaps by the same ratio before auto-fit', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 300, height: 100, rotation: 0 },
      children: {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          distribution: { mode: 'packed', gap: 0 },
        },
      },
    });
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
      layoutChild: {
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      },
    });
    const first = createNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
    });
    const second = createNode('rect', {
      transform: { x: 60, y: 0, width: 40, height: 40, rotation: 0 },
    });
    graph.addNode(frame);
    graph.addNode(group, frame.id);
    graph.addNode(first, group.id);
    graph.addNode(second, group.id);

    const result = new SceneGeometryProjection().project(readGraph(graph), {
      invalidatedIds: [frame.id],
    });

    expect(result.patches.get(group.id)?.transform?.width).toBe(300);
    expect(result.patches.get(first.id)?.transform?.width).toBe(120);
    expect(result.patches.get(second.id)?.transform).toMatchObject({
      x: 180,
      width: 120,
    });
  });

  it('produces the same plan for every dirty-id permutation', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
      children: {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'horizontal',
          distribution: { mode: 'packed', gap: 20 },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      },
    });
    const first = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    const second = createNode('rect', {
      transform: { x: 18, y: 0, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(frame);
    graph.addNode(first, frame.id);
    graph.addNode(second, frame.id);
    const projection = new SceneGeometryProjection();

    const forward = projection.project(readGraph(graph), {
      invalidatedIds: [frame.id, second.id, first.id],
    });
    const reverse = projection.project(readGraph(graph), {
      invalidatedIds: [first.id, second.id, frame.id],
    });

    expect(serialize(forward.patches)).toEqual(serialize(reverse.patches));
  });

  it('projects tight auto-fit bounds for groups and one-variant component sets', () => {
    const graph = createStandaloneSceneGraph();
    const group = createNode('group', {
      transform: { x: 5, y: 6, width: 500, height: 500, rotation: 0 },
    });
    const groupChild = createNode('rect', {
      transform: { x: 30, y: 40, width: 100, height: 80, rotation: 0 },
    });
    const componentSet = createNode('frame', {
      transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
      componentSet: { defaultVariantId: '', variantAxes: [] },
      componentVariant: { coordinates: {} },
    });
    const variant = createNode('frame', {
      transform: { x: 30, y: 40, width: 100, height: 80, rotation: 0 },
      componentVariant: { coordinates: {} },
    });
    graph.addNode(group);
    graph.addNode(groupChild, group.id);
    graph.addNode(componentSet);
    graph.addNode(variant, componentSet.id);

    const result = new SceneGeometryProjection().project(readGraph(graph));

    expect(result.patches.get(group.id)?.transform).toMatchObject({
      x: 35,
      y: 46,
      width: 100,
      height: 80,
    });
    expect(result.patches.get(groupChild.id)?.transform).toMatchObject({
      x: 0,
      y: 0,
    });
    expect(result.patches.get(componentSet.id)?.transform).toMatchObject({
      x: 30,
      y: 40,
      width: 100,
      height: 80,
    });
    expect(result.patches.get(variant.id)?.transform).toMatchObject({
      x: 0,
      y: 0,
    });
  });

  it('projects every text auto-resize mode from one canonical measurement route', () => {
    // The route is the installed {@link TextLayoutMetricsProvider}, and it is
    // the ONLY one: with none installed the stage writes nothing at all, so a
    // mode taking a number it does not own would have to take it from here.
    // The measurement is fractional on purpose — every axis a mode owns is
    // ceiled (129.25 -> 130, 364.5 -> 365, 121.5 -> 122), restoring the
    // lower-bound guarantee that a box must never be narrower than its own
    // content (see `textIntrinsicSize.ts#ceilContentExtent`).
    const measured = { width: 129.25, height: 364.5 };
    setActiveTextLayoutMetricsProvider({
      internFont: () => 0,
      measureText: (request) => ({
        revision: request.revision,
        logicalSize: measured,
        firstLine: { blockSize: 121.5, baselineFromTop: 97.2 },
      }),
    });

    const graph = createStandaloneSceneGraph();
    const both = createNode('text', {
      transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
    });
    const height = createNode('text', {
      transform: { x: 0, y: 0, width: 80, height: 1, rotation: 0 },
    });
    const width = createNode('text', {
      transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
    });
    const fixed = createNode('text', {
      transform: { x: 0, y: 0, width: 200, height: 50, rotation: 0 },
    });
    graph.addNode(both);
    graph.addNode(height);
    graph.addNode(width);
    graph.addNode(fixed);
    graph.updateComponent(both.id, 'text', { autoResize: 'auto-both' });
    graph.updateComponent(height.id, 'text', { autoResize: 'auto-height' });
    graph.updateComponent(width.id, 'text', { autoResize: 'auto-width' });
    graph.updateComponent(fixed.id, 'text', { autoResize: 'fixed' });
    writeText(graph, both.id, 'Hello');
    writeText(graph, height.id, 'The quick brown fox jumps over the lazy dog');
    writeText(graph, width.id, 'Hello world');
    writeText(graph, fixed.id, 'Unchanged');

    const result = new SceneGeometryProjection().project(readGraph(graph));

    expect(result.patches.get(both.id)?.transform).toMatchObject({
      width: 130,
      height: 365,
    });
    expect(result.patches.get(height.id)?.transform).toMatchObject({
      width: 80,
      height: 365,
    });
    expect(result.patches.get(width.id)?.transform).toMatchObject({
      width: 130,
      height: 122,
    });
    expect(result.patches.has(fixed.id)).toBe(false);
  });

  it('keeps normal-frame Left/Top children fixed when their parent resizes', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    const child = createNode('rect', {
      transform: { x: 10, y: 15, width: 20, height: 25, rotation: 0 },
    });
    graph.addNode(frame);
    graph.addNode(child, frame.id);

    const result = new SceneGeometryProjection().project(readGraph(graph), {
      invalidatedIds: [frame.id],
      previousContainerSizes: new Map([
        [frame.id, { width: 100, height: 100 }],
      ]),
    });

    expect(result.patches.has(child.id)).toBe(false);
  });

  it('detects a periodic extension stage and reports the responsible stage', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(node);
    const oscillating: GeometryStage = {
      name: 'oscillating-test-stage',
      project({ read }): SceneGeometryPlan {
        const current = read.getNode(node.id)!.components.transform;
        return new Map([
          [
            node.id,
            {
              transform: { ...current, width: current.width === 10 ? 20 : 10 },
            },
          ],
        ]);
      },
    };

    const result = new SceneGeometryProjection({
      stages: [oscillating],
      maxPasses: 3,
    }).project(readGraph(graph), { invalidatedIds: [node.id] });

    expect(result.passes).toBe(2);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        kind: 'cycle',
        stages: ['oscillating-test-stage'],
        period: 2,
      }),
    ]);
  });

  it('fails closed while a geometry resource is pending', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(node);
    const pending: GeometryStage = {
      name: 'text-measurement',
      project() {
        throw new GeometryResourcePendingError('font:Inter:400:normal');
      },
    };

    const result = new SceneGeometryProjection({ stages: [pending] }).project(
      readGraph(graph),
    );

    expect(result.patches.size).toBe(0);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        kind: 'resource-pending',
        stages: ['text-measurement'],
        resourceKeys: ['font:Inter:400:normal'],
      }),
    ]);
  });

  it('[AL-E2E-NEST-003] rejects a measured nested plan when the source revision changes during a stage', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(node);
    const stale: GeometryStage = {
      name: 'stale-measurement',
      project({ read }) {
        const current = read.getNode(node.id)!.components.transform;
        graph.updateComponent(node.id, 'transform', { ...current, width: 30 });
        return new Map([[node.id, { transform: { ...current, width: 20 } }]]);
      },
    };
    const liveRead: GeometryReadView = {
      ...readGraph(graph),
      getRevision: () => graph.getVersion(),
    };

    const result = new SceneGeometryProjection({ stages: [stale] }).project(
      liveRead,
    );

    expect(result.patches.size).toBe(0);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        kind: 'stale-revision',
        stages: ['stale-measurement'],
      }),
    ]);
    expect(graph.getNode(node.id)?.components.transform.width).toBe(30);
  });
});

describe('SceneGeometrySystem ownership', () => {
  it('applies startup derived patches privately and re-feeds changed ids', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
      children: {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'horizontal',
          distribution: { mode: 'packed', gap: 20 },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      },
    });
    const first = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    const second = createNode('rect', {
      transform: { x: 18, y: 0, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(frame);
    graph.addNode(first, frame.id);
    graph.addNode(second, frame.id);
    const commitEphemeral = vi.fn((write: () => void) => write());
    const state = {
      getGraph: () => graph,
      getEditingState: () => ({ nodeId: null }),
      commitEphemeral,
      updateComponent: (id: string, key: keyof NodeComponents, patch: never) =>
        graph.updateComponent(id, key, patch),
    } as unknown as CanvasStateProvider;
    const system = new SceneGeometrySystem();
    system.init({ state, localScene: geometryTestScene(graph) } as never);
    const dirty = emptyDirty([frame.id]);

    system.update(dirty);

    expect(commitEphemeral).not.toHaveBeenCalled();
    expect(
      geometryTestScene(graph).getEffectiveNode(second.id)?.components.transform
        .x,
    ).toBe(30);
    expect(dirty.nodes.has(second.id)).toBe(true);
  });

  it('refuses to write a non-converged plan', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(node);
    const oscillating: GeometryStage = {
      name: 'oscillating-test-stage',
      project({ read }) {
        const current = read.getNode(node.id)!.components.transform;
        return new Map([
          [
            node.id,
            {
              transform: { ...current, width: current.width === 10 ? 20 : 10 },
            },
          ],
        ]);
      },
    };
    const projection = new SceneGeometryProjection({
      stages: [oscillating],
      maxPasses: 2,
    });
    const commitEphemeral = vi.fn((write: () => void) => write());
    const state = {
      getGraph: () => graph,
      getEditingState: () => ({ nodeId: null }),
      commitEphemeral,
    } as unknown as CanvasStateProvider;
    const system = new SceneGeometrySystem(projection);
    system.init({ state } as never);

    system.update(emptyDirty([node.id]));

    expect(commitEphemeral).not.toHaveBeenCalled();
    expect(graph.getNode(node.id)?.components.transform.width).toBe(10);
    expect(system.getDiagnostics()).toEqual([
      expect.objectContaining({ kind: 'cycle', period: 2 }),
    ]);
  });
});
