import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import { SceneGraph } from '@repo/engine/scene';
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
  positionWidthStage,
  projectConservatively,
  withGeometryPair,
  assertProjectionAuthority,
} from './invariants/_fixedFreeGeometryFixture';

describe('fixed FREE parent barrier full-output oracle', () => {
  it('matches FULL geometry and document bytes for each plain shape in one settled scene', () => {
    const doc = new Y.Doc();
    const graph = new SceneGraph(
      doc,
      doc.getMap<Y.Map<unknown>>('nodes'),
      Symbol('fixed-free-shapes'),
    );
    let seed: Uint8Array;
    try {
      Y.applyUpdate(doc, source('rect', 'free', 27, -12));
      const rect = graph.getNode('c')!;
      for (const kind of ['ellipse', 'path'] as const) {
        const node = createNode(kind, {
          transform: rect.components.transform,
          constraints: rect.components.constraints,
        });
        node.id = kind;
        graph.addNode(node, 'p');
      }
      seed = Y.encodeStateAsUpdate(doc);
    } finally {
      graph.destroy();
      doc.destroy();
    }

    withGeometryPair(
      () => fixture(seed),
      (a, b) => {
        for (const [index, id] of ['c', 'ellipse', 'path'].entries()) {
          const position = { x: 211 + index, y: -73 - index };
          for (const owner of [a, b])
            owner.graph.updateComponent(id, 'transform', position);

          const dirty = drain(a.graph);
          expect.soft(dirty.nodes, id).toEqual(new Set([id]));
          a.system.update(dirty);
          const expected = full(b);
          expect.soft(expected.patches.size, id).toBe(0);
          expect
            .soft(a.system.getDiagnostics(), id)
            .toEqual(expected.diagnostics);
          expect.soft(a.system.takeFrameStats().passes, id).toBe(0);
          compare(a, b);
          expect
            .soft(a.graph.getNode(id)?.components.transform, id)
            .toMatchObject(position);
          a.system.update();
          expect
            .soft(a.system.takeFrameStats().passes, `idle after ${id}`)
            .toBe(0);
        }
      },
    );
  });

  it.each([
    ['text', false],
    ['frame', false],
    ['frame', true],
  ] as const)(
    'preserves FULL projection and wire for %s ownLayout=%s',
    (kind, ownLayout) => {
      const seed = source(kind, 'free', 27, -12, ownLayout);
      withGeometryPair(
        () => fixture(seed),
        (a, b) => {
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
        },
      );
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
      const seed = source('rect', parentKind);
      withGeometryPair(
        () => fixture(seed),
        (a, b) => {
          for (const o of [a, b])
            o.graph.updateComponent('c', 'transform', { x: 217, y: 69 });
          a.system.update(drain(a.graph));
          projectConservatively(b);
          compare(a, b);
          expect(a.system.takeFrameStats().passes).toBeGreaterThan(0);
        },
      );
    },
  );
  it.each([false, true])(
    'revokes admission after parent resize (lost ledger %s)',
    (lostLedger) => {
      const seed = source();
      withGeometryPair(
        () => fixture(seed),
        (a, b) => {
          for (const owner of [a, b]) {
            owner.graph.updateComponent('p', 'transform', { width: 777 });
            if (lostLedger) drain(owner.graph);
            owner.graph.updateComponent('c', 'transform', { x: 121, y: 122 });
          }
          a.system.update(drain(a.graph));
          projectConservatively(b);
          compare(a, b);
          expect(a.system.takeFrameStats().passes).toBeGreaterThan(0);
        },
      );
    },
  );

  it('does not repeat the fixed-scene census for each small edit', () => {
    const owner = fixture(source());
    const { graph, system } = owner;
    try {
      // Preserve the closed native reader and projection identities.
      const scans = vi.spyOn(
        system as unknown as {
          isFixedFreeScene(graph: SceneGraph): boolean;
        },
        'isFixedFreeScene',
      );
      for (let i = 0; i < 6; i++) {
        graph.updateComponent('c', 'appearance', { opacity: 0.1 * (i + 1) });
        system.update(drain(graph));
        expect(system.takeFrameStats().passes).toBeGreaterThan(0);
      }
      expect(scans.mock.calls.length).toBeLessThanOrEqual(1);

      // A missed frame's new solver input still revokes the certificate.
      const group = createNode('group');
      graph.addNode(group);
      drain(graph);
      graph.updateComponent('s', 'appearance', { opacity: 0.8 });
      system.update(drain(graph));
      system.takeFrameStats();
      graph.updateComponent('c', 'transform', { x: 319 });
      system.update(drain(graph));
      expect(system.takeFrameStats().passes).toBeGreaterThan(0);

      graph.removeNode(group.id);
      system.update(drain(graph));
      system.takeFrameStats();
      graph.updateComponent('c', 'transform', { x: 320 });
      system.update(drain(graph));
      expect(system.takeFrameStats().passes).toBe(0);
    } finally {
      owner.close();
    }
  });

  it('renews admission between independent non-position invalidations', () => {
    const seed = source();
    const changes = [
      [
        'basis',
        (graph: SceneGraph) =>
          graph.updateComponent('c', 'transform', { rotation: 38 }),
      ],
      [
        'paint with a drained ledger',
        (graph: SceneGraph) => {
          graph.updateComponent('s', 'appearance', { opacity: 0.7 });
          drain(graph);
        },
      ],
      [
        'participation',
        (graph: SceneGraph) =>
          graph.updateComponent('c', 'layoutChild', {
            participation: 'absolute',
          }),
      ],
      [
        'constraints',
        (graph: SceneGraph) =>
          graph.updateComponent('c', 'constraints', {
            horizontal: 'min',
            vertical: 'center',
          }),
      ],
      [
        'reparent',
        (graph: SceneGraph) => {
          const random = Math.random;
          Math.random = () => 0.5;
          try {
            graph.moveNode('c', 'outer');
          } finally {
            Math.random = random;
          }
        },
      ],
    ] as const;
    withGeometryPair(
      () => fixture(seed),
      (a, b) => {
        for (const [index, [name, change]] of changes.entries()) {
          for (const owner of [a, b]) {
            owner.system.update(allDirty());
            owner.system.takeFrameStats();
            drain(owner.graph);
            owner.graph.updateComponent('c', 'transform', {
              x: 120 + index * 2,
            });
          }
          a.system.update(drain(a.graph));
          expect
            .soft(a.system.takeFrameStats().passes, `before ${name}`)
            .toBe(0);
          projectConservatively(b);

          for (const owner of [a, b]) {
            change(owner.graph);
            owner.graph.updateComponent('c', 'transform', {
              x: 121 + index * 2,
              y: 122 - index,
            });
          }
          a.system.update(drain(a.graph));
          projectConservatively(b);
          compare(a, b);
          expect
            .soft(a.system.takeFrameStats().passes, name)
            .toBeGreaterThan(0);
        }
      },
    );
  });
  it('retains fallback after an earlier lost XY ledger on another Flex child', () => {
    const seed = source('frame', 'free', 0, 0, true);
    withGeometryPair(
      () => fixture(seed),
      (a, b) => {
        for (const o of [a, b]) {
          o.graph.updateComponent('desc', 'transform', { x: 999, y: 777 });
          drain(o.graph);
          o.graph.updateComponent('s', 'transform', { x: 191 });
        }
        a.system.update(drain(a.graph));
        projectConservatively(b);
        compare(a, b);
        expect(a.system.takeFrameStats().passes).toBeGreaterThan(0);
      },
    );
  });
  it('returns to the fast path between independent conservative projection causes', () => {
    const causes = [
      'editing',
      'viewport',
      'presence',
      'localScene',
      'remote',
      'unknown-touches',
      'unknown-reader',
    ] as const;
    const a = fixture(source());
    const overlay = a.local.forOwner(Symbol('overlay'));
    const readNode = a.graph.getNode;
    try {
      for (const [index, cause] of causes.entries()) {
        // The previous cause must be gone and the same scene eligible again.
        a.graph.updateComponent('c', 'transform', { x: 201 + index * 2 });
        a.system.update(drain(a.graph));
        expect
          .soft(a.system.takeFrameStats().passes, `before ${cause}`)
          .toBe(0);

        a.graph.updateComponent('c', 'transform', { x: 202 + index * 2 });
        const dirty = drain(a.graph);
        try {
          if (cause === 'editing') a.setEditing('c');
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
            overlay.overrideNode('c', {
              transform: {
                ...a.graph.getNode('c')!.components.transform,
                x: 1000,
              },
            });
          if (cause === 'unknown-touches') dirty.nodeTouches.clear();
          if (cause === 'unknown-reader')
            a.graph.getNode = (id) => readNode.call(a.graph, id);

          a.system.update(dirty);
          expect
            .soft(a.system.takeFrameStats().passes, cause)
            .toBeGreaterThan(0);
        } finally {
          if (cause === 'unknown-reader') a.graph.getNode = readNode;
          if (cause === 'editing') a.setEditing(null);
          if (cause === 'presence' || cause === 'remote') a.setPresence(false);
          if (cause === 'localScene') overlay.clear();
        }
        // Re-establish the successful full projection once the cause is removed.
        a.system.update(allDirty());
        a.system.takeFrameStats();
        drain(a.graph);
      }
    } finally {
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
    assertProjectionAuthority(source(), 'free-child', 'custom-stage');
  });
  it('keeps subclass projection overrides on the generic path', () => {
    assertProjectionAuthority(source(), 'free-child', 'subclass', 92);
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
    withGeometryPair(
      () => fixture(source()),
      (a, b) => {
        a.system.init(b.context);
        b.graph.updateComponent('c', 'transform', { x: 23 });
        a.system.update(drain(b.graph));
        expect(a.system.takeFrameStats().passes).toBeGreaterThan(0);
        a.system.destroy();
        expect(
          Reflect.get(a.system, 'fixedFreeTranslationEpoch').current,
        ).toBeNull();
      },
    );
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
      const replacement = positionWidthStage('c').project;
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
        expect(a.local.getEffectiveNode('c')?.components.transform.width).toBe(
          172,
        );
        expect(a.graph.getNode('c')?.components.transform.width).toBe(70);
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
    assertProjectionAuthority(source(), 'free-child', 'clone', 81);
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

  it('runs a custom stage on a native root XY change', () => {
    assertProjectionAuthority(rootSeed(), 'root', 'custom-stage');
  });

  it.each(['subclass', 'own-method'] as const)(
    'runs a %s projection override on a native root XY change',
    (kind) => {
      assertProjectionAuthority(rootSeed(), 'root', kind);
    },
  );

  it('keeps the ordinary default projection root shortcut', () => {
    assertProjectionAuthority(rootSeed(), 'root', 'default');
  });
});
