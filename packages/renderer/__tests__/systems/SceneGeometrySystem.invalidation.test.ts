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
import {
  departedContainerInvalidations,
  geometryInvalidationsForDirty,
  materializeSceneGeometry,
} from '../../src/systems/SceneGeometryProjection';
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

function seed(
  type: NodeType,
  flex = false,
  rotated = true,
  extraRoots: readonly NodeType[] = [],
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
  for (const extraType of extraRoots) {
    const extra = createNode(extraType, {
      transform: {
        x: 40,
        y: 80,
        width: 300,
        height: 200,
        rotation: 30,
        skew: 12,
      },
    });
    extra.id = extraType;
    graph.addNode(extra);
  }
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

describe('SceneGeometrySystem private geometry', () => {
  it('examines only the private patches an edit can change', () => {
    // An imported page opens with its derived geometry private: every hugging
    // row below settles in the derived-background layer, not the document.
    const graph = createStandaloneSceneGraph();
    for (let i = 0; i < 300; i++) {
      const row = createNode('frame', {
        transform: { x: 0, y: i * 50, width: 10, height: 10 },
        children: {
          clipContent: false,
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            sizing: { horizontal: 'hug', vertical: 'hug' },
          },
        },
      });
      row.id = `row-${i}`;
      graph.addNode(row);
      const item = createNode('rect', {
        transform: { x: 0, y: 0, width: 40, height: 20 },
      });
      item.id = `item-${i}`;
      graph.addNode(item, row.id);
    }
    const lone = createNode('rect', {
      transform: { x: 900, y: 0, width: 50, height: 50 },
    });
    lone.id = 'lone';
    graph.addNode(lone);
    const system = new SceneGeometrySystem();
    system.init(context(graph));
    system.update();
    drain(graph);
    const scene = geometryTestScene(graph);
    try {
      expect([...scene.overriddenIds()].length).toBeGreaterThanOrEqual(300);
      graph.updateComponent('lone', 'transform', { width: 60 });
      const dirty = drain(graph);
      const reads = vi.spyOn(graph, 'getNode');
      system.update(dirty);
      const readIds = new Set(reads.mock.calls.map(([id]) => id));
      reads.mockRestore();
      // Nothing about the rows changed, so none of their patches is revisited.
      expect([...readIds].filter((id) => id.startsWith('row-'))).toEqual([]);
      expect(
        effectiveSceneGraph(graph, scene).getNode('row-7')?.components.transform
          .width,
      ).not.toBe(10);
    } finally {
      system.destroy();
      graph.destroy();
    }
  });
});

describe('SceneGeometrySystem overlay changes', () => {
  it('projects nothing for an id that only a preview changed', () => {
    const { graph, system, close } = hugRow();
    try {
      const project = vi.spyOn(SceneGeometryProjection.prototype, 'project');
      // A gesture lifted 'b' in the overlay; the committed scene is unchanged.
      system.update({
        ...drain(graph),
        isEmpty: false,
        nodes: new Set(['b']),
        overlayOnlyNodes: new Set(['b']),
      });
      expect(project).not.toHaveBeenCalled();
      project.mockRestore();
    } finally {
      close();
    }
  });
});

describe('SceneGeometrySystem deletion', () => {
  it('commits no projection when a fixed frame loses a child', () => {
    const { graph, close } = hugRow();
    try {
      const fixed = createNode('frame', {
        transform: { x: 0, y: 300, width: 200, height: 200 },
      });
      fixed.id = 'fixed';
      graph.addNode(fixed);
      const leaf = createNode('rect', {
        transform: { x: 10, y: 10, width: 20, height: 20 },
      });
      leaf.id = 'leaf';
      graph.addNode(leaf, fixed.id);
      const change = departedContainerInvalidations(graph, ['leaf']);
      graph.removeNode('leaf');
      const project = vi.spyOn(SceneGeometryProjection.prototype, 'project');
      expect(materializeSceneGeometry(graph, change).passes).toBe(0);
      expect(project).not.toHaveBeenCalled();
      project.mockRestore();
    } finally {
      close();
    }
  });

  it('scopes a deletion to its old Flex parent and commits the matching reflow', () => {
    withGeometryPair(hugRow, (committed, reference) => {
      const { graph } = committed;
      const change = departedContainerInvalidations(graph, ['b', 'lone']);
      graph.batchUpdate(() => {
        graph.removeNode('b');
        graph.removeNode('lone');
        materializeSceneGeometry(graph, change);
      });

      const index = buildGeometryDependencyIndex(
        graphGeometryRead(reference.graph),
      );
      const lookup = (id: string) => indexedFlowParent(index, id);
      reference.graph.removeNode('b');
      reference.graph.removeNode('lone');
      const dirty = drain(reference.graph);
      expect(
        geometryInvalidationsForDirty(reference.graph, dirty),
      ).toBeUndefined();
      const facts = geometryInvalidationsForDirty(
        reference.graph,
        dirty,
        false,
        lookup,
      );
      expect(new Set(facts?.map(({ nodeId }) => nodeId))).toEqual(
        new Set(['row']),
      );
      expect(facts?.every(({ reason }) => reason === 'delete')).toBe(true);
      expect(
        geometryInvalidationsForDirty(
          reference.graph,
          {
            ...dirty,
            nodes: new Set(['never-indexed']),
          },
          false,
          lookup,
        ),
      ).toBeUndefined();
      materializeSceneGeometry(reference.graph, ['row']);
      expect(graph.getNode('row')?.components.transform).toEqual(
        reference.graph.getNode('row')?.components.transform,
      );
    });
  });

  it('defers text past the budget instead of failing the commit', () => {
    const { graph, close } = hugRow();
    const projection = new SceneGeometryProjection({ textLayoutMetrics: null });
    vi.spyOn(projection, 'project').mockReturnValue({
      patches: new Map([['row', { transform: { width: 77 } }]]),
      passes: 1,
      diagnostics: [
        {
          kind: 'text-measurement-limit',
          passes: 1,
          stages: ['text-intrinsic'],
          affectedIds: ['a'],
          deferredIds: ['a'],
        } as never,
      ],
      stageDurations: [],
    } as never);
    const system = new SceneGeometrySystem(projection);
    const marks: string[] = [];
    system.init({
      ...(context(graph) as object),
      dirtyTracker: {
        markNodeComponents: (id: string) => marks.push(id),
        markNode: (id: string) => marks.push(id),
      },
    } as never);
    try {
      expect(() => system.materialize(graph, ['row'])).not.toThrow();
      expect(graph.getNode('row')?.components.transform.width).toBe(77);
      // The next frame is owed the deferred text.
      expect(marks).toEqual(['a']);
    } finally {
      system.destroy();
      close();
    }
  });

  it('settles a deletion exactly as a whole-scene projection does', () => {
    withGeometryPair(hugRow, (optimized, reference) => {
      const rowWidth = () =>
        effectiveSceneGraph(
          optimized.graph,
          geometryTestScene(optimized.graph),
        ).getNode('row')!.components.transform.width;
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
  // Scene Geometry reads no Token: a Token change reaches it only as the
  // value writes propagation makes, which the node journal names.
  it.each([false, true])(
    'projects nothing for a frame that only staged an arrival (Tokens changed: %s)',
    (tokens) => {
      const graph = createStandaloneSceneGraph();
      graph.addNode(createNode('rect'));
      const system = new SceneGeometrySystem();
      system.init(context(graph));
      try {
        system.update();
        system.takeFrameStats();
        const landed = createNode('rect');
        graph.addNode(landed);
        const scan = vi.spyOn(graph, 'getAllNodes');
        system.update({
          ...allDirty(),
          tokens,
          stagedNodes: new Set([landed.id]),
          nodes: new Set<string>(),
        });
        expect(scan).not.toHaveBeenCalled();
        expect(system.takeFrameStats().passes).toBe(0);
      } finally {
        system.destroy();
        graph.destroy();
      }
    },
  );

  it.each(['instance', 'instanceOverrides', 'componentProperties'] as const)(
    'reopens an instance box when its %s changes',
    (component) => {
      const graph = createStandaloneSceneGraph();
      const instance = createNode('frame');
      graph.addNode(instance);
      try {
        const facts = geometryInvalidationsForDirty(graph, {
          ...allDirty(),
          nodes: new Set([instance.id]),
          nodeTouches: new Map([[instance.id, new Set([component])]]),
        });
        expect(
          facts
            ?.filter((fact) => fact.nodeId === instance.id)
            .map((fact) => fact.quantity),
        ).toEqual(
          expect.arrayContaining([
            'intrinsic-inline',
            'reservation-inline',
            'final-transform',
          ]),
        );
      } finally {
        graph.destroy();
      }
    },
  );

  it('re-projects only the containers a Token change wrote, not the page', () => {
    const { graph, system, close } = hugRow();
    for (let i = 0; i < 2000; i++) {
      graph.addNode(
        createNode('rect', {
          transform: { x: 1000 + i, y: 0, width: 10, height: 10 },
        }),
      );
    }
    system.update(allDirty());
    system.takeFrameStats();
    drain(graph);
    const project = vi.spyOn(SceneGeometryProjection.prototype, 'projectSteps');
    try {
      // Propagation writes the bound width of one item and the row's gap.
      graph.batchUpdate(() => {
        graph.updateComponent('a', 'transform', { width: 64 });
        graph.updateComponent('row', 'children', {
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            distribution: { mode: 'packed', gap: 12 },
            sizing: { horizontal: 'hug', vertical: 'hug' },
          },
        });
      });
      system.update({ ...drain(graph), tokens: true });
      const scoped = project.mock.calls.map(
        ([, options]) => options?.invalidations,
      );
      expect(scoped.length).toBeGreaterThan(0);
      for (const invalidations of scoped)
        expect(new Set(invalidations?.map(({ nodeId }) => nodeId))).toEqual(
          new Set(['a', 'row']),
        );
      expect(
        effectiveSceneGraph(graph, geometryTestScene(graph)).getNode('row')!
          .components.transform.width,
      ).toBe(10 + 64 + 12 + 40 + 12 + 40 + 10);
    } finally {
      project.mockRestore();
      close();
    }
  });

  it('skips scans and fixpoints for each settled leaf shape in one scene', () => {
    const leafKinds = ['ellipse', 'polygon', 'star', 'path'] as const;
    const owner = seed('rect', false, true, leafKinds);
    const allNodes = vi.spyOn(owner.graph, 'getAllNodes');
    try {
      for (const [index, id] of ['root', ...leafKinds].entries()) {
        const position = { x: 250 + index, y: -130 - index };
        owner.graph.updateComponent(id, 'transform', position);
        const dirty = drain(owner.graph);
        expect.soft(dirty.nodes, id).toEqual(new Set([id]));
        allNodes.mockClear();
        owner.system.update(dirty);
        expect.soft(allNodes, id).not.toHaveBeenCalled();
        expect.soft(owner.system.takeFrameStats().passes, id).toBe(0);
        expect
          .soft(owner.graph.getNode(id)?.components.transform, id)
          .toMatchObject(position);
        owner.system.update();
        expect
          .soft(owner.system.takeFrameStats().passes, `idle after ${id}`)
          .toBe(0);
      }
    } finally {
      allNodes.mockRestore();
      owner.close();
    }
  });

  it.each(['frame', 'group'] as const)(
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
