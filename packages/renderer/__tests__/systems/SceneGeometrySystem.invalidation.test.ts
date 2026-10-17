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
  allDirty,
  drain,
  projectConservatively,
  withGeometryPair,
} from './invariants/_fixedFreeGeometryFixture';
import { geometryInvalidationsForDirty } from '../../src/systems/SceneGeometryProjection';
import {
  buildGeometryDependencyIndex,
  indexedFlowParent,
} from '../../src/systems/sceneGeometry/dependencyGraph';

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

function seed(type: NodeType, flex = false, rotated = true) {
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
  const system = new SceneGeometrySystem();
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

function hugRow() {
  const graph = createStandaloneSceneGraph();
  const row = createNode('frame', {
    transform: { x: 0, y: 0, width: 10, height: 10 },
    children: {
      clipContent: false,
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        sizing: { horizontal: 'hug', vertical: 'hug' },
      },
    },
  });
  row.id = 'row';
  graph.addNode(row);
  for (const id of ['a', 'b', 'c']) {
    const item = createNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 20 },
    });
    item.id = id;
    graph.addNode(item, row.id);
  }
  const lone = createNode('frame', {
    transform: { x: 500, y: 0, width: 50, height: 50 },
  });
  lone.id = 'lone';
  graph.addNode(lone);
  const system = new SceneGeometrySystem();
  system.init(context(graph));
  system.update();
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

describe('SceneGeometrySystem deletion', () => {
  it('reflows only the container a deleted node left', () => {
    const { graph, close } = hugRow();
    try {
      const index = buildGeometryDependencyIndex(graphGeometryRead(graph));
      graph.removeNode('b');
      graph.removeNode('lone');
      const dirty = drain(graph);
      const lookup = (id: string) => indexedFlowParent(index, id);
      // Deleting used to be unclassified, which projected the whole page.
      expect(geometryInvalidationsForDirty(graph, dirty)).toBeUndefined();
      const facts = geometryInvalidationsForDirty(graph, dirty, false, lookup);
      expect(new Set(facts?.map(({ nodeId }) => nodeId))).toEqual(
        new Set(['row']),
      );
      expect(facts?.every(({ reason }) => reason === 'delete')).toBe(true);
      expect(geometryInvalidationsForDirty(graph, {
        ...dirty,
        nodes: new Set(['never-indexed']),
      }, false, lookup)).toBeUndefined();
    } finally {
      close();
    }
  });

  it('settles a deletion exactly as a whole-scene projection does', () => {
    withGeometryPair(hugRow, (optimized, reference) => {
      const rowWidth = () =>
        effectiveSceneGraph(optimized.graph, geometryTestScene(optimized.graph))
          .getNode('row')!.components.transform.width;
      const before = rowWidth();
      for (const owner of [optimized, reference]) owner.graph.removeNode('b');
      optimized.system.update(drain(optimized.graph));
      drain(reference.graph);
      reference.system.update(allDirty());
      expect(geometry(optimized.graph)).toEqual(geometry(reference.graph));
      // The hugging row lost one 40-wide item and the gap beside it.
      expect(rowWidth()).toBeLessThan(before - 40);
    });
  });
});

describe('SceneGeometrySystem semantic invalidation', () => {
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
            // A direct child: a fixed nested frame does not read its own
            // children, so a grandchild's size reaches no container above it.
            graph.updateComponent('nested', 'transform', { width: 90 });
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

