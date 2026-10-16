import { describe, expect, it, vi } from 'vitest';
import { createNode, type NodeType } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { DeltaSerializerV2 } from '../../src/render-core/delta/DeltaSerializerV2';
import {
  DecodedPoolV2,
  applyDeltaV2ToPool,
  dumpPoolJsonV2,
} from '../render-core/delta/_deltaDecodeV2';
import { GeometryResourcePendingError } from '../../src/geometry-projection';
import {
  SceneGeometryProjection,
  SceneGeometrySystem,
} from '../../src/systems/SceneGeometryProjection';
import {
  drain,
  projectConservatively,
  withGeometryPair,
} from './invariants/_fixedFreeGeometryFixture';

import { DEFAULT_GEOMETRY_STAGES } from '../../src/systems/sceneGeometry/defaultStages';
import { geometryTestScene } from './_geometryTestScene';
import { effectiveSceneGraph } from '../../src/rendering/helpers/effectiveSceneGraph';
import {
  graphGeometryRead,
  writeGeometryPlan,
} from '../../src/systems/sceneGeometry/readPlan';

type Graph = ReturnType<typeof createStandaloneSceneGraph>;

function context(graph: Graph) {
  return {
    localScene: geometryTestScene(graph),
    state: {
      getGraph: () => graph,
      getEditingState: () => ({ nodeId: null }),
      commitEphemeral: (write: () => void) => write(),
    },
  } as never;
}

function seed(
  type: NodeType,
  flex = false,
  rotated = true,
  conservative = false,
) {
  const graph = createStandaloneSceneGraph();
  const root = createNode(type, {
    transform: {
      x: 40,
      y: 80,
      width: 300,
      height: 200,
      rotation: rotated ? 30 : 0,
      ...(rotated ? { skew: 12 } : {}),
    },
    ...(flex
      ? { children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT } }
      : {}),
  });
  root.id = 'root';
  graph.addNode(root);
  if (type === 'frame' || type === 'group') {
    const nested = createNode('frame', {
      transform: { x: 25, y: 30, width: 100, height: 80, rotation: -15 },
      constraints: { horizontal: 'max', vertical: 'scale' },
    });
    nested.id = 'nested';
    graph.addNode(nested, root.id);
    const child = createNode('rect', {
      transform: { x: 10, y: 20, width: 30, height: 40, rotation: 5 },
    });
    child.id = 'child';
    graph.addNode(child, nested.id);
  }
  // These cases begin with a settled authored scene. Seed its canonical
  // geometry explicitly; initial/resource-only system repairs now stay private.
  const initial = new SceneGeometryProjection({
    textLayoutMetrics: null,
  }).project(graphGeometryRead(graph));
  graph.batchUpdate(() => writeGeometryPlan(graph, initial.patches));
  const system = new SceneGeometrySystem(
    conservative
      ? new SceneGeometryProjection({
          textLayoutMetrics: null,
          stages: DEFAULT_GEOMETRY_STAGES.map((stage) => ({ ...stage })),
        })
      : undefined,
  );
  system.init(context(graph));
  system.update();
  system.takeFrameStats();
  drain(graph);
  return {
    graph,
    system,
    close() {
      system.destroy();
      graph.destroy();
    },
  };
}

function geometry(graph: Graph) {
  return [
    ...effectiveSceneGraph(graph, geometryTestScene(graph)).getAllNodes(),
  ].map(([id, node]) => [id, node.parentId, node.components.transform]);
}

describe('SceneGeometrySystem semantic invalidation', () => {
  it('does not traverse an unrelated settled tree after adding a root', () => {
    const { graph, system, close } = seed('frame', true, false);
    const node = createNode('rect');
    node.id = 'new-root';
    graph.addNode(node);
    const dirty = drain(graph);
    const children = vi.spyOn(graph, 'getChildIds');
    try {
      system.update(dirty);
      expect(system.getDiagnostics()).toEqual([]);
      expect(children.mock.calls.some(([id]) => id === 'root')).toBe(false);
      expect(graph.getNode('new-root')?.components.transform).toEqual(
        node.components.transform,
      );
    } finally {
      children.mockRestore();
      close();
    }
  });

  it('does not add a second descendant walk when insertion affects the only tree', () => {
    const { graph, system, close } = seed('frame', false, false);
    const node = createNode('rect');
    node.id = 'new-child';
    graph.addNode(node, 'nested');
    const dirty = drain(graph);
    const children = vi.spyOn(graph, 'getChildIds');
    try {
      system.update(dirty);
      expect(system.getDiagnostics()).toEqual([]);
      expect(
        children.mock.calls.filter(([id]) => id === node.id).length,
      ).toBeLessThanOrEqual(1);
      expect(graph.getNode(node.id)?.parentId).toBe('nested');
    } finally {
      children.mockRestore();
      close();
    }
  });

  it('matches full dependency planning when edits leave a recently inserted tree', () => {
    const candidate = seed('frame', true, false);
    const reference = seed('frame', true, false, true);
    const append = (graph: Graph) => {
      const node = createNode('frame', {
        transform: { x: 500, y: 100, width: 100, height: 100 },
      });
      node.id = 'new-root';
      graph.addNode(node);
    };
    const edits: ((graph: Graph) => void)[] = [
      append,
      // Every-node input must not reuse the previous one-root index.
      (graph) =>
        graph.batchUpdate(() => {
          for (const id of graph.getAllNodes().keys())
            graph.updateComponent(id, 'transform', { width: 180, height: 150 });
        }),
      (graph) => graph.updateComponent('new-root', 'transform', { width: 220 }),
      (graph) => graph.updateComponent('nested', 'transform', { width: 120 }),
      (graph) => graph.moveNode('new-root', 'nested'),
      (graph) => graph.updateComponent('root', 'transform', { width: 480 }),
      (graph) => graph.removeNode('new-root'),
    ];
    try {
      for (const edit of edits) {
        edit(candidate.graph);
        edit(reference.graph);
        candidate.system.update(drain(candidate.graph));
        reference.system.update(drain(reference.graph));
        expect(geometry(candidate.graph)).toEqual(geometry(reference.graph));
        expect(candidate.system.getDiagnostics()).toEqual(
          reference.system.getDiagnostics(),
        );
      }
    } finally {
      candidate.close();
      reference.close();
    }
  });

  it.each([
    'rect',
    'ellipse',
    'polygon',
    'star',
    'path',
    'frame',
    'group',
  ] as const)(
    'does no scene scan or fixpoint for a settled %s root translation',
    (type) => {
      const { graph, system } = seed(type);
      const childrenBefore = effectiveSceneGraph(
        graph,
        geometryTestScene(graph),
      )
        .getDescendants('root')
        .map((node) => node.components.transform);
      graph.updateComponent('root', 'transform', { x: 250, y: -130 });
      const dirty = drain(graph);
      const allNodes = vi.spyOn(graph, 'getAllNodes');
      try {
        system.update(dirty);
        expect(allNodes).not.toHaveBeenCalled();
        expect(system.takeFrameStats().passes).toBe(0);
        expect(graph.getNode('root')?.components.transform).toMatchObject({
          x: 250,
          y: -130,
        });
        expect(
          effectiveSceneGraph(graph, geometryTestScene(graph))
            .getDescendants('root')
            .map((node) => node.components.transform),
        ).toEqual(childrenBefore);
        system.update();
        expect(system.takeFrameStats().passes).toBe(0);
      } finally {
        allNodes.mockRestore();
        system.destroy();
        graph.destroy();
      }
    },
  );

  it.each([
    ['frame', false],
    ['frame', true],
    ['group', false],
  ] as const)(
    'matches conservative projection across later edits in %s (Flex %s)',
    (type, flex) => {
      // A rotated auto-fit group's conservative reprojection has a separate
      // rounding drift. The translation-invariance test above pins that case;
      // this oracle uses an unsheared group to compare later layout operations.
      const edits = [
        (graph: Graph) =>
          graph.updateComponent('root', 'transform', { x: 250, y: -130 }),
        (graph: Graph) =>
          graph.updateComponent('root', 'transform', {
            width: 450,
            height: 320,
          }),
        (graph: Graph) =>
          graph.updateComponent('nested', 'transform', { x: 60, y: 75 }),
        (graph: Graph) =>
          graph.batchUpdate(() => {
            graph.updateComponent('root', 'transform', { x: -50, y: 110 });
            graph.updateComponent('child', 'transform', { width: 90 });
          }),
        (graph: Graph) => graph.moveNode('child', 'root'),
      ];
      withGeometryPair(
        () => seed(type, flex, type !== 'group'),
        (optimized, conservative) => {
          for (const edit of edits) {
            edit(optimized.graph);
            edit(conservative.graph);
            optimized.system.update(drain(optimized.graph));
            projectConservatively(conservative);
            expect(geometry(optimized.graph)).toEqual(
              geometry(conservative.graph),
            );
            expect(optimized.system.getDiagnostics()).toEqual(
              conservative.system.getDiagnostics(),
            );
          }
        },
      );
    },
  );

  it('revokes root XY precision when derived geometry resizes an auto-fitting group', () => {
    const { graph, system } = seed('group', false, false);
    const local = geometryTestScene(graph);
    const baseline = new DeltaSerializerV2(graph, local);
    const candidate = new DeltaSerializerV2(graph, local);
    const fullPool = new DecodedPoolV2();
    const precisePool = new DecodedPoolV2();
    try {
      applyDeltaV2ToPool(fullPool, baseline.serializeBulk());
      applyDeltaV2ToPool(precisePool, candidate.serializeBulk());
      const before = local.getEffectiveNode('root')!.components.transform.width;
      const canonicalBefore = graph.getNode('root')!.components.transform.width;
      graph.batchUpdate(() => {
        graph.updateComponent('root', 'transform', { x: 250, y: -130 });
        graph.updateComponent('nested', 'transform', {
          width: graph.getNode('nested')!.components.transform.width + 37,
        });
      });
      const dirty = drain(graph);
      expect(dirty.transformPositionOnly?.get('root')).toBe(true);
      system.update(dirty);
      expect(
        local.getEffectiveNode('root')!.components.transform.width,
      ).not.toBe(before);
      expect(graph.getNode('root')!.components.transform.width).toBe(
        canonicalBefore,
      );
      expect(dirty.transformPositionOnly?.get('root')).toBe(false);
      applyDeltaV2ToPool(fullPool, baseline.serializeIncremental(dirty.nodes));
      applyDeltaV2ToPool(
        precisePool,
        candidate.serializeIncremental(dirty.nodes, dirty),
      );
      expect(dumpPoolJsonV2(precisePool)).toBe(dumpPoolJsonV2(fullPool));
    } finally {
      baseline.dispose();
      candidate.dispose();
      local.clearAll();
      system.destroy();
      graph.destroy();
    }
  });

  it('retries unresolved geometry on a root translation', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('rect');
    graph.addNode(root);
    let ready = false;
    const project = vi.fn(() => {
      if (!ready) throw new GeometryResourcePendingError('resource');
      return new Map();
    });
    const system = new SceneGeometrySystem(
      new SceneGeometryProjection({ stages: [{ name: 'pending', project }] }),
    );
    try {
      system.init(context(graph));
      system.update();
      expect(system.getDiagnostics()[0]?.kind).toBe('resource-pending');
      drain(graph);
      project.mockClear();
      ready = true;
      graph.updateComponent(root.id, 'transform', { x: 70 });
      system.update(drain(graph));
      expect(project).toHaveBeenCalled();
      expect(system.getDiagnostics()).toEqual([]);
    } finally {
      system.destroy();
      graph.destroy();
    }
  });
});
