import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createNode } from '@repo/engine/nodes';
import {
  CHILDREN_FLEX_LAYOUT,
  LocalScene,
  SceneGraph,
} from '@repo/engine/scene';
import {
  DEFAULT_FLEX_LAYOUT,
  inferCurrentLayoutFromBounds,
} from '@repo/engine/layout';
import * as layoutModule from '@repo/engine/layout';
import { createDefaultFill, createDefaultStroke } from '@repo/paint';
import {
  prepareWrapInContainer,
  hasCanonicalPreparedFixedRootFlexEnvironment,
} from '@repo/engine/operations';
import {
  materializePreparedContainerWrap,
  materializeSceneGeometry,
  SceneGeometryProjection,
  SceneGeometrySystem,
} from '../../../src/systems/SceneGeometryProjection';
import { readSettledFixedRoot } from '../../../src/systems/sceneGeometry/settledFixedRoot';
import * as completionModule from '../../../src/systems/sceneGeometry/settledFixedRoot';
import { projectWireAutoLayout } from '../../../src/render-core/delta/projectWireAutoLayout';
import { DirtyTracker } from '../../../src/core/DirtyTracker';
import { drain, fixture } from '../invariants/_fixedFreeGeometryFixture';

function flatSeed() {
  const doc = new Y.Doc();
  const graph = new SceneGraph(doc, doc.getMap<Y.Map<unknown>>('nodes'), null);
  for (let index = 0; index < 3; index++) {
    const node = createNode('rect', {
      transform: { x: index * 31, y: 7, width: 21, height: 17, rotation: 23 },
    });
    node.id = `child-${index}`;
    graph.addNode(node);
  }
  const bytes = Y.encodeStateAsUpdate(doc);
  graph.destroy();
  doc.destroy();
  return bytes;
}

function prepare(f: ReturnType<typeof fixture>) {
  const ids = f.graph.getRootIds();
  const layout = inferCurrentLayoutFromBounds(
    ids.map((id) => f.graph.getNode(id)!.components.transform),
  );
  const prepared = prepareWrapInContainer(
    f.graph,
    [...ids],
    'frame',
    undefined,
    layout,
  );
  if (!prepared) throw new Error('Expected native wrap');
  return prepared;
}

function twoHostSeed() {
  const doc = new Y.Doc();
  const graph = new SceneGraph(doc, doc.getMap<Y.Map<unknown>>('nodes'), null);
  for (const [index, name] of ['a', 'b'].entries()) {
    const host = createNode('frame', {
      transform: { x: index * 120, y: 0, width: 80, height: 30, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'hug', vertical: 'hug' },
        },
      },
    });
    host.id = `host-${name}`;
    graph.addNode(host);
    for (const role of ['picked', 'retained']) {
      const child = createNode('rect', {
        transform: {
          x: role === 'picked' ? 50 : 0,
          y: 0,
          width: 20,
          height: 10,
          rotation: 0,
        },
      });
      child.id = `host-${name}-${role}`;
      graph.addNode(child, host.id);
    }
  }
  const bytes = Y.encodeStateAsUpdate(doc);
  graph.destroy();
  doc.destroy();
  return bytes;
}

describe('settled fixed-root completion', () => {
  it.each([
    'width',
    'xy',
    'rotation',
    'skew',
    'flip',
    'visibility',
    'layout-child',
    'constraints',
    'remove',
    'add',
  ] as const)(
    'does not certify a same-transaction %s edit from a wrapper paint getter',
    (kind) => {
      const f = fixture(flatSeed());
      try {
        const prepared = prepare(f);
        const fill = createDefaultFill();
        const paint = fill.paint;
        let reads = 0;
        const version = f.graph.getVersion();
        Object.defineProperty(fill, 'paint', {
          enumerable: true,
          get() {
            reads++;
            if (kind === 'width')
              f.graph.updateComponent('child-0', 'transform', { width: 77 });
            if (kind === 'xy')
              f.graph.updateComponent('child-0', 'transform', {
                x: 777,
                y: 888,
              });
            if (kind === 'rotation')
              f.graph.updateComponent('child-0', 'transform', { rotation: 45 });
            if (kind === 'skew')
              f.graph.updateComponent('child-0', 'transform', { skew: 9 });
            if (kind === 'flip')
              f.graph.updateComponent('child-0', 'transform', {
                flipHorizontal: true,
              });
            if (kind === 'visibility')
              f.graph.updateComponent('child-0', 'appearance', {
                visible: false,
              });
            if (kind === 'layout-child')
              f.graph.updateComponent('child-0', 'layoutChild', {
                sizing: { horizontal: 'fixed', vertical: 'fixed' },
                bounds: { horizontal: {}, vertical: {} },
                participation: 'absolute',
              });
            if (kind === 'constraints')
              f.graph.updateComponent('child-0', 'constraints', {
                horizontal: 'scale',
                vertical: 'max',
              });
            if (kind === 'remove') f.graph.removeNodeOnly('child-0');
            if (kind === 'add') {
              const extra = createNode('rect');
              extra.id = 'extra-child';
              f.graph.addNode(extra, prepared.container.id);
            }
            return paint;
          },
        });
        prepared.container.components.fills!.fills.push(fill);
        materializePreparedContainerWrap(prepared, prepared.container);
        expect(reads).toBe(1);
        expect(f.graph.getVersion()).toBe(version + 1);
        expect(readSettledFixedRoot(f.graph)).toBeUndefined();
      } finally {
        f.close();
      }
    },
  );
  it('uses the effective child order after a native local reader is replaced', () => {
    const f = fixture(flatSeed());
    try {
      const prepared = prepare(f);
      materializePreparedContainerWrap(prepared, prepared.container);
      const rootId = prepared.container.id;
      const first = f.graph.getNode('child-0')!.components.transform.x;
      const last = f.graph.getNode('child-2')!.components.transform.x;
      expect(first).not.toBe(last);
      const entries = f.local.getEffectiveChildEntries.bind(f.local);
      f.local.getEffectiveChildEntries = (id) =>
        id === rootId ? [...entries(id)].reverse() : entries(id);
      const result = projectWireAutoLayout(
        [...f.graph.getAllNodes().values()],
        f.graph,
        undefined,
        f.local,
      );
      expect(result.nodes.get('child-0')!.components.transform.x).toBe(last);
      expect(result.nodes.get('child-2')!.components.transform.x).toBe(first);
      expect(LocalScene.readNativeEmptyBase(f.local, f.graph)).toBe(false);
    } finally {
      f.close();
    }
  });

  it('reuses committed fractional geometry without retaining public result patches', () => {
    const f = fixture(flatSeed());
    try {
      const prepared = prepare(f);
      expect(hasCanonicalPreparedFixedRootFlexEnvironment()).toBe(true);
      const result = materializePreparedContainerWrap(
        prepared,
        prepared.container,
      );
      expect(result.passes).toBe(1);
      expect(hasCanonicalPreparedFixedRootFlexEnvironment()).toBe(true);
      expect(readSettledFixedRoot(f.graph)).toBe(prepared.container.id);
      if (result.patches instanceof Map) result.patches.clear();
      expect(
        materializeSceneGeometry(f.graph, [prepared.container.id]).patches.size,
      ).toBe(0);
      const before = [...f.graph.getAllNodes()];
      f.system.update(drain(f.graph));
      expect(f.system.takeFrameStats().passes).toBe(0);
      expect([...f.graph.getAllNodes()]).toEqual(before);
      const solve = vi.spyOn(layoutModule, 'resolveFlexLayout');
      const wire = projectWireAutoLayout(
        before.map(([, node]) => node),
        f.graph,
        undefined,
        f.local,
      );
      expect(solve).not.toHaveBeenCalled();
      solve.mockRestore();
      expect(wire.graph).not.toBe(f.graph);
      expect([...wire.nodes]).toEqual(before);
      expect(
        f.graph.getNode(prepared.container.id)!.components.transform.width % 1,
      ).not.toBe(0);
    } finally {
      f.close();
    }
  });

  it('revokes after an editor write, undo and redo', () => {
    const f = fixture(flatSeed());
    const undo = new Y.UndoManager(f.doc.getMap('nodes'), {
      captureTimeout: 0,
    });
    const track = (transaction: Y.Transaction) =>
      undo.trackedOrigins.add(transaction.origin);
    f.doc.on('beforeTransaction', track);
    try {
      const prepared = prepare(f);
      materializePreparedContainerWrap(prepared, prepared.container);
      expect(undo.undoStack).toHaveLength(1);
      expect(readSettledFixedRoot(f.graph)).toBe(prepared.container.id);
      f.graph.updateComponent('child-0', 'appearance', { opacity: 0.5 });
      expect(readSettledFixedRoot(f.graph)).toBeUndefined();
      undo.undo();
      undo.undo();
      expect(f.graph.getRootIds()).toEqual(['child-0', 'child-1', 'child-2']);
      expect(readSettledFixedRoot(f.graph)).toBeUndefined();
      undo.redo();
      expect(f.graph.getRootIds()).toEqual([prepared.container.id]);
      expect(readSettledFixedRoot(f.graph)).toBeUndefined();
    } finally {
      f.doc.off('beforeTransaction', track);
      undo.destroy();
      f.close();
    }
  });

  it('declines effective overlays and incomplete wire cohorts', () => {
    const f = fixture(flatSeed());
    try {
      const prepared = prepare(f);
      materializePreparedContainerWrap(prepared, prepared.container);
      const nodes = [...f.graph.getAllNodes().values()];
      const solve = vi.spyOn(layoutModule, 'resolveFlexLayout');
      expect(
        projectWireAutoLayout(
          [f.graph.getNode(prepared.container.id)!],
          f.graph,
          undefined,
          f.local,
        ).nodes.size,
      ).toBe(nodes.length);
      expect(solve).toHaveBeenCalled();
      solve.mockClear();
      const owner = f.local.forOwner('test-overlay');
      owner.overrideNode('child-0', { transform: { x: 91 } });
      expect(
        projectWireAutoLayout(nodes, f.graph, undefined, f.local).nodes.size,
      ).toBe(nodes.length);
      expect(solve).toHaveBeenCalled();
      solve.mockClear();
      f.local.releaseOwner('test-overlay');
      expect(
        projectWireAutoLayout(nodes, f.graph, undefined, f.local).nodes.size,
      ).toBe(nodes.length);
      expect(solve).not.toHaveBeenCalled();
      solve.mockRestore();
    } finally {
      f.close();
    }
  });

  it('declines inherited geometry accessors without executing them in admission', () => {
    const f = fixture(flatSeed());
    let reads = 0;
    try {
      const prepared = prepare(f);
      materializePreparedContainerWrap(prepared, prepared.container);
      Object.defineProperty(Object.prototype, 'skew', {
        configurable: true,
        get() {
          reads++;
          return 9;
        },
      });
      expect(readSettledFixedRoot(f.graph)).toBeUndefined();
      expect(reads).toBe(0);
    } finally {
      Reflect.deleteProperty(Object.prototype, 'skew');
      f.close();
    }
  });

  it('declines public wrapper changes from beforeTransaction', () => {
    const f = fixture(flatSeed());
    try {
      const prepared = prepare(f);
      const mutate = () => {
        prepared.container.components.children!.flexLayout!.distribution.gap = 19;
      };
      f.doc.on('beforeTransaction', mutate);
      try {
        materializePreparedContainerWrap(prepared, prepared.container);
      } finally {
        f.doc.off('beforeTransaction', mutate);
      }
      expect(readSettledFixedRoot(f.graph)).toBeUndefined();
    } finally {
      f.close();
    }
  });

  it.each([
    'sizing',
    'alignment',
    'distribution',
    'counterAxis',
    'padding',
  ] as const)(
    'declines malformed %s from beforeTransaction without a completion exception',
    (key) => {
      const f = fixture(flatSeed());
      try {
        const prepared = prepare(f);
        const layout = prepared.container.components.children!.flexLayout!;
        const authored = structuredClone(layout);
        Reflect.set(authored, key, null);
        let transactions = 0;
        const mutate = () => {
          transactions++;
          Reflect.set(layout, key, null);
        };
        f.doc.on('beforeTransaction', mutate);
        try {
          expect(() =>
            materializePreparedContainerWrap(prepared, prepared.container),
          ).not.toThrow();
        } finally {
          f.doc.off('beforeTransaction', mutate);
        }
        expect(transactions).toBe(1);
        expect(readSettledFixedRoot(f.graph)).toBeUndefined();
        expect(
          f.doc
            .getMap<Y.Map<unknown>>('nodes')
            .get(prepared.container.id)!
            .get(CHILDREN_FLEX_LAYOUT),
        ).toEqual(authored);
        expect(
          f.graph.getNode(prepared.container.id)!.components.children!
            .flexLayout,
        ).toEqual(authored);
        for (const id of ['child-0', 'child-1', 'child-2']) {
          const child = f.graph.getNode(id)!;
          expect(child.parentId).toBe(prepared.container.id);
          expect(child.components.transform.width).toBe(21);
        }
      } finally {
        f.close();
      }
    },
  );

  it('leaves opaque layout extras to the native writer', () => {
    const f = fixture(flatSeed());
    try {
      const prepared = prepare(f);
      const layout = prepared.container.components.children!.flexLayout!;
      const authored = structuredClone(layout);
      Reflect.set(authored.padding, 'opaque', { marker: 'kept' });
      let reads = 0;
      const mutate = () => {
        Object.defineProperty(layout.padding, 'opaque', {
          enumerable: true,
          get() {
            reads++;
            return { marker: 'kept' };
          },
        });
      };
      f.doc.on('beforeTransaction', mutate);
      try {
        materializePreparedContainerWrap(prepared, prepared.container);
      } finally {
        f.doc.off('beforeTransaction', mutate);
      }
      expect(reads).toBe(1);
      expect(readSettledFixedRoot(f.graph)).toBe(prepared.container.id);
      expect(
        f.doc
          .getMap<Y.Map<unknown>>('nodes')
          .get(prepared.container.id)!
          .get(CHILDREN_FLEX_LAYOUT),
      ).toEqual(authored);
    } finally {
      f.close();
    }
  });

  it('declines reentrant subscriber writes and swapped materialize callbacks', () => {
    for (const kind of ['subscriber', 'callback'] as const) {
      const f = fixture(flatSeed());
      try {
        const prepared = prepare(f);
        let dispose = () => {};
        if (kind === 'subscriber') {
          let first = true;
          dispose = f.graph.subscribeAll(() => {
            if (!first) return;
            first = false;
            f.doc
              .getMap<Y.Map<unknown>>('nodes')
              .get('child-0')!
              .set('transform:width', 77);
          });
        } else {
          const native = prepared.materialize;
          prepared.materialize = (container, transforms) =>
            native(container, transforms);
        }
        materializePreparedContainerWrap(prepared, prepared.container);
        dispose();
        expect(readSettledFixedRoot(f.graph)).toBeUndefined();
      } finally {
        f.close();
      }
    }
  });

  it('revokes for a real editor write from beforeObserverCalls', () => {
    const f = fixture(flatSeed());
    try {
      const prepared = prepare(f);
      let first = true;
      const mutate = () => {
        if (!first) return;
        first = false;
        f.graph.updateComponent('child-0', 'transform', { width: 77 });
      };
      f.doc.on('beforeObserverCalls', mutate);
      try {
        materializePreparedContainerWrap(prepared, prepared.container);
      } finally {
        f.doc.off('beforeObserverCalls', mutate);
      }
      expect(f.graph.getNode('child-0')!.components.transform.width).toBe(77);
      expect(readSettledFixedRoot(f.graph)).toBeUndefined();
    } finally {
      f.close();
    }
  });

  it('keeps the pinned effective wire graph through a late paint getter write', () => {
    const f = fixture(flatSeed());
    try {
      const prepared = prepare(f);
      materializePreparedContainerWrap(prepared, prepared.container);
      const child = f.graph.getNode('child-0')!;
      const wire = projectWireAutoLayout(
        [...f.graph.getAllNodes().values()],
        f.graph,
        undefined,
        f.local,
      );
      const paint = {
        get color() {
          f.graph.updateComponent('child-0', 'transform', { x: 901 });
          return 0xff00ffff;
        },
      };
      expect(paint.color).toBe(0xff00ffff);
      expect(wire.graph.getNode('child-0')).toBe(child);
      expect(wire.nodes.get('child-0')).toBe(child);
      expect(f.graph.getNode('child-0')).not.toBe(child);
      expect(readSettledFixedRoot(f.graph)).toBeUndefined();
    } finally {
      f.close();
    }
  });

  it('keeps physical projection for overlays and custom stages, and revokes on destroy', () => {
    for (const custom of [false, true]) {
      const f = fixture(
        flatSeed(),
        custom ? [{ name: 'custom', project: () => new Map() }] : undefined,
      );
      try {
        const prepared = prepare(f);
        materializePreparedContainerWrap(prepared, prepared.container);
        if (!custom)
          f.local
            .forOwner('overlay')
            .overrideNode('child-0', { transform: { x: 91 } });
        f.system.update(drain(f.graph));
        expect(f.system.takeFrameStats().passes).toBeGreaterThan(0);
        f.system.destroy();
        expect(readSettledFixedRoot(f.graph)).toBeUndefined();
      } finally {
        f.close();
      }
    }
  });

  it('keeps physical measurement callback reads on the generic path', () => {
    const f = fixture(flatSeed());
    const metrics = vi.fn(() => null);
    const system = new SceneGeometrySystem(
      new SceneGeometryProjection({ getTextLayoutMetrics: metrics }),
    );
    try {
      system.init(f.context);
      system.update(drain(f.graph));
      metrics.mockClear();
      const prepared = prepare(f);
      materializePreparedContainerWrap(prepared, prepared.container);
      system.update(drain(f.graph));
      expect(metrics).toHaveBeenCalledTimes(1);
      expect(system.takeFrameStats().passes).toBeGreaterThan(0);
    } finally {
      system.destroy();
      f.close();
    }
  });

  it('does not read a newly nonempty borrowed stroke getter in completion admission', () => {
    const f = fixture(flatSeed());
    let reads = 0,
      completionReads = 0,
      completionCalls = 0;
    let insideCompletion = false;
    const createCompletion = completionModule.completeSettledFixedRoot;
    const observeCompletion = vi
      .spyOn(completionModule, 'completeSettledFixedRoot')
      .mockImplementation((...args) => {
        const completion = createCompletion(...args);
        return {
          ...completion,
          commit() {
            completionCalls++;
            insideCompletion = true;
            try {
              completion.commit();
            } finally {
              insideCompletion = false;
            }
          },
        };
      });
    try {
      const prepared = prepare(f);
      const mutate = () =>
        prepared.container.components.strokes!.strokes.push(
          createDefaultStroke(),
        );
      f.graph.setHooks({
        onNodeAdded(node) {
          if (node.id !== prepared.container.id) return;
          Object.defineProperty(node.components.strokes!, 'strokes', {
            configurable: true,
            get() {
              reads++;
              if (insideCompletion) completionReads++;
              throw new Error('borrowed stroke read');
            },
          });
        },
      });
      f.doc.on('beforeTransaction', mutate);
      try {
        materializePreparedContainerWrap(prepared, prepared.container);
      } finally {
        f.doc.off('beforeTransaction', mutate);
      }
      expect(completionCalls).toBe(1);
      expect(completionReads).toBe(0);
      // The main causal monitor stays active and inspects the new node separately.
      expect(reads).toBe(1);
      expect(readSettledFixedRoot(f.graph)).toBeUndefined();
    } finally {
      observeCompletion.mockRestore();
      f.close();
    }
  });

  it('keeps old Hug hosts outside the receipt and preserves whole-frame settlement', () => {
    const a = fixture(twoHostSeed()),
      b = fixture(twoHostSeed());
    const ids = ['host-a-picked', 'host-b-picked'];
    try {
      for (const [owner, fast] of [
        [a, true],
        [b, false],
      ] as const) {
        const tracker = new DirtyTracker(owner.context.state);
        try {
          const layout = inferCurrentLayoutFromBounds(
            ids.map((id) => owner.graph.getNode(id)!.components.transform),
          );
          const prepared = prepareWrapInContainer(
            owner.graph,
            ids,
            'frame',
            undefined,
            layout,
          );
          if (!prepared) throw new Error('Expected native wrap');
          if (!fast) prepared.project();
          const beforeWidth =
            owner.graph.getNode('host-a')!.components.transform.width;
          materializePreparedContainerWrap(prepared, prepared.container);
          if (fast)
            expect(readSettledFixedRoot(owner.graph)).toBe(
              prepared.container.id,
            );
          tracker.poll();
          const dirty = tracker.flush();
          expect(dirty.nodes.has('host-a')).toBe(true);
          expect(dirty.nodes.has('host-b')).toBe(true);
          const solve = vi.spyOn(layoutModule, 'resolveFlexLayout');
          projectWireAutoLayout(
            [...owner.graph.getAllNodes().values()],
            owner.graph,
            undefined,
            owner.local,
          );
          expect(solve).toHaveBeenCalled();
          solve.mockRestore();
          owner.system.update(dirty);
          expect(owner.system.takeFrameStats().passes).toBeGreaterThan(0);
          expect(
            owner.graph.getNode('host-a')!.components.transform.width,
          ).toBeLessThan(beforeWidth);
        } finally {
          tracker.dispose();
        }
      }
      for (const id of [
        'host-a',
        'host-b',
        'host-a-retained',
        'host-b-retained',
      ]) {
        expect(a.graph.getNode(id)).toEqual(b.graph.getNode(id));
      }
    } finally {
      a.close();
      b.close();
    }
  });

  it.each(['species', 'weak-read'] as const)(
    'declines %s changes without running new admission callbacks',
    (kind) => {
      const f = fixture(flatSeed());
      const target = kind === 'species' ? Array : WeakMap.prototype;
      const key = kind === 'species' ? Symbol.species : 'get';
      const descriptor = Object.getOwnPropertyDescriptor(target, key)!;
      let reads = 0;
      const read = readSettledFixedRoot;
      try {
        const prepared = prepare(f);
        materializePreparedContainerWrap(prepared, prepared.container);
        Object.defineProperty(target, key, {
          configurable: true,
          get() {
            reads++;
            throw new Error('foreign intrinsic read');
          },
        });
        let result: string | undefined;
        try {
          result = read(f.graph);
        } finally {
          Object.defineProperty(target, key, descriptor);
        }
        expect(result).toBeUndefined();
        expect(reads).toBe(0);
      } finally {
        Object.defineProperty(target, key, descriptor);
        f.close();
      }
    },
  );

  it('declines a wrapper below an ordinary retained frame', () => {
    const f = fixture(flatSeed());
    try {
      const host = createNode('frame');
      host.id = 'host';
      f.graph.addNode(host);
      for (const id of ['child-0', 'child-1', 'child-2'])
        f.graph.moveNode(id, 'host');
      const ids = ['child-0', 'child-1'];
      const layout = inferCurrentLayoutFromBounds(
        ids.map((id) => f.graph.getNode(id)!.components.transform),
      );
      const prepared = prepareWrapInContainer(
        f.graph,
        ids,
        'frame',
        undefined,
        layout,
      )!;
      materializePreparedContainerWrap(prepared, prepared.container);
      expect(prepared.container.parentId).toBe('host');
      expect(readSettledFixedRoot(f.graph)).toBeUndefined();
    } finally {
      f.close();
    }
  });
});
