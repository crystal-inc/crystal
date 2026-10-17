import { describe, expect, it, vi } from 'vitest';
import { createNode, type NodeComponents } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene, SceneGraph } from '@repo/engine/scene';
import { SpatialIndex, WorldTransformCache } from '@repo/engine/geometry';
import type { DirtyFlags } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { KeyboardEmitter } from '../../src/core/KeyboardEmitter';
import { FULL_DETAIL } from '../../src/core/lod';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';
import {
  geometryInvalidationsForDirty,
  prepareWholeScopeGeometryInvalidations,
  SceneGeometryProjection,
  SceneGeometrySystem,
} from '../../src/systems/SceneGeometryProjection';
import { graphGeometryRead } from '../../src/systems/sceneGeometry/readPlan';
import { buildGeometryNodeOrder } from '../../src/systems/sceneGeometry/dependencyGraph';
import { DEFAULT_GEOMETRY_STAGES } from '../../src/systems/sceneGeometry/defaultStages';
import {
  drain,
  fixturePresence,
  fixtureState,
} from './invariants/_fixedFreeGeometryFixture';

function hasWholeMapReader(
  value: unknown,
): value is { getAllNodes: () => unknown } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'getAllNodes' in value &&
    typeof value.getAllNodes === 'function'
  );
}

function fixture() {
  const graph = createStandaloneSceneGraph();
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
    children: {
      clipContent: false,
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        distribution: { mode: 'packed', gap: 7.25 },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
      },
    },
  });
  frame.id = 'frame';
  graph.addNode(frame);
  for (const id of ['first', 'second', 'third']) {
    const node = createNode('rect', {
      transform: { x: 99, y: 11, width: 12, height: 18, rotation: 0 },
    });
    node.id = id;
    graph.addNode(node, frame.id);
  }
  return graph;
}

function dirty(graph: ReturnType<typeof fixture>): DirtyFlags {
  return {
    isEmpty: false,
    nodes: new Set(graph.getAllNodes().keys()),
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

function context(graph: ReturnType<typeof fixture>): SharedEngineContext {
  return {
    canvas: document.createElement('canvas'),
    state: fixtureState(
      graph,
      () => null,
      () => true,
    ),
    presence: fixturePresence(
      () => null,
      () => new Map(),
    ),
    keyboard: new KeyboardEmitter(),
    dirtyTracker: {
      flush: () => dirty(graph),
      markAll: () => {},
      markNode: () => {},
      markGeometryPending: () => {},
    },
    getPlugin: () => undefined,
    requestRender: () => {},
    textEditing: null,
    worldTransformCache: new WorldTransformCache(),
    spatialIndex: new SpatialIndex(),
    insertionIndex: new SpatialIndex(),
    insertionIndexGraph: null,
    insertionIndexVersion: 0,
    localScene: new LocalScene(graph),
    interactionTasks: new InteractionTaskScope(),
    lodFlags: { ...FULL_DETAIL },
  };
}

describe('whole-scope semantic geometry frontier', () => {
  it.each([
    'between-frames',
    'state-callback',
    'restore-after-capture',
  ] as const)(
    'restores the full public dependency view after scoped insertion (%s)',
    (replacement) => {
      const graph = fixture();
      const projection = new SceneGeometryProjection();
      const project = projection.project;
      const system = new SceneGeometrySystem(projection);
      const engineContext = context(graph);
      const getEditingState = engineContext.state.getEditingState;
      let armed = false;
      let editingAfterSwap = false;
      let calls = 0;
      const foreign: typeof project = (...args) => {
        calls++;
        expect(args[2]?.depthByNodeId.size).toBe(graph.getAllNodes().size);
        return Reflect.apply(project, projection, args);
      };
      engineContext.state.getEditingState = () => {
        if (armed) {
          armed = false;
          projection.project = foreign;
          editingAfterSwap = replacement === 'restore-after-capture';
        }
        return editingAfterSwap
          ? { ...getEditingState(), nodeId: 'first' }
          : getEditingState();
      };
      const getCreationProperties = engineContext.state.getCreationProperties;
      engineContext.state.getCreationProperties = (...args) => {
        if (replacement === 'restore-after-capture')
          Reflect.deleteProperty(projection, 'project');
        return Reflect.apply(getCreationProperties, engineContext.state, args);
      };
      try {
        system.init(engineContext);
        system.update();
        drain(graph);
        const node = createNode('rect');
        node.id = 'new-root';
        graph.addNode(node);
        system.update(drain(graph));
        drain(graph);
        if (replacement === 'between-frames') projection.project = foreign;
        else armed = true;
        graph.updateComponent(node.id, 'transform', { width: 41 });
        system.update(drain(graph));
        expect(calls).toBe(1);
        expect(system.getDiagnostics()).toEqual([]);
      } finally {
        system.destroy();
        graph.destroy();
      }
    },
  );

  it('preserves a public dependency replacement when a state callback substitutes the projection', () => {
    const graph = fixture();
    const projection = new SceneGeometryProjection();
    const project = projection.project;
    const system = new SceneGeometrySystem(projection);
    const engineContext = context(graph);
    const getEditingState = engineContext.state.getEditingState;
    const outgoing = new Map();
    let substitute = false;
    let calls = 0;
    const foreign: typeof project = (...args) => {
      const dependencies = args[2];
      expect(dependencies).toBeDefined();
      if (!dependencies || !('outgoing' in dependencies))
        throw new Error('Expected captured dependencies');
      if (calls++ === 0) {
        expect('edges' in dependencies).toBe(true);
        expect(Object.getPrototypeOf(dependencies)).toBe(Object.prototype);
        Reflect.set(dependencies, 'outgoing', outgoing);
      } else {
        expect(dependencies.outgoing).toBe(outgoing);
      }
      return Reflect.apply(project, projection, args);
    };
    Object.defineProperty(foreign, 'call', {
      get() {
        throw new Error('Projection invocation must not read a call property');
      },
    });
    engineContext.state.getEditingState = () => {
      if (substitute) {
        substitute = false;
        projection.project = foreign;
      }
      return getEditingState();
    };
    try {
      system.init(engineContext);
      system.update();
      drain(graph);
      const child = createNode('rect');
      child.id = 'later-child';
      graph.addNode(child, 'frame');
      substitute = true;
      system.update(drain(graph));
      drain(graph);
      graph.updateComponent('first', 'transform', { width: 41 });
      system.update(drain(graph));
      expect(calls).toBe(2);
    } finally {
      system.destroy();
      graph.destroy();
    }
  });

  it('preserves component patches when a revision callback replaces a default stage', () => {
    const graph = createStandaloneSceneGraph();
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(group);
    graph.addNode(
      createNode('rect', {
        transform: { x: 20, y: 30, width: 12, height: 12, rotation: 0 },
      }),
      group.id,
    );
    const stage = DEFAULT_GEOMETRY_STAGES.find(
      ({ name }) => name === 'auto-layout',
    );
    if (stage === undefined)
      throw new Error('Expected default Auto Layout stage');
    const original = stage.project;
    let replaced = false;
    const read = graphGeometryRead(graph);
    read.getRevision = () => {
      if (!replaced) {
        replaced = true;
        stage.project = () =>
          new Map([
            [
              group.id,
              { appearance: { ...group.components.appearance, opacity: 0.5 } },
            ],
          ]);
      }
      return graph.getVersion();
    };
    try {
      const result = new SceneGeometryProjection().project(read);
      expect(replaced).toBe(true);
      expect(result.diagnostics).toEqual([]);
      // Auto-fit must keep the earlier foreign component patch when it adds geometry.
      expect(result.patches.get(group.id)).toMatchObject({
        appearance: { opacity: 0.5 },
        transform: { width: 12, height: 12 },
      });
      expect(graph.getNode(group.id)?.components.appearance.opacity).toBe(1);
      expect(graph.getNode(group.id)?.components.transform.width).toBe(100);
    } finally {
      stage.project = original;
      graph.destroy();
    }
  });

  it.each([
    'transform',
    'text',
    'children',
    'layoutChild',
    'constraints',
    'appearance',
    'strokes',
    'points',
    'path',
    'radialShape',
    'image',
  ] satisfies (keyof NodeComponents)[])(
    'preserves exact %s facts while admitting a complete semantic frontier',
    (component) => {
      const graph = fixture();
      try {
        const changes = dirty(graph);
        for (const id of changes.nodes)
          changes.nodeTouches.set(id, new Set([component]));
        const prepared = prepareWholeScopeGeometryInvalidations(graph, changes);
        expect(prepared).toBeDefined();
        expect(prepared?.resolve()).toEqual(
          geometryInvalidationsForDirty(graph, changes),
        );
        const read = graphGeometryRead(graph);
        const order = buildGeometryNodeOrder(read);
        const projection = new SceneGeometryProjection({
          stages: [{ name: 'custom', project: () => new Map() }],
        });
        expect(projection.project(read, {}, order, prepared)).toEqual(
          projection.project(
            read,
            { invalidations: geometryInvalidationsForDirty(graph, changes) },
            order,
          ),
        );
      } finally {
        graph.destroy();
      }
    },
  );

  it.each(['paint-only', 'partial', 'removed', 'all', 'root-translation'])(
    'declines %s dirtiness that does not seed every live node',
    (cause) => {
      const graph = fixture();
      try {
        const changes = dirty(graph);
        if (cause === 'paint-only')
          changes.nodeTouches.set('first', new Set(['fills']));
        if (cause === 'partial') changes.nodes.delete('third');
        if (cause === 'removed') {
          changes.nodes.delete('third');
          changes.nodes.add('removed');
        }
        if (cause === 'all') changes.nodes.add('__all__');
        if (cause === 'root-translation') {
          changes.nodeTouches.set('frame', new Set(['transform']));
          Object.assign(changes, {
            transformPositionOnly: new Map([['frame', true]]),
          });
        }
        expect(
          prepareWholeScopeGeometryInvalidations(graph, changes, true),
        ).toBeUndefined();
      } finally {
        graph.destroy();
      }
    },
  );

  it('does not infer semantic coverage from a foreign graph reader', () => {
    const graph = fixture();
    try {
      const foreign: typeof graph = Object.create(graph);
      expect(
        prepareWholeScopeGeometryInvalidations(foreign, dirty(graph)),
      ).toBeUndefined();
    } finally {
      graph.destroy();
    }
  });

  it('runs all canonical stages and matches explicit quantity projection', () => {
    const graph = fixture();
    try {
      const changes = dirty(graph);
      const read = graphGeometryRead(graph);
      const order = buildGeometryNodeOrder(read);
      const prepared = prepareWholeScopeGeometryInvalidations(graph, changes);
      expect(prepared).toBeDefined();
      const expandFacts = vi.spyOn(prepared!, 'resolve');
      const optimized = new SceneGeometryProjection().project(
        read,
        { measureStages: true },
        order,
        prepared,
      );
      expect(expandFacts).not.toHaveBeenCalled();
      const explicit = new SceneGeometryProjection().project(
        read,
        { invalidations: geometryInvalidationsForDirty(graph, changes) },
        order,
      );
      expect(optimized.patches).toEqual(explicit.patches);
      expect(optimized.diagnostics).toEqual(explicit.diagnostics);
      expect(optimized.passes).toBe(explicit.passes);
      expect(optimized.stageDurations.map(({ name }) => name)).toEqual([
        'text-intrinsic',
        'auto-layout',
        'group-resize',
        'constraints',
        'auto-fit',
      ]);
      expect(optimized.patches.get('second')?.transform?.x).toBe(19.25);
    } finally {
      graph.destroy();
    }
  });

  it.each(['custom', 'budget'])(
    'expands the precise facts for the %s projection fallback',
    (kind) => {
      const graph = fixture();
      try {
        const changes = dirty(graph);
        const read = graphGeometryRead(graph);
        const order = buildGeometryNodeOrder(read);
        const facts = geometryInvalidationsForDirty(graph, changes)!;
        const prepared = prepareWholeScopeGeometryInvalidations(graph, changes);
        expect(prepared).toBeDefined();
        const expandFacts = vi.spyOn(prepared!, 'resolve');
        const projection = new SceneGeometryProjection(
          kind === 'custom'
            ? { stages: [{ name: 'custom', project: () => new Map() }] }
            : {},
        );
        const options = kind === 'budget' ? { maxTasks: 10 } : {};
        const optimized = projection.project(read, options, order, prepared);
        expect(expandFacts).toHaveBeenCalledTimes(1);
        const explicit = projection.project(
          read,
          { ...options, invalidations: facts },
          order,
        );
        expect(optimized).toEqual(explicit);
      } finally {
        graph.destroy();
      }
    },
  );

  it.each(['additional-read-node', 'partial-order', 'changed-revision'])(
    'expands exact facts when %s invalidates the compact scope proof',
    (cause) => {
      const graph = fixture();
      try {
        const changes = dirty(graph);
        const prepared = prepareWholeScopeGeometryInvalidations(graph, changes);
        expect(prepared).toBeDefined();
        const baseRead = graphGeometryRead(graph);
        const ghost = createNode('rect');
        ghost.id = 'unseeded-root';
        if (cause === 'changed-revision') graph.addNode(ghost);
        const read =
          cause === 'additional-read-node'
            ? {
                ...baseRead,
                getRootIds: () => [...baseRead.getRootIds(), ghost.id],
                getNode: (id: string) =>
                  id === ghost.id ? ghost : baseRead.getNode(id),
              }
            : baseRead;
        const completeOrder = buildGeometryNodeOrder(read);
        const order =
          cause === 'partial-order'
            ? {
                depthByNodeId: new Map([['first', 0]]),
                documentOrderByNodeId: new Map([['first', 0]]),
              }
            : completeOrder;
        const expandFacts = vi.spyOn(prepared!, 'resolve');
        const projection = new SceneGeometryProjection();
        const optimized = projection.project(read, {}, order, prepared);
        expect(expandFacts).toHaveBeenCalledTimes(1);
        expect(optimized).toEqual(
          projection.project(
            read,
            { invalidations: geometryInvalidationsForDirty(graph, changes) },
            order,
          ),
        );
      } finally {
        graph.destroy();
      }
    },
  );

  it('keeps exact quantities and reasons after the input graph and dirty rows mutate', () => {
    const graph = fixture();
    try {
      const changes = dirty(graph);
      for (const id of changes.nodes)
        changes.nodeTouches.set(
          id,
          new Set([
            'transform',
            'points',
            'strokes',
            'appearance',
            'constraints',
          ]),
        );
      const facts = geometryInvalidationsForDirty(graph, changes);
      expect(
        facts
          ?.filter(({ nodeId }) => nodeId === 'first')
          .map(({ quantity, reason }) => [quantity, reason]),
      ).toEqual([
        ['final-transform', 'child-size'],
        ['final-transform', 'participation'],
        ['intrinsic-block', 'child-size'],
        ['intrinsic-block', 'stroke'],
        ['intrinsic-inline', 'child-size'],
        ['intrinsic-inline', 'stroke'],
        ['reservation-block', 'child-size'],
        ['reservation-block', 'participation'],
        ['reservation-block', 'stroke'],
        ['reservation-inline', 'child-size'],
        ['reservation-inline', 'participation'],
        ['reservation-inline', 'stroke'],
      ]);
      const prepared = prepareWholeScopeGeometryInvalidations(graph, changes);
      expect(prepared).toBeDefined();
      for (const touched of changes.nodeTouches.values()) {
        touched.clear();
        touched.add('fills');
      }
      changes.nodes.clear();
      graph.removeNode('second');
      const extra = createNode('rect');
      extra.id = 'new-root';
      graph.addNode(extra);
      expect(prepared?.resolve()).toEqual(facts);
      const read = graphGeometryRead(graph);
      const order = buildGeometryNodeOrder(read);
      const projection = new SceneGeometryProjection();
      expect(projection.project(read, {}, order, prepared)).toEqual(
        projection.project(read, { invalidations: facts }, order),
      );
    } finally {
      graph.destroy();
    }
  });

  it('declines a substituted seed and a Proxy without inspecting their traps', () => {
    const graph = fixture();
    try {
      const prepared = prepareWholeScopeGeometryInvalidations(
        graph,
        dirty(graph),
      );
      if (!prepared) throw new Error('Expected a full semantic frontier');
      const opaque = new Proxy(prepared, {
        get() {
          throw new Error('A Proxy must decline before property reads');
        },
        has() {
          throw new Error('A Proxy must decline before property probes');
        },
        getPrototypeOf() {
          throw new Error('A Proxy must decline before prototype probes');
        },
      });
      const forged: typeof prepared = Object.create(prepared);
      const read = graphGeometryRead(graph);
      const order = buildGeometryNodeOrder(read);
      const projection = new SceneGeometryProjection();
      const expected = projection.project(read, {}, order);
      expect(projection.project(read, {}, order, opaque)).toEqual(expected);
      expect(projection.project(read, {}, order, forged)).toEqual(expected);
    } finally {
      graph.destroy();
    }
  });

  it('persists the same geometry across full and later sparse frame edits', () => {
    class ConservativeProjection extends SceneGeometryProjection {}
    const candidate = fixture();
    const control = fixture();
    const candidateSystem = new SceneGeometrySystem();
    const controlSystem = new SceneGeometrySystem(new ConservativeProjection());
    try {
      candidateSystem.init(context(candidate));
      controlSystem.init(context(control));
      candidateSystem.update();
      controlSystem.update();
      drain(candidate);
      drain(control);
      for (const graph of [candidate, control])
        graph.batchUpdate(() => {
          graph.updateComponent('frame', 'transform', { width: 240 });
          for (const id of ['first', 'second', 'third'])
            graph.updateComponent(id, 'transform', { width: 23 });
        });
      candidateSystem.update(drain(candidate));
      controlSystem.update(drain(control));
      expect([...candidate.getAllNodes()]).toEqual([...control.getAllNodes()]);
      expect(candidateSystem.getDiagnostics()).toEqual(
        controlSystem.getDiagnostics(),
      );
      expect(candidateSystem.takeFrameStats().passes).toBeGreaterThan(0);
      for (const graph of [candidate, control]) {
        drain(graph);
        graph.updateComponent('first', 'transform', { width: 31 });
      }
      candidateSystem.update(drain(candidate));
      controlSystem.update(drain(control));
      expect([...candidate.getAllNodes()]).toEqual([...control.getAllNodes()]);
    } finally {
      candidateSystem.destroy();
      controlSystem.destroy();
      candidate.destroy();
      control.destroy();
    }
  });

  it('does no whole-map materialization on a later root translation with native admission intact', () => {
    const graph = fixture();
    const system = new SceneGeometrySystem();
    try {
      system.init(context(graph));
      system.update();
      drain(graph);
      graph.updateComponent('frame', 'transform', { x: 63 });
      const changes = drain(graph);
      // This observes the allocation owner without replacing a SceneGraph
      // read method and thereby revoking its native construction witness.
      const owner: unknown = Reflect.get(graph, 'nodeIndex');
      if (!hasWholeMapReader(owner))
        throw new Error('Native index allocation owner is missing');
      const wholeMaps = vi.spyOn(owner, 'getAllNodes');
      try {
        expect(SceneGraph.readNativeRevision(graph)?.complete).toBe(true);
        system.update(changes);
        expect(wholeMaps).not.toHaveBeenCalled();
        expect(SceneGraph.readNativeRevision(graph)?.complete).toBe(true);
      } finally {
        wholeMaps.mockRestore();
      }
    } finally {
      system.destroy();
      graph.destroy();
    }
  });
});

it('preserves caller component patches when default stages add auto-fit geometry', () => {
  const graph = createStandaloneSceneGraph();
  try {
    const group = createNode('group', {
      transform: { width: 100, height: 100 },
    });
    graph.addNode(group);
    graph.addNode(
      createNode('rect', {
        transform: { x: 20, y: 30, width: 12, height: 12 },
      }),
      group.id,
    );
    const result = new SceneGeometryProjection().project(
      graphGeometryRead(graph),
      {
        initialPatches: new Map([
          [
            group.id,
            {
              appearance: { ...group.components.appearance, opacity: 0.5 },
            },
          ],
        ]),
      },
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.patches.get(group.id)).toMatchObject({
      appearance: { opacity: 0.5 },
      transform: { width: 12, height: 12 },
    });
    expect(graph.getNode(group.id)?.components.appearance.opacity).toBe(1);
    expect(graph.getNode(group.id)?.components.transform.width).toBe(100);
  } finally {
    graph.destroy();
  }
});

it('discovers layout introduced by a caller initial component patch', () => {
  const graph = createStandaloneSceneGraph();
  try {
    const parent = createNode('frame', {
      transform: { width: 200, height: 80 },
    });
    graph.addNode(parent);
    const child = createNode('rect', {
      transform: { x: 99, y: 11, width: 12, height: 12 },
    });
    graph.addNode(child, parent.id);
    const result = new SceneGeometryProjection().project(
      graphGeometryRead(graph),
      {
        initialPatches: new Map([
          [
            parent.id,
            {
              children: {
                ...parent.components.children,
                flexLayout: {
                  ...DEFAULT_FLEX_LAYOUT,
                  sizing: { horizontal: 'fixed', vertical: 'fixed' },
                  distribution: { mode: 'packed', gap: 0 },
                  padding: { top: 0, right: 0, bottom: 0, left: 0 },
                },
              },
            },
          ],
        ]),
      },
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.patches.get(child.id)?.transform).toMatchObject({
      x: 0,
      y: 0,
    });
    expect(result.patches.get(parent.id)?.children?.flexLayout).toBeDefined();
    expect(graph.getNode(child.id)?.components.transform).toMatchObject({
      x: 99,
      y: 11,
    });
    expect(
      graph.getNode(parent.id)?.components.children?.flexLayout,
    ).toBeUndefined();
  } finally {
    graph.destroy();
  }
});
