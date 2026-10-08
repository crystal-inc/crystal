import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import { SceneGraph } from '@repo/engine/scene';
import {
  SceneGeometryProjection,
  SceneGeometrySystem,
} from '../../src/systems/SceneGeometryProjection';
import { DEFAULT_GEOMETRY_STAGES } from '../../src/systems/sceneGeometry/defaultStages';
import { GeometryResourcePendingError } from '../../src/geometry-projection';
import { DirtyTracker } from '../../src/core/DirtyTracker';
import type { GesturePresence } from '../../src/core/PresenceProvider';
import type { GeometryStage } from '../../src/systems/sceneGeometry/types';
import {
  allDirty,
  drain,
  source,
  fixture,
  full,
  compare,
  fixtureState,
  fixturePresence,
} from './invariants/_fixedFreeGeometryFixture';

describe('fixed FREE parent barrier full-output oracle', () => {
  it.each([
    ['rect', false],
    ['ellipse', false],
    ['path', false],
    ['text', false],
    ['frame', false],
    ['frame', true],
  ] as const)(
    'preserves FULL projection and wire for %s ownLayout=%s',
    (kind, ownLayout) => {
      const seed = source(kind, 'free', 27, -12, ownLayout),
        a = fixture(seed),
        b = fixture(seed);
      try {
        for (const o of [a, b])
          o.graph.updateComponent('c', 'transform', { x: 211, y: -73 });
        a.system.update(drain(a.graph));
        const expected = full(b);
        expect(expected.patches.size).toBe(0);
        expect(a.system.getDiagnostics()).toEqual(expected.diagnostics);
        compare(a, b);
        const stats = a.system.takeFrameStats();
        if (ownLayout) expect(stats.passes).toBeGreaterThan(0);
        else expect(stats.passes).toBe(0);
        a.system.update();
        expect(a.system.takeFrameStats().passes).toBe(0);
      } finally {
        a.close();
        b.close();
      }
    },
  );
  it('preserves FULL projection and exact wire after actual local presence clear with dirty presence true', () => {
    const seed = source('rect', 'free', 27, -12),
      a = fixture(seed),
      b = fixture(seed);
    let local: GesturePresence | null = {
      gestureId: 'test-drag',
      kind: 'drag',
      nodeIds: ['c'],
      overrides: new Map(),
    };
    const remote = new Map<number, GesturePresence>();
    const tracker = new DirtyTracker(
      fixtureState(
        a.graph,
        () => null,
        () => true,
      ),
      fixturePresence(
        () => local,
        () => remote,
      ),
    );
    try {
      a.setPresence(true);
      tracker.poll();
      tracker.flush();
      for (const owner of [a, b])
        owner.graph.updateComponent('c', 'transform', { x: 211, y: -73 });
      local = null;
      a.setPresence(false);
      tracker.poll();
      const dirty = tracker.flush();
      expect(dirty.presence).toBe(true);
      expect(dirty.nodes).toEqual(new Set(['c']));
      expect(dirty.transformPositionOnly?.get('c')).toBe(true);
      expect(a.context.presence.getLocalPresence()).toBeNull();
      expect(a.context.presence.getRemotePresences().size).toBe(0);
      expect(a.local.isEmpty()).toBe(true);
      a.system.update(dirty);
      const expected = full(b);
      expect(expected.patches.size).toBe(0);
      expect(a.system.getDiagnostics()).toEqual(expected.diagnostics);
      compare(a, b);
      expect(a.system.takeFrameStats().passes).toBe(0);
    } finally {
      a.close();
      b.close();
    }
  });
  it.each(['group', 'flex', 'hugFlex', 'componentSet'] as const)(
    'keeps %s parent geometry on conservative fallback',
    (parentKind) => {
      const seed = source('rect', parentKind),
        a = fixture(seed),
        b = fixture(seed);
      try {
        for (const o of [a, b])
          o.graph.updateComponent('c', 'transform', { x: 217, y: 69 });
        a.system.update(drain(a.graph));
        const d = drain(b.graph);
        b.system.update({
          ...d,
          transformPositionOnly: new Map([...d.nodes].map((id) => [id, false])),
        });
        compare(a, b);
        expect(a.system.takeFrameStats().passes).toBeGreaterThan(0);
      } finally {
        a.close();
        b.close();
      }
    },
  );
  it.each([
    'parent-resize',
    'parent-resize-lost-ledger',
    'basis',
    'paint-lost-ledger',
    'participation',
    'constraints',
    'reparent',
  ] as const)('revokes epoch/admission after %s', (cause) => {
    const seed = source(),
      a = fixture(seed),
      b = fixture(seed);
    try {
      for (const o of [a, b]) {
        if (
          cause === 'parent-resize' ||
          cause === 'parent-resize-lost-ledger'
        ) {
          o.graph.updateComponent('p', 'transform', { width: 777 });
          if (cause === 'parent-resize-lost-ledger') drain(o.graph);
        }
        if (cause === 'basis')
          o.graph.updateComponent('c', 'transform', { rotation: 38 });
        if (cause === 'paint-lost-ledger') {
          o.graph.updateComponent('s', 'appearance', { opacity: 0.7 });
          drain(o.graph);
        }
        if (cause === 'participation')
          o.graph.updateComponent('c', 'layoutChild', {
            participation: 'absolute',
          });
        if (cause === 'constraints')
          o.graph.updateComponent('c', 'constraints', {
            horizontal: 'min',
            vertical: 'center',
          });
        if (cause === 'reparent') {
          const random = Math.random;
          Math.random = () => 0.5;
          try {
            o.graph.moveNode('c', 'outer');
          } finally {
            Math.random = random;
          }
        }
        o.graph.updateComponent('c', 'transform', { x: 121, y: 122 });
      }
      a.system.update(drain(a.graph));
      const d = drain(b.graph);
      b.system.update({
        ...d,
        transformPositionOnly: new Map([...d.nodes].map((id) => [id, false])),
      });
      compare(a, b);
      expect(a.system.takeFrameStats().passes).toBeGreaterThan(0);
    } finally {
      a.close();
      b.close();
    }
  });
  it('retains fallback after an earlier lost XY ledger on another Flex child', () => {
    const seed = source('frame', 'free', 0, 0, true),
      a = fixture(seed),
      b = fixture(seed);
    try {
      for (const o of [a, b]) {
        o.graph.updateComponent('desc', 'transform', { x: 999, y: 777 });
        drain(o.graph);
        o.graph.updateComponent('s', 'transform', { x: 191 });
      }
      a.system.update(drain(a.graph));
      const d = drain(b.graph);
      b.system.update({
        ...d,
        transformPositionOnly: new Map([...d.nodes].map((id) => [id, false])),
      });
      compare(a, b);
      expect(a.system.takeFrameStats().passes).toBeGreaterThan(0);
    } finally {
      a.close();
      b.close();
    }
  });
  it.each([
    'editing',
    'tokens',
    'viewport',
    'presence',
    'localScene',
    'remote',
    'unknown-touches',
    'unknown-reader',
  ] as const)('retains conservative projection for %s', (cause) => {
    const a = fixture(source());
    let undoReader: (() => void) | undefined;
    try {
      a.graph.updateComponent('c', 'transform', { x: 201 });
      const dirty = drain(a.graph);
      if (cause === 'editing') a.setEditing('c');
      if (cause === 'tokens') Object.assign(dirty, { tokens: true });
      if (cause === 'viewport') Object.assign(dirty, { viewport: true });
      if (cause === 'presence') {
        a.setPresence(true);
        Object.assign(dirty, { presence: true });
      }
      if (cause === 'remote') {
        a.setPresence(false, true);
        Object.assign(dirty, { presence: true });
      }
      if (cause === 'localScene')
        a.local
          .forOwner(Symbol('overlay'))
          .overrideNode('c', {
            transform: {
              ...a.graph.getNode('c')!.components.transform,
              x: 1000,
            },
          });
      if (cause === 'unknown-touches') dirty.nodeTouches.clear();
      if (cause === 'unknown-reader') {
        const read = a.graph.getNode;
        a.graph.getNode = (id) => read.call(a.graph, id);
        undoReader = () => {
          a.graph.getNode = read;
        };
      }
      a.system.update(dirty);
      expect(a.system.takeFrameStats().passes).toBeGreaterThan(0);
    } finally {
      undoReader?.();
      a.close();
    }
  });
  it('declines an instance anywhere rather than trusting only moved child markers', () => {
    const a = fixture(source());
    try {
      const node = createInstanceNode({
        componentSetId: 'set',
        variantId: 'variant',
        transform: { x: 0, y: 0, width: 50, height: 40, rotation: 0 },
      });
      node.id = 'inst';
      a.graph.addNode(node);
      a.system.update(allDirty());
      a.system.takeFrameStats();
      drain(a.graph);
      a.graph.updateComponent('c', 'transform', { x: 77 });
      a.system.update(drain(a.graph));
      expect(a.system.takeFrameStats().passes).toBeGreaterThan(0);
    } finally {
      a.close();
    }
  });
  it('keeps auto-sized text and auto-fitting child geometry on fallback', () => {
    for (const kind of ['text', 'group'] as const) {
      const a = fixture(source(kind));
      try {
        if (kind === 'text')
          a.graph.updateComponent('c', 'text', { autoResize: 'auto-width' });
        a.system.update(allDirty());
        a.system.takeFrameStats();
        drain(a.graph);
        a.graph.updateComponent('c', 'transform', { x: 81 });
        a.system.update(drain(a.graph));
        expect(a.system.takeFrameStats().passes).toBeGreaterThan(0);
      } finally {
        a.close();
      }
    }
  });
  it('never grants default authority by matching a custom stage name', () => {
    const custom: GeometryStage = {
      name: 'auto-layout',
      project({ read, affectedIds }) {
        const n = read.getNode('c');
        return n && affectedIds.has('c')
          ? new Map([
              [
                'c',
                {
                  transform: {
                    ...n.components.transform,
                    width: Math.abs(n.components.transform.x) + 100,
                  },
                },
              ],
            ])
          : new Map();
      },
    };
    const a = fixture(source(), [custom]);
    try {
      a.graph.updateComponent('c', 'transform', { x: 72 });
      a.system.update(drain(a.graph));
      expect(a.graph.getNode('c')!.components.transform.width).toBe(172);
      expect(a.system.takeFrameStats().passes).toBeGreaterThan(0);
    } finally {
      a.close();
    }
  });
  it('keeps subclass projection overrides on the generic path', () => {
    class Derived extends SceneGeometryProjection {
      override project(
        ...args: Parameters<SceneGeometryProjection['project']>
      ) {
        return super.project(...args);
      }
    }
    const a = fixture(source());
    const system = new SceneGeometrySystem(
      new Derived({ textLayoutMetrics: null }),
    );
    try {
      system.init(a.context);
      system.update(allDirty());
      system.takeFrameStats();
      drain(a.graph);
      a.graph.updateComponent('c', 'transform', { x: 92 });
      system.update(drain(a.graph));
      expect(system.takeFrameStats().passes).toBeGreaterThan(0);
    } finally {
      system.destroy();
      a.close();
    }
  });
  it('does not retain a successful certificate after deferred geometry or resource diagnostics', () => {
    const a = fixture(source());
    try {
      a.setAllowed(false);
      a.graph.updateComponent('c', 'transform', { x: 10 });
      a.system.update(drain(a.graph));
      a.setAllowed(true);
      a.graph.updateComponent('c', 'transform', { x: 20 });
      a.system.update(drain(a.graph));
      expect(a.system.takeFrameStats().passes).toBeGreaterThan(0);
    } finally {
      a.close();
    }
    let ready = false;
    const stage: GeometryStage = {
      name: 'text-intrinsic',
      project() {
        if (!ready) throw new GeometryResourcePendingError('resource');
        return new Map();
      },
    };
    const b = fixture(source(), [stage]);
    try {
      expect(b.system.getDiagnostics()[0]?.kind).toBe('resource-pending');
      ready = true;
      b.graph.updateComponent('c', 'transform', { x: 66 });
      b.system.update(drain(b.graph));
      expect(b.system.takeFrameStats().passes).toBeGreaterThan(0);
      expect(b.system.getDiagnostics()).toEqual([]);
    } finally {
      b.close();
    }
  });
  it('declines incomplete native shadow after a real rejected observer write', () => {
    const a = fixture(source());
    try {
      expect(() =>
        a.doc
          .getMap<Y.Map<unknown>>('nodes')
          .get('s')!
          .set('transform:basis', { rotation: 0, skew: 90 }),
      ).toThrow();
      expect(SceneGraph.readNativeRevision(a.graph)?.complete).toBe(false);
      a.graph.updateComponent('c', 'transform', { x: 91 });
      a.system.update(drain(a.graph));
      expect(a.system.takeFrameStats().passes).toBeGreaterThan(0);
    } finally {
      a.close();
    }
  });
  it('revokes its scalar certificate on rebind and terminal dispose', () => {
    const a = fixture(source()),
      b = fixture(source());
    try {
      a.system.init(b.context);
      b.graph.updateComponent('c', 'transform', { x: 23 });
      a.system.update(drain(b.graph));
      expect(a.system.takeFrameStats().passes).toBeGreaterThan(0);
      a.system.destroy();
      expect(
        Reflect.get(a.system, 'fixedFreeTranslationEpoch').current,
      ).toBeNull();
    } finally {
      a.close();
      b.close();
    }
  });
  it.each(['data', 'accessor'] as const)(
    'projects a default stage whose project is replaced after seed (%s)',
    (kind) => {
      const seed = source(),
        a = fixture(seed),
        b = fixture(seed),
        stage = DEFAULT_GEOMETRY_STAGES[1];
      if (!stage) throw new Error('canonical stage unavailable');
      const descriptor = Object.getOwnPropertyDescriptor(stage, 'project');
      if (!descriptor)
        throw new Error('canonical project descriptor unavailable');
      let getterReads = 0;
      const replacement: GeometryStage['project'] = ({ read, affectedIds }) => {
        const node = read.getNode('c');
        return node && affectedIds.has('c')
          ? new Map([
              [
                'c',
                {
                  transform: {
                    ...node.components.transform,
                    width: Math.abs(node.components.transform.x) + 100,
                  },
                },
              ],
            ])
          : new Map();
      };
      try {
        if (kind === 'data')
          Object.defineProperty(stage, 'project', {
            ...descriptor,
            value: replacement,
          });
        else
          Object.defineProperty(stage, 'project', {
            configurable: true,
            enumerable: descriptor.enumerable,
            get() {
              getterReads++;
              return replacement;
            },
          });
        for (const owner of [a, b])
          owner.graph.updateComponent('c', 'transform', { x: 72 });
        a.system.update(drain(a.graph));
        const systemGetterReads = getterReads;
        getterReads = 0;
        const expected = full(b);
        expect(expected.patches.size).toBeGreaterThan(0);
        expect(a.graph.getNode('c')?.components.transform.width).toBe(172);
        expect(a.system.getDiagnostics()).toEqual(expected.diagnostics);
        compare(a, b);
        expect(a.system.takeFrameStats().passes).toBeGreaterThan(0);
        if (kind === 'accessor') {
          expect(getterReads).toBeGreaterThan(0);
          expect(systemGetterReads).toBe(getterReads);
        }
      } finally {
        Object.defineProperty(stage, 'project', descriptor);
        a.close();
        b.close();
      }
    },
  );
  it('requires exact default stage objects even for a function/name-identical clone', () => {
    const stages = DEFAULT_GEOMETRY_STAGES.map((stage) => ({ ...stage }));
    const a = fixture(source(), stages);
    try {
      a.graph.updateComponent('c', 'transform', { x: 81 });
      a.system.update(drain(a.graph));
      expect(a.system.takeFrameStats().passes).toBeGreaterThan(0);
    } finally {
      a.close();
    }
  });
});

describe('root translation canonical projection admission', () => {
  function rootSeed() {
    const doc = new Y.Doc();
    const graph = new SceneGraph(
      doc,
      doc.getMap<Y.Map<unknown>>('nodes'),
      Symbol('root-translation-test'),
    );
    try {
      const root = createNode('rect', {
        transform: { x: 10, y: 20, width: 110, height: 50 },
      });
      root.id = 'r';
      graph.addNode(root);
      return Y.encodeStateAsUpdate(doc);
    } finally {
      graph.destroy();
      doc.destroy();
    }
  }

  const rootWidthStage: GeometryStage = {
    name: 'auto-layout',
    project({ read, affectedIds }) {
      const node = read.getNode('r');
      if (!node || !affectedIds.has('r')) return new Map();
      const width = Math.abs(node.components.transform.x) + 100;
      return node.components.transform.width === width
        ? new Map()
        : new Map([
            ['r', { transform: { ...node.components.transform, width } }],
          ]);
    },
  };

  it('runs a custom stage on a native root XY change', () => {
    const owner = fixture(rootSeed(), [rootWidthStage]);
    try {
      expect(owner.graph.getNode('r')!.parentId).toBeNull();
      expect(owner.system.getDiagnostics()).toEqual([]);
      owner.graph.updateComponent('r', 'transform', { x: 72 });
      const dirty = drain(owner.graph);
      expect(dirty.transformPositionOnly?.get('r')).toBe(true);
      owner.system.update(dirty);
      expect(owner.graph.getNode('r')!.components.transform.width).toBe(172);
      expect(owner.system.takeFrameStats().passes).toBeGreaterThan(0);
    } finally {
      owner.close();
    }
  });

  it.each(['subclass', 'own-method'] as const)(
    'runs a %s projection override on a native root XY change',
    (kind) => {
      let calls = 0;
      class Derived extends SceneGeometryProjection {
        override project(
          ...args: Parameters<SceneGeometryProjection['project']>
        ) {
          calls++;
          return super.project(...args);
        }
      }
      const projection = kind === 'subclass'
        ? new Derived({ textLayoutMetrics: null })
        : new SceneGeometryProjection({ textLayoutMetrics: null });
      if (kind === 'own-method') {
        const original = projection.project;
        Object.defineProperty(projection, 'project', {
          configurable: true,
          value(...args: Parameters<SceneGeometryProjection['project']>) {
            calls++;
            return original.apply(projection, args);
          },
        });
      }
      const owner = fixture(rootSeed());
      const system = new SceneGeometrySystem(projection);
      try {
        system.init(owner.context);
        system.update(allDirty());
        system.takeFrameStats();
        drain(owner.graph);
        calls = 0;
        owner.graph.updateComponent('r', 'transform', { x: 72 });
        system.update(drain(owner.graph));
        expect(calls).toBeGreaterThan(0);
        expect(system.takeFrameStats().passes).toBeGreaterThan(0);
      } finally {
        system.destroy();
        owner.close();
      }
    },
  );

  it('keeps the ordinary default projection root shortcut', () => {
    const owner = fixture(rootSeed());
    try {
      owner.graph.updateComponent('r', 'transform', { x: 72 });
      owner.system.update(drain(owner.graph));
      expect(owner.graph.getNode('r')!.components.transform.x).toBe(72);
      expect(owner.graph.getNode('r')!.components.transform.width).toBe(110);
      expect(owner.system.getDiagnostics()).toEqual([]);
      expect(owner.system.takeFrameStats().passes).toBe(0);
    } finally {
      owner.close();
    }
  });
});
