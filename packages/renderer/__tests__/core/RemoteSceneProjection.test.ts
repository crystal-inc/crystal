import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { clearTextIntrinsicMetricsCache } from '../../src/systems/sceneGeometry/textIntrinsicSize';
import { SceneGeometryProjection } from '../../src/systems/SceneGeometryProjection';
import { getParentWorldOffset, getWorldTransform } from '@repo/engine/geometry';
import { describe, it, expect, vi } from 'vitest';
import {
  LocalScene,
  componentLayerId,
  type ComponentIndexReader,
  type ComponentIndexChange,
  type ComponentIndexChangeSource,
  type SceneGraphLike,
} from '@repo/engine/scene';
import { buildTextDocFragment, createInstanceNode } from '@repo/engine/nodes';
import type { TextLayoutMetricsProvider } from '../../src/text-metrics/types';
import {
  createStandaloneSceneGraph,
  createTestNode,
  createTestComponentIndex,
} from '@repo/engine/testing';
import type {
  GesturePresence,
  PresenceProvider,
  RemoteCollaborator,
} from '../../src/core/PresenceProvider';
import { RemoteSceneProjection } from '../../src/core/RemoteSceneProjection';
import { createAuthoredLocalScenePublisher } from '../../src/core/AuthoredLocalScenePublisher';
import { effectiveSceneGraph } from '../../src/rendering/helpers/effectiveSceneGraph';
import { drawnScene } from '../../src/rendering/helpers/presenceSceneGraph';
import {
  WorldTransformCache,
  getNodeWorldCorners,
} from '@repo/engine/geometry';

function fixture(
  geometry?: SceneGeometryProjection,
  index?: (graph: SceneGraphLike) => ComponentIndexReader,
) {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createTestNode('rect', {
      transform: { x: 10, y: 20, width: 40, height: 30 },
    }),
    id: 'node',
  });
  const scene = new LocalScene(graph);
  const listeners = new Set<() => void>();
  const stateListeners = new Set<() => void>();
  let peers: readonly RemoteCollaborator[] = [];
  let local: GesturePresence | null = null;
  const presence: PresenceProvider = {
    getRemoteCollaborators: () => peers,
    getLocalPresence: () => local,
    setLocalPresence: (next) => {
      local = next;
      for (const cb of listeners) cb();
    },
    getRemotePresences: () => new Map(),
    subscribe: (cb) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    setLocalKey: () => {},
    setSharedKey: () => {},
    getKeyedPresences: () => new Map(),
    subscribeKeyed: () => () => {},
  };
  const invalidate = vi.fn();
  const components = index?.(graph) ?? createTestComponentIndex(graph, 'page');
  const projection = new RemoteSceneProjection(
    {
      getGraph: () => graph,
      getActivePageId: () => 'page',
      getComponentIndex: () => components,
      subscribe: (cb) => {
        stateListeners.add(cb);
        return () => {
          stateListeners.delete(cb);
        };
      },
    },
    presence,
    scene,
    invalidate,
    geometry,
  );
  const peer = (x: number, id = 'remote'): RemoteCollaborator => ({
    id,
    connectionId: id,
    viewId: id,
    userId: id,
    name: id,
    color: 0xff00ffff,
    pageId: 'page',
    cursor: null,
    selectedNodeIds: ['node'],
    gesture: {
      gestureId: id,
      kind: 'drag',
      nodeIds: ['node'],
      overrides: new Map([
        [
          'node',
          {
            transform: {
              ...graph.getNode('node')!.components.transform,
              x,
              y: 20,
            },
          },
        ],
      ]),
    },
  });
  return {
    graph,
    scene,
    presence,
    projection,
    peer,
    invalidate,
    notifyState() {
      for (const cb of stateListeners) cb();
    },
    update(next: readonly RemoteCollaborator[]) {
      peers = next;
      for (const cb of listeners) cb();
    },
  };
}

describe('RemoteSceneProjection', () => {
  it('refreshes ghost geometry from parent inputs, skips unrelated roots, and disposes source listeners', () => {
    const geometry = new SceneGeometryProjection({ textLayoutMetrics: null });
    const project = vi.spyOn(geometry, 'project');
    const f = fixture(geometry);
    const parent = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 500, height: 100 },
      children: {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'horizontal',
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      },
    });
    f.graph.addNode(parent);
    const ghost = {
      ...createTestNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 20 },
      }),
      id: 'ghost',
    };
    const peer: RemoteCollaborator = {
      ...f.peer(0),
      gesture: undefined,
      previewRevision: 'ghost/1',
      scenePreview: {
        previewId: 'ghost',
        overrides: new Map(),
        ghosts: [{ node: ghost, parentId: parent.id }],
        hiddenNodeIds: [],
        reparents: [],
        reorders: [],
      },
    };
    try {
      f.update([peer]);
      expect(f.scene.getEffectiveNode('ghost')?.components.transform.x).toBe(0);
      const calls = project.mock.calls.length;
      f.graph.addNode({ ...createTestNode('rect'), id: 'unrelated' });
      f.graph.updateComponent('unrelated', 'transform', { width: 321 });
      f.notifyState();
      expect(project).toHaveBeenCalledTimes(calls);
      f.graph.updateComponent(parent.id, 'children', {
        flexLayout: {
          ...parent.components.children!.flexLayout!,
          padding: { top: 0, right: 0, bottom: 0, left: 20 },
        },
      });
      expect(f.scene.getEffectiveNode('ghost')?.components.transform.x).toBe(
        20,
      );
      expect(project).toHaveBeenCalledTimes(calls + 1);
      f.notifyState();
      expect(project).toHaveBeenCalledTimes(calls + 1);
      f.projection.dispose();
      f.graph.updateComponent(parent.id, 'transform', { width: 600 });
      f.notifyState();
      f.projection.refreshGeometry([parent.id]);
      expect(project).toHaveBeenCalledTimes(calls + 1);
      expect(f.scene.isEmpty()).toBe(true);
    } finally {
      f.projection.dispose();
      project.mockRestore();
    }
  });

  it.each([false, true])(
    'refreshes foreign component geometry for canonical/ghost occurrences (ghost=%s)',
    (ghost) => {
      const source = createStandaloneSceneGraph();
      source.addNode({
        ...createTestNode('frame', {
          componentSet: { defaultVariantId: 'variant', variantAxes: [] },
        }),
        id: 'set',
      });
      source.addNode(
        {
          ...createTestNode('frame', {
            componentVariant: { coordinates: {} },
            transform: { x: 0, y: 0, width: 100, height: 20 },
          }),
          id: 'variant',
        },
        'set',
      );
      const listeners = new Set<(change: ComponentIndexChange) => void>();
      const sourceIndex = createTestComponentIndex(source, 'source');
      const f = fixture(undefined, () => {
        const index: ComponentIndexReader & ComponentIndexChangeSource = {
          ...sourceIndex,
          resolveComponentSet: (reference) =>
            sourceIndex.resolveComponentSet({ ...reference, pageId: 'source' }),
          getInstances: () =>
            ghost ? [] : [{ pageId: 'page', nodeId: 'instance' }],
          subscribeComponentIndex: (cb) => {
            listeners.add(cb);
            return () => {
              listeners.delete(cb);
            };
          },
        };
        return index;
      });
      const parent = {
        ...createTestNode('frame', {
          transform: { x: 0, y: 0, width: 100, height: 20 },
          children: {
            flexLayout: {
              ...DEFAULT_FLEX_LAYOUT,
              direction: 'horizontal',
              sizing: { horizontal: 'hug', vertical: 'hug' },
              padding: { top: 0, right: 0, bottom: 0, left: 0 },
            },
          },
        }),
        id: 'parent',
      };
      f.graph.addNode(parent);
      const instance = {
        ...createInstanceNode({
          componentSetId: 'set',
          variantId: 'variant',
          transform: { x: 0, y: 0, width: 100, height: 20, rotation: 0 },
        }),
        id: 'instance',
      };
      if (!ghost) f.graph.addNode(instance, parent.id);
      const peer: RemoteCollaborator = {
        ...f.peer(0),
        gesture: undefined,
        previewRevision: 'instance/1',
        scenePreview: {
          previewId: 'instance',
          overrides: ghost
            ? new Map()
            : new Map([['instance', { transform: { rotation: 90 } }]]),
          ghosts: ghost ? [{ node: instance, parentId: parent.id }] : [],
          hiddenNodeIds: [],
          reparents: [],
          reorders: [],
        },
      };
      try {
        f.update([peer]);
        const version = f.graph.getVersion();
        expect(
          f.scene.getEffectiveNode('parent')?.components.transform.width,
        ).toBe(ghost ? 100 : 20);
        source.updateComponent(
          'variant',
          'transform',
          ghost ? { width: 150 } : { height: 60 },
        );
        for (const cb of listeners)
          cb({
            pageId: 'source',
            componentSetIds: new Set(['set']),
            nodeIds: new Set(['variant']),
          });
        expect(
          f.scene.getEffectiveNode('parent')?.components.transform.width,
        ).toBe(ghost ? 150 : 60);
        expect(f.graph.getVersion()).toBe(version);
        f.update([]);
        expect(f.scene.isEmpty()).toBe(true);
        f.projection.dispose();
        expect(listeners.size).toBe(0);
      } finally {
        f.projection.dispose();
      }
    },
  );

  it('refreshes resource availability on state wakes and same-provider metrics only at the bounded resource hook', () => {
    let height = 60;
    let provider: TextLayoutMetricsProvider | null = null;
    const metrics: TextLayoutMetricsProvider = {
      internFont: () => 1,
      measureText: (request) => ({
        revision: request.revision,
        logicalSize: { width: 400, height },
        firstLine: { blockSize: height, baselineFromTop: height * 0.8 },
      }),
    };
    const geometry = new SceneGeometryProjection({
      getTextLayoutMetrics: () => provider,
    });
    const project = vi.spyOn(geometry, 'project');
    const f = fixture(geometry);
    const text = createTestNode('text', {
      transform: { x: 10, y: 20, width: 40, height: 30 },
    });
    if (!text.components.text)
      throw new Error('Text factory must provide defaults');
    text.components.text = {
      ...text.components.text,
      autoResize: 'auto-height',
      doc: buildTextDocFragment([{ runs: [{ text: 'Ready', marks: [] }] }]),
    };
    f.graph.removeNode('node');
    f.graph.addNode({ ...text, id: 'node' });
    const peer: RemoteCollaborator = {
      ...f.peer(0),
      gesture: undefined,
      previewRevision: 'text/1',
      scenePreview: {
        previewId: 'text',
        overrides: new Map([['node', { transform: { width: 400 } }]]),
        ghosts: [],
        hiddenNodeIds: [],
        reparents: [],
        reorders: [],
      },
    };
    try {
      f.update([peer]);
      expect(
        f.scene.getEffectiveNode('node')?.components.transform.height,
      ).toBe(30);
      provider = metrics;
      f.notifyState();
      expect(
        f.scene.getEffectiveNode('node')?.components.transform.height,
      ).toBe(60);
      height = 80;
      f.notifyState();
      expect(
        f.scene.getEffectiveNode('node')?.components.transform.height,
      ).toBe(60);
      clearTextIntrinsicMetricsCache(metrics);
      f.projection.refreshGeometry(['node']);
      expect(
        f.scene.getEffectiveNode('node')?.components.transform.height,
      ).toBe(80);
      expect(f.graph.getNode('node')?.components.transform.height).toBe(30);
      const calls = project.mock.calls.length;
      f.update([]);
      f.projection.refreshGeometry(['unrelated']);
      expect(project).toHaveBeenCalledTimes(calls);
      expect(f.scene.isEmpty()).toBe(true);
    } finally {
      f.projection.dispose();
      project.mockRestore();
    }
  });

  it('rejects a cyclic remote source atomically, suppresses replay, and recovers on corrected source', () => {
    const geometry = new SceneGeometryProjection({ textLayoutMetrics: null });
    const project = vi.spyOn(geometry, 'project');
    const f = fixture(geometry);
    f.graph.addNode({
      ...createTestNode('frame', {
        componentSet: { defaultVariantId: 'main', variantAxes: [] },
      }),
      id: 'set',
    });
    f.graph.addNode(
      {
        ...createTestNode('frame', { componentVariant: { coordinates: {} } }),
        id: 'main',
      },
      'set',
    );
    const cycle = {
      ...createInstanceNode({
        componentSetId: 'set',
        variantId: 'main',
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      }),
      id: 'cycle',
    };
    cycle.components.componentLayer = { id: componentLayerId('cycle-layer') };
    f.graph.addNode(cycle, 'main');
    f.graph.addNode({
      ...createTestNode('frame', {
        children: { flexLayout: DEFAULT_FLEX_LAYOUT },
      }),
      id: 'layout',
    });
    f.graph.addNode(
      {
        ...createInstanceNode({
          componentSetId: 'set',
          variantId: 'main',
          transform: { x: 0, y: 0, width: 100, height: 20, rotation: 0 },
        }),
        id: 'instance',
      },
      'layout',
    );
    const peer: RemoteCollaborator = {
      ...f.peer(0),
      gesture: undefined,
      previewRevision: 'cycle/1',
      scenePreview: {
        previewId: 'cycle',
        overrides: new Map([['instance', { transform: { rotation: 90 } }]]),
        ghosts: [],
        hiddenNodeIds: [],
        reparents: [],
        reorders: [],
      },
    };
    const rotations: number[] = [];
    const stop = f.scene.subscribe(() =>
      rotations.push(
        f.scene.getEffectiveNode('instance')!.components.transform.rotation,
      ),
    );
    try {
      expect(() => f.update([peer])).not.toThrow();
      expect(rotations).not.toContain(90);
      expect(f.scene.isEmpty()).toBe(true);
      const calls = project.mock.calls.length;
      f.notifyState();
      f.update([{ ...peer, cursor: { x: 1, y: 2 } }]);
      expect(project).toHaveBeenCalledTimes(calls);
      f.graph.removeNode('cycle');
      f.update([{ ...peer, previewRevision: 'cycle/2' }]);
      expect(
        f.scene.getEffectiveNode('instance')?.components.transform.rotation,
      ).toBe(90);
      f.update([]);
      expect(f.scene.isEmpty()).toBe(true);
    } finally {
      stop();
      f.projection.dispose();
      project.mockRestore();
    }
  });

  it('retains the evaluated remote layer on unchanged state and cursor-only wakes', () => {
    const geometry = new SceneGeometryProjection({ textLayoutMetrics: null });
    const project = vi.spyOn(geometry, 'project');
    const f = fixture(geometry);
    const parent = createTestNode('frame', {
      children: { flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    f.graph.addNode(parent);
    f.graph.moveNode('node', parent.id);
    const remote = { ...f.peer(120), previewRevision: 'source/1' };
    try {
      f.update([remote]);
      const runs = project.mock.calls.length;
      expect(runs).toBeGreaterThan(0);
      f.notifyState();
      f.update([
        {
          ...remote,
          cursor: { x: 200, y: 300 },
          gesture: {
            ...remote.gesture!,
            overrides: new Map(remote.gesture!.overrides),
          },
        },
      ]);
      expect(project).toHaveBeenCalledTimes(runs);
      f.update([]);
      expect(f.scene.isEmpty()).toBe(true);
      f.notifyState();
      expect(project).toHaveBeenCalledTimes(runs);
    } finally {
      f.projection.dispose();
      project.mockRestore();
    }
  });

  it('derives the merged accepted pose when a later peer only changes appearance', () => {
    const f = fixture();
    const parent = {
      ...createTestNode('frame', {
        transform: { x: 0, y: 0, width: 210, height: 20, rotation: 0 },
        children: {
          clipContent: false,
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            direction: 'horizontal',
            sizing: { horizontal: 'hug', vertical: 'hug' },
            distribution: { mode: 'packed', gap: 10 },
            padding: { top: 0, right: 0, bottom: 0, left: 0 },
          },
        },
      }),
      id: 'layout',
    };
    f.graph.addNode(parent);
    f.graph.updateComponent('node', 'transform', {
      x: 0,
      y: 0,
      width: 100,
      height: 20,
    });
    f.graph.moveNode('node', parent.id);
    f.graph.addNode(
      {
        ...createTestNode('rect', {
          transform: { x: 110, y: 0, width: 100, height: 20, rotation: 0 },
        }),
        id: 'sibling',
      },
      parent.id,
    );
    const a: RemoteCollaborator = {
      ...f.peer(0, 'a'),
      gesture: {
        gestureId: 'a',
        kind: 'local-transform',
        nodeIds: ['node'],
        overrides: new Map([
          [
            'node',
            {
              transform: {
                ...f.graph.getNode('node')!.components.transform,
                rotation: 90,
              },
            },
          ],
        ]),
      },
    };
    const b: RemoteCollaborator = {
      ...f.peer(0, 'b'),
      gesture: undefined,
      scenePreview: {
        previewId: 'b',
        overrides: new Map([['node', { appearance: { opacity: 0.4 } }]]),
        ghosts: [],
        hiddenNodeIds: [],
        reparents: [],
        reorders: [],
      },
    };
    const version = f.graph.getVersion();
    try {
      f.update([a, b]);
      expect(
        f.scene.getEffectiveNode('layout')?.components.transform,
      ).toMatchObject({ width: 130, height: 100 });
      expect(
        f.scene.getEffectiveNode('node')?.components.transform,
      ).toMatchObject({ x: -40, y: 40, rotation: 90 });
      expect(
        f.scene.getEffectiveNode('node')?.components.appearance.opacity,
      ).toBe(0.4);
      f.update([b]);
      expect(
        f.scene.getEffectiveNode('layout')?.components.transform,
      ).toMatchObject({ width: 210, height: 20 });
      expect(
        f.scene.getEffectiveNode('node')?.components.transform.rotation,
      ).toBe(0);
      expect(
        f.scene.getEffectiveNode('node')?.components.appearance.opacity,
      ).toBe(0.4);
      f.update([]);
      expect(f.scene.isEmpty()).toBe(true);
      expect(f.graph.getVersion()).toBe(version);
    } finally {
      f.projection.dispose();
    }
  });

  it('projects authored transforms into the body and pointing view without document writes; removes expired peers', () => {
    const f = fixture();
    const version = f.graph.getVersion();
    f.update([f.peer(120)]);
    expect(f.scene.getEffectiveNode('node')!.components.transform.x).toBe(120);
    expect(f.graph.getNode('node')!.components.transform.x).toBe(10);
    expect(f.graph.getVersion()).toBe(version);
    const visible = effectiveSceneGraph(f.graph, f.scene);
    const pointing = drawnScene(
      f.graph,
      new WorldTransformCache(),
      null,
      f.scene,
    );
    expect(getNodeWorldCorners(pointing.graph, 'node')).toEqual(
      getNodeWorldCorners(visible, 'node'),
    );
    f.update([]);
    expect(f.scene.getEffectiveNode('node')!.components.transform.x).toBe(10);
    expect(f.invalidate).toHaveBeenLastCalledWith(['node']);
    f.projection.dispose();
    f.update([f.peer(300)]);
    expect(f.scene.isEmpty()).toBe(true);
  });

  it('matches committed corners for each remote transform kind under a rotated parent', () => {
    const f = fixture();
    const parent = createTestNode('frame', {
      transform: { x: 100, y: 200, width: 250, height: 180, rotation: 35 },
    });
    f.graph.addNode(parent);
    f.graph.moveNode('node', parent.id);
    const original = f.graph.getNode('node')!.components.transform;
    const offset = getParentWorldOffset(f.graph, parent.id);
    const world = getWorldTransform(f.graph, 'node');
    const cases = [
      ['resize', { x: 40, y: 50, width: 80, height: 55, rotation: 20 }],
      ['rotate', { x: 52, y: 43, width: 74, height: 60, rotation: -32 }],
      ['scale', { x: -18, y: 39, width: 91, height: 72, rotation: 61 }],
      ['creation', { x: 73, y: -7, width: 48, height: 39, rotation: 17 }],
      [
        'local-transform',
        { x: 11, y: 62, width: 63, height: 46, rotation: -48 },
      ],
    ] as const;

    try {
      for (const [kind, pose] of cases) {
        const target = { ...original, ...pose };
        const transform =
          kind === 'creation' || kind === 'local-transform'
            ? target
            : {
                ...target,
                x: target.x + offset.x,
                y: target.y + offset.y,
                rotation: world.rotation - original.rotation + target.rotation,
              };
        expect(f.scene.isEmpty(), kind).toBe(true);
        expect(f.graph.getNode('node')!.components.transform, kind).toEqual(
          original,
        );
        f.update([
          {
            ...f.peer(10),
            gesture: {
              gestureId: kind,
              kind,
              nodeIds: ['node'],
              overrides: new Map([['node', { transform }]]),
            },
          },
        ]);
        const preview = getNodeWorldCorners(
          effectiveSceneGraph(f.graph, f.scene),
          'node',
        )!;
        expect(f.graph.getNode('node')!.components.transform, kind).toEqual(
          original,
        );
        f.update([]);
        f.graph.updateComponent('node', 'transform', target);
        const committed = getNodeWorldCorners(f.graph, 'node')!;
        preview.forEach((point, index) => {
          expect(point.x, kind).toBeCloseTo(committed[index]!.x, 8);
          expect(point.y, kind).toBeCloseTo(committed[index]!.y, 8);
        });
        f.graph.updateComponent('node', 'transform', original);
      }
    } finally {
      f.projection.dispose();
    }
  });

  it('keeps reparent-only remote bodies and pointing candidates on the same hierarchy', () => {
    const f = fixture();
    const parent = createTestNode('frame', {
      transform: { x: 500, y: 600, width: 200, height: 200 },
    });
    f.graph.addNode(parent);
    f.update([
      {
        ...f.peer(10),
        gesture: undefined,
        scenePreview: {
          previewId: 'reparent',
          overrides: new Map(),
          ghosts: [],
          hiddenNodeIds: [],
          reparents: [{ nodeId: 'node', parentId: parent.id }],
          reorders: [],
        },
      },
    ]);
    const visible = effectiveSceneGraph(f.graph, f.scene);
    const pointing = drawnScene(
      f.graph,
      new WorldTransformCache(),
      null,
      f.scene,
    );
    expect(getNodeWorldCorners(pointing.graph, 'node')).toEqual(
      getNodeWorldCorners(visible, 'node'),
    );
    expect(pointing.graph.getNode('node')!.parentId).toBe(parent.id);
    expect(
      pointing.unindexed!({ x: 511, y: 621, width: 1, height: 1 }),
    ).toContain('node');
    f.projection.dispose();
  });

  it('uses provider ordering for competing peers and keeps local gestures and owned previews responsive', () => {
    const f = fixture();
    f.update([f.peer(120, 'a'), f.peer(240, 'b')]);
    expect(f.scene.getEffectiveNode('node')!.components.transform.x).toBe(240);
    f.presence.setLocalPresence(f.peer(400).gesture!);
    expect(f.scene.getEffectiveNode('node')!.components.transform.x).toBe(10);
    f.presence.setLocalPresence(null);
    const local = f.scene.forOwner('authored');
    local.overrideNode('node', { transform: { x: 500 } });
    expect(f.scene.getEffectiveNode('node')!.components.transform.x).toBe(500);
    local.clear();
    expect(f.scene.getEffectiveNode('node')!.components.transform.x).toBe(240);
    f.projection.dispose();
  });

  it('moves an authored duplicate ghost through consecutive world frames while the original stays canonical', () => {
    const f = fixture();
    const ghost = { ...f.graph.getNode('node')!, id: 'ghost' };
    const version = f.graph.getVersion();
    const update = (x: number) =>
      f.update([
        {
          ...f.peer(x),
          gesture: {
            gestureId: 'copy',
            kind: 'drag',
            nodeIds: ['ghost'],
            overrides: new Map([
              ['ghost', { transform: { ...ghost.components.transform, x } }],
            ]),
          },
          scenePreview: {
            previewId: 'copy',
            overrides: new Map(),
            ghosts: [{ node: ghost, parentId: null }],
            hiddenNodeIds: [],
            reparents: [],
            reorders: [],
          },
        },
      ]);
    for (const x of [150, 220]) {
      update(x);
      expect(f.scene.getEffectiveNode('ghost')!.components.transform.x).toBe(x);
      expect(
        f.scene.getEffectiveNode('ghost')!.components.appearance.locked,
      ).toBe(true);
      expect(f.scene.getEffectiveNode('node')!.components.transform.x).toBe(10);
      expect(f.graph.getNode('ghost')).toBeUndefined();
      expect(f.graph.getVersion()).toBe(version);
    }
    f.update([]);
    expect(f.scene.getEffectiveNode('ghost')).toBeUndefined();
    f.projection.dispose();
  });

  it('projects authored ghost hierarchy decoratively and releases it when awareness disappears', () => {
    const f = fixture();
    const ghost = { ...createTestNode('rect'), id: 'ghost' };
    f.update([
      {
        ...f.peer(100),
        gesture: undefined,
        scenePreview: {
          previewId: 'copy',
          overrides: new Map(),
          ghosts: [{ node: ghost, parentId: null }],
          hiddenNodeIds: [],
          reparents: [],
          reorders: [],
        },
      },
    ]);
    expect(
      f.scene.getEffectiveNode('ghost')!.components.appearance.locked,
    ).toBe(true);
    expect(f.graph.getNode('ghost')).toBeUndefined();
    expect(
      drawnScene(
        f.graph,
        new WorldTransformCache(),
        null,
        f.scene,
      ).graph.getNode('ghost'),
    ).toBeUndefined();
    f.update([]);
    expect(f.scene.getEffectiveNode('ghost')).toBeUndefined();
    f.projection.dispose();
  });
});

describe('authored LocalScene publisher', () => {
  it('only broadcasts the explicitly wrapped owner, retains immutable frames, and clears ownership safely', () => {
    const f = fixture();
    const publish = vi.fn();
    f.presence.publishLocalScenePreview = publish;
    f.scene
      .forOwner('plugin')
      .overrideNode('node', { transform: { x: 77, width: 999 } });
    expect(publish).not.toHaveBeenCalled();
    const adapter = createAuthoredLocalScenePublisher(f.presence, 'preview');
    const authored = adapter.wrap(f.scene.forOwner('authored'));
    authored.overrideNode('node', { transform: { x: 88 } });
    const first = publish.mock.calls[0]![0];
    authored.overrideNode('node', { transform: { x: 99 } });
    expect(first.overrides.get('node').transform.x).toBe(88);
    expect(first.overrides.get('node').transform.width).toBeUndefined();
    expect(publish.mock.calls[1]![0].overrides.get('node').transform.x).toBe(
      99,
    );
    authored.clear();
    expect(publish).toHaveBeenLastCalledWith(null);
    f.projection.dispose();
  });
});

it('remote authored geometry wins over a background geometry owner in either write order', () => {
  for (const backgroundFirst of [true, false]) {
    const f = fixture();
    const background = f.scene.forOwner('geometry', {
      role: 'derived-background',
    });
    if (backgroundFirst)
      background.replaceOverride('node', { transform: { x: 7, width: 333 } });
    f.update([f.peer(120)]);
    if (!backgroundFirst)
      background.replaceOverride('node', { transform: { x: 7, width: 333 } });
    f.update([f.peer(120)]);
    expect(f.scene.getEffectiveNode('node')!.components.transform.x).toBe(120);
    f.update([]);
    expect(f.scene.getEffectiveNode('node')!.components.transform.x).toBe(7);
    f.projection.dispose();
  }
});
