import { canvasStateFixture as mockProvider } from '../_canvasStateFixture';
// packages/renderer/__tests__/core/DirtyTracker.test.ts
import { describe, it, expect, vi } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph, SceneSchemaError } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { type NodeComponents } from '@repo/engine/nodes';
import { componentLayerId, type SceneTarget } from '@repo/engine/scene';
import { DirtyTracker } from '../../src/core/DirtyTracker';
import type { DirtyFlags } from '../../src/types';
import type {
  GesturePresence,
  KeyedPresence,
  PresenceProvider,
} from '../../src/core/PresenceProvider';
import { targetSelection } from '../_sceneSelection';
import { createNodeChangesGraph } from '../_nodeChanges';

/** Minimal presence whose keyed slots the test drives directly. */
function makeKeyedPresence(): PresenceProvider & {
  keyed: Map<string, unknown>;
} {
  const keyed = new Map<string, unknown>();
  return {
    keyed,
    getLocalPresence: () => null,
    setLocalPresence: () => {},
    getRemotePresences: () => new Map<number, GesturePresence>(),
    subscribe: () => () => {},
    setLocalKey: (k, v) => {
      if (v === null) keyed.delete(k);
      else keyed.set(k, v);
    },
    setSharedKey: () => {},
    getKeyedPresences: () =>
      new Map<string, KeyedPresence>([['local', Object.fromEntries(keyed)]]),
    subscribeKeyed: () => () => {},
  };
}

describe('DirtyTracker', () => {
  it('does not enumerate unchanged immutable selection targets while polling hover and cursor', () => {
    const first: SceneTarget = { kind: 'node', nodeId: 'first' };
    const second: SceneTarget = { kind: 'node', nodeId: 'second' };
    let selection = targetSelection([first, second], first);
    const keys = vi.spyOn(selection.targets, 'keys');
    const graph = mockProvider().getGraph();
    const tracker = new DirtyTracker(
      mockProvider({
        getGraph: () => graph,
        getSelection: () => selection,
      }),
    );
    keys.mockClear();
    for (let sample = 0; sample < 10; sample += 1) {
      tracker.poll();
      expect(tracker.flush().selection).toBe(false);
    }
    selection = { ...selection, hoveredTarget: second };
    tracker.poll();
    expect(tracker.flush().selection).toBe(true);
    expect(keys).not.toHaveBeenCalled();

    // Providers may replace the map without changing its target set. Keep the
    // existing semantic equality, and still detect a genuine membership edit.
    selection = {
      ...targetSelection([first, second], first),
      hoveredTarget: second,
    };
    tracker.poll();
    expect(tracker.flush().selection).toBe(false);
    // Changing which member appears first does not introduce primary-selection
    // state into the renderer; the same selected targets keep chrome clean.
    selection = targetSelection([second, first], second);
    tracker.poll();
    expect(tracker.flush().selection).toBe(false);
    selection = targetSelection([second], second);
    tracker.poll();
    expect(tracker.flush().selection).toBe(true);
    keys.mockRestore();
  });

  it('starts clean', () => {
    const dt = new DirtyTracker(mockProvider());
    const flags = dt.flush();
    expect(flags.isEmpty).toBe(true);
    expect(flags.nodes.size).toBe(0);
  });

  it('markAll sets all dirty', () => {
    const dt = new DirtyTracker(mockProvider());
    dt.markAll();
    const flags = dt.flush();
    expect(flags.isEmpty).toBe(false);
    expect(flags.nodes.has('__all__')).toBe(true);
    expect(flags.viewport).toBe(true);
    expect(flags.selection).toBe(true);
  });

  it('flush resets flags', () => {
    const dt = new DirtyTracker(mockProvider());
    dt.markAll();
    dt.flush();
    const flags = dt.flush();
    expect(flags.isEmpty).toBe(true);
    expect(flags.nodes.size).toBe(0);
  });

  describe('hasPending', () => {
    it('is false on a fresh tracker', () => {
      const dt = new DirtyTracker(mockProvider());
      expect(dt.hasPending()).toBe(false);
    });

    it('is true after markAll and false again after flush', () => {
      const dt = new DirtyTracker(mockProvider());
      dt.markAll();
      expect(dt.hasPending()).toBe(true);
      dt.flush();
      expect(dt.hasPending()).toBe(false);
    });

    it('is true after markNode and false again after flush', () => {
      const dt = new DirtyTracker(mockProvider());
      dt.markNode('n1');
      expect(dt.hasPending()).toBe(true);
      dt.flush();
      expect(dt.hasPending()).toBe(false);
    });

    it('reflects a markAll fired AFTER a flush (error-recovery path)', () => {
      const dt = new DirtyTracker(mockProvider());
      dt.markAll();
      dt.flush();
      expect(dt.hasPending()).toBe(false);
      // Simulate LodSystem.update / error-recovery markAll happening after the
      // frame's flush — the tracker must report pending so the loop re-arms.
      dt.markAll();
      expect(dt.hasPending()).toBe(true);
    });
  });

  it('wakes geometry continuation without inventing a scene change or erasing a queued node', () => {
    const tracker = new DirtyTracker(mockProvider());
    tracker.markGeometryPending();
    expect(tracker.hasPending()).toBe(true);
    const pending = tracker.flush();
    expect(pending.isEmpty).toBe(false);
    expect(pending.geometryPending).toBe(true);
    expect(pending.nodes.size).toBe(0);
    expect(pending.nodeTouches.size).toBe(0);
    expect(tracker.hasPending()).toBe(false);
    expect(tracker.flush().isEmpty).toBe(true);

    tracker.markNode('real-change');
    tracker.markGeometryPending();
    const combined = tracker.flush();
    expect([...combined.nodes]).toEqual(['real-change']);
    expect(combined.nodeTouches.has('real-change')).toBe(false);
    expect(combined.geometryPending).toBe(true);
  });

  it('detects scene version change via poll', () => {
    let version = 0;
    const graph = createNodeChangesGraph(() => version);
    const provider = mockProvider({
      getGraph: () => graph as any,
    });
    const dt = new DirtyTracker(provider);
    dt.flush();
    version = 1;
    graph.changes.set('__all__', {
      touched: undefined,
      positionOnly: undefined,
    });
    dt.poll();
    const flags = dt.flush();
    expect(flags.nodes.has('__all__')).toBe(true);
  });

  it('markNode marks a specific node dirty', () => {
    const dt = new DirtyTracker(mockProvider());
    dt.markNode('node_1');
    const flags = dt.flush();
    expect(flags.isEmpty).toBe(false);
    expect(flags.nodes.has('node_1')).toBe(true);
    expect(flags.nodes.has('__all__')).toBe(false);
  });

  it('detects viewport change via poll', () => {
    let vp = { x: 0, y: 0, scale: 1 };
    const provider = mockProvider({
      getViewport: () => vp,
    });
    const dt = new DirtyTracker(provider);
    dt.flush();
    vp = { x: 10, y: 0, scale: 1 };
    dt.poll();
    const flags = dt.flush();
    expect(flags.viewport).toBe(true);
  });

  it('detects selection and hover changes between virtual layers of one instance', () => {
    const first: SceneTarget = {
      kind: 'instance-layer',
      instanceId: 'instance',
      layerPath: [componentLayerId('first')],
    };
    const second: SceneTarget = {
      kind: 'instance-layer',
      instanceId: 'instance',
      layerPath: [componentLayerId('second')],
    };
    let selection = targetSelection([first], first);
    const dt = new DirtyTracker(
      mockProvider({ getSelection: () => selection }),
    );
    dt.flush();

    selection = targetSelection([second], second);
    dt.poll();

    expect(dt.flush().selection).toBe(true);
  });

  it('does not dirty selection when identical members arrive in another order', () => {
    const first: SceneTarget = { kind: 'node', nodeId: 'first' };
    const second: SceneTarget = { kind: 'node', nodeId: 'second' };
    let selection = targetSelection([first, second]);
    const dt = new DirtyTracker(
      mockProvider({ getSelection: () => selection }),
    );
    dt.flush();

    selection = targetSelection([second, first]);
    dt.poll();

    expect(dt.flush().selection).toBe(false);
  });

  it('flags editing cursor changes without dirtying scene nodes', () => {
    let editing = {
      nodeId: 'node_1' as string | null,
      cursorPos: 0,
      selectionStart: null as number | null,
      selectionEnd: null as number | null,
    };
    const graph = mockProvider().getGraph();
    const provider = mockProvider({
      getGraph: () => graph,
      getEditingState: () => editing,
    });
    const dt = new DirtyTracker(provider);
    dt.flush();
    editing = { ...editing, cursorPos: 5 };
    dt.poll();
    const flags = dt.flush();
    expect(flags.editing).toBe(true);
    expect(flags.nodes.size).toBe(0);
  });

  it('dirties both editing nodes on a switch and preserves entry/exit invalidation', () => {
    let editing = {
      nodeId: 'first' as string | null,
      cursorPos: 1,
      selectionStart: null,
      selectionEnd: null,
    };
    const graph = mockProvider().getGraph();
    const tracker = new DirtyTracker(
      mockProvider({ getGraph: () => graph, getEditingState: () => editing }),
    );
    tracker.flush();
    for (const [nodeId, expected] of [
      ['second', ['first', 'second']],
      [null, ['second']],
      ['first', ['first']],
    ] as const) {
      editing = { ...editing, nodeId };
      tracker.poll();
      const dirty = tracker.flush();
      expect(dirty.editing).toBe(true);
      expect([...dirty.nodes].sort()).toEqual(expected);
    }
  });

  it('flags background when the canvas-background keyed override changes, and again when it clears', () => {
    const presence = makeKeyedPresence();
    const dt = new DirtyTracker(mockProvider(), presence);
    // Prime once so the theme snapshot settles (the first poll flags background
    // from the theme block regardless); this isolates the keyed-override signal.
    dt.poll();
    dt.flush();

    // A canvas-preference gesture writes the override to the local keyed slot.
    presence.setLocalKey('gesture/canvasBackground', {
      pattern: 'dots',
      color: '#111111',
    });
    dt.poll();
    expect(dt.flush().background).toBe(true);

    // No further change → background is not re-flagged.
    dt.poll();
    expect(dt.flush().background).toBe(false);

    // Releasing the gesture clears the slot → background is flagged again so the
    // renderer reverts to the committed background.
    presence.setLocalKey('gesture/canvasBackground', null);
    dt.poll();
    expect(dt.flush().background).toBe(true);
  });

  it('does not flag background from an unrelated keyed slot (e.g. AI preview)', () => {
    const presence = makeKeyedPresence();
    const dt = new DirtyTracker(mockProvider(), presence);
    dt.poll();
    dt.flush();

    presence.setLocalKey('plugin/preview/run-1', { ops: [] });
    dt.poll();
    expect(dt.flush().background).toBe(false);
  });

  it('does not flag editing when no editing active', () => {
    const provider = mockProvider();
    const dt = new DirtyTracker(provider);
    dt.flush();
    dt.poll();
    const flags = dt.flush();
    expect(flags.editing).toBe(false);
  });

  it('reports specific dirty node IDs instead of __all__ on property changes', () => {
    let version = 0;

    // Stable graph reference — DirtyTracker uses reference inequality on
    // getGraph() as a page-switch signal that forces __all__. Returning a
    // fresh object per call would mask the "specific-ids" path being tested.
    const graph = createNodeChangesGraph(() => version);

    const provider = mockProvider({ getGraph: () => graph as any });

    const dt = new DirtyTracker(provider);

    // Simulate a single node property change
    version = 1;
    graph.changes.set('node_1', {
      touched: undefined,
      positionOnly: undefined,
    });
    dt.poll();
    const flags = dt.flush();

    expect(flags.nodes.has('node_1')).toBe(true);
    expect(flags.nodes.has('__all__')).toBe(false);
    expect(flags.nodes.size).toBe(1);
  });

  it('reports __all__ on structural changes', () => {
    let version = 0;
    const graph = createNodeChangesGraph(() => version);

    const provider = mockProvider({
      getGraph: () => graph as any,
    });

    const dt = new DirtyTracker(provider);

    version = 1;
    graph.changes.set('__all__', {
      touched: undefined,
      positionOnly: undefined,
    });
    dt.poll();
    const flags = dt.flush();

    expect(flags.nodes.has('__all__')).toBe(true);
  });

  it('populates nodes, touches and precision from one coherent engine snapshot', () => {
    let version = 0;
    const graph = createNodeChangesGraph(() => version);
    const drain = vi.spyOn(graph, 'getRecentNodeChanges');
    const provider = mockProvider({ getGraph: () => graph as any });

    const dt = new DirtyTracker(provider);
    dt.flush();

    version = 1;
    graph.changes.set('node_1', {
      touched: new Set(['transform']),
      positionOnly: true,
    });
    dt.poll();
    const flags = dt.flush();

    expect(drain).toHaveBeenCalledTimes(1);
    expect(flags.nodes.has('node_1')).toBe(true);
    expect(flags.nodeTouches.get('node_1')).toEqual(new Set(['transform']));
    expect(flags.transformPositionOnly?.get('node_1')).toBe(true);
    drain.mockRestore();
  });

  it('unions nodeTouches across multiple polls before a flush', () => {
    let version = 0;
    const graph = createNodeChangesGraph(() => version);
    const provider = mockProvider({ getGraph: () => graph as any });

    const dt = new DirtyTracker(provider);
    dt.flush();

    version = 1;
    graph.changes.set('node_1', {
      touched: new Set(['transform']),
      positionOnly: undefined,
    });
    dt.poll();

    version = 2;
    graph.changes.set('node_1', {
      touched: new Set(['fills']),
      positionOnly: undefined,
    });
    dt.poll();

    const flags = dt.flush();
    expect(flags.nodeTouches.get('node_1')).toEqual(
      new Set(['transform', 'fills']),
    );
  });

  it('keeps a later width edit from being classified as position-only', () => {
    let version = 0;
    const graph = createNodeChangesGraph(() => version);
    const tracker = new DirtyTracker(
      mockProvider({ getGraph: () => graph as any }),
    );
    tracker.flush();

    version = 1;
    graph.changes.set('node_1', {
      touched: new Set(['transform']),
      positionOnly: true,
    });
    tracker.poll();
    version = 2;
    graph.changes.set('node_1', {
      touched: new Set(['transform']),
      positionOnly: false,
    });
    tracker.poll();

    expect(tracker.flush().transformPositionOnly?.get('node_1')).toBe(false);
  });

  it('does not populate nodeTouches for the __all__ sentinel (page switch)', () => {
    // Page switch discards the new graph's journal and keeps __all__ a full resync.
    let graphRef = createNodeChangesGraph(() => 1);
    graphRef.changes.set('node_1', {
      touched: new Set(['transform']),
      positionOnly: true,
    });
    const provider = mockProvider({ getGraph: () => graphRef as any });
    const dt = new DirtyTracker(provider);
    dt.flush();

    // Swap the graph reference to trigger the page-switch branch.
    graphRef = createNodeChangesGraph(() => 2);
    graphRef.changes.set('node_2', {
      touched: new Set(['fills']),
      positionOnly: undefined,
    });
    dt.poll();
    const flags = dt.flush();

    expect(flags.nodes.has('__all__')).toBe(true);
    expect(flags.nodeTouches.size).toBe(0);
    expect(flags.transformPositionOnly?.size).toBe(0);
  });
});

describe('DirtyTracker full update accumulation', () => {
  it.each(['full-first', 'full-last'] as const)(
    'retains %s across polls before one flush',
    (order) => {
      const graph = createStandaloneSceneGraph();
      const node = createTestNode('rect');
      graph.addNode(node);
      graph.getRecentNodeChanges();
      const tracker = new DirtyTracker(mockProvider({ getGraph: () => graph }));
      const full = () => graph.updateNode(node.id, { name: 'Renamed' });
      const narrow = () =>
        graph.updateComponent(node.id, 'transform', { x: 100 });
      (order === 'full-first' ? full : narrow)();
      tracker.poll();
      (order === 'full-first' ? narrow : full)();
      tracker.poll();
      const dirty = tracker.flush();
      expect(dirty.nodes.has(node.id)).toBe(true);
      expect(dirty.nodeTouches.has(node.id)).toBe(false);
      expect(dirty.transformPositionOnly?.has(node.id)).toBe(false);
      graph.updateComponent(node.id, 'transform', { y: 200 });
      tracker.poll();
      expect(tracker.flush().transformPositionOnly?.get(node.id)).toBe(true);
      graph.destroy();
    },
  );
});

describe('DirtyTracker rejected shadow precision', () => {
  it.each(['invalid-first', 'invalid-last'] as const)(
    'revokes an earlier polled XY witness with %s before one flush',
    (order) => {
      const doc = new Y.Doc();
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      const graph = new SceneGraph(doc, nodes, Symbol('rejected-shadow'));
      const a = createTestNode('rect');
      const b = createTestNode('rect');
      graph.addNode(a);
      graph.addNode(b);
      graph.getRecentNodeChanges();
      const tracker = new DirtyTracker(mockProvider({ getGraph: () => graph }));
      tracker.flush();
      try {
        nodes.get(b.id)!.set('transform:x', 17);
        tracker.poll();
        const version = graph.getVersion();
        const invalid = () =>
          nodes.get(a.id)!.set('transform:basis', { rotation: 0, skew: 90 });
        const width = () => nodes.get(b.id)!.set('transform:width', 231);
        expect(() =>
          doc.transact(() => {
            (order === 'invalid-first' ? invalid : width)();
            (order === 'invalid-first' ? width : invalid)();
          }),
        ).toThrow(SceneSchemaError);
        expect(graph.getVersion()).toBe(version);
        tracker.poll();
        expect(tracker.flush().transformPositionOnly?.get(b.id)).toBe(false);
        nodes.get(b.id)!.set('transform:y', 23);
        tracker.poll();
        expect(tracker.flush().transformPositionOnly?.get(b.id)).toBe(false);
      } finally {
        graph.destroy();
        doc.destroy();
      }
    },
  );
});

describe('DirtyTracker drained snapshot ownership', () => {
  function fixture(count = 1) {
    const graph = createStandaloneSceneGraph();
    let version = 0;
    const ids = new Set(Array.from({ length: count }, (_, i) => `node_${i}`));
    const touched = new Map(
      [...ids].map((id) => [id, new Set<keyof NodeComponents>(['transform'])]),
    );
    const positions = new Map([...ids].map((id) => [id, true]));
    const hierarchyOnly = new Set<string>();
    vi.spyOn(graph, 'getVersion').mockImplementation(() => version);
    vi.spyOn(graph, 'createChangeReader').mockImplementation(() => ({
      read: () =>
        new Map(
          [...ids].map((id) => [
            id,
            {
              touched: touched.get(id),
              positionOnly: positions.get(id),
              ...(hierarchyOnly.has(id) ? { hierarchyOnly: true } : {}),
            },
          ]),
        ),
      dispose: () => {},
    }));
    const tracker = new DirtyTracker(mockProvider({ getGraph: () => graph }));
    return {
      graph,
      tracker,
      ids,
      touched,
      positions,
      hierarchyOnly,
      poll() {
        version += 1;
        tracker.poll();
      },
    };
  }

  it('detaches borrowed engine changes before their owner mutates them', () => {
    const f = fixture();
    try {
      f.poll();
      f.ids.clear();
      f.touched.get('node_0')!.add('fills');
      f.touched.clear();
      f.positions.set('node_0', false);
      const flags = f.tracker.flush();
      expect([...flags.nodes]).toEqual(['node_0']);
      expect(flags.nodeTouches.get('node_0')).toEqual(new Set(['transform']));
      expect(flags.transformPositionOnly?.get('node_0')).toBe(true);
    } finally {
      f.graph.destroy();
    }
  });

  it('publishes every node and precision witness before a borrowed prefix iterator reenters', () => {
    const f = fixture(2);
    const snapshots: DirtyFlags[] = [];
    const keys = f.touched.get('node_0')!;
    const iterator = keys[Symbol.iterator].bind(keys);
    vi.spyOn(keys, Symbol.iterator).mockImplementation(() => {
      snapshots.push(f.tracker.flush());
      return iterator();
    });
    try {
      f.poll();
      expect(snapshots).toHaveLength(1);
      expect([...snapshots[0]!.nodes]).toEqual(['node_0', 'node_1']);
      expect([...snapshots[0]!.transformPositionOnly!]).toEqual([
        ['node_0', true],
        ['node_1', true],
      ]);
      expect(snapshots[0]!.nodeTouches.get('node_0')?.size).toBe(0);
    } finally {
      f.graph.destroy();
    }
  });

  it('detaches hierarchy-only membership before a borrowed iterator reenters', () => {
    const f = fixture(2);
    f.hierarchyOnly.add('node_0');
    const snapshots: DirtyFlags[] = [];
    const keys = f.touched.get('node_0')!;
    const iterator = keys[Symbol.iterator].bind(keys);
    vi.spyOn(keys, Symbol.iterator).mockImplementationOnce(() => {
      snapshots.push(f.tracker.flush());
      f.tracker.markNode('node_0');
      return iterator();
    });
    try {
      f.poll();
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0]!.hierarchyOnly).toEqual(new Set(['node_0']));
      expect(f.tracker.flush().hierarchyOnly?.has('node_0')).toBe(false);
      f.poll();
      const next = f.tracker.flush();
      snapshots[0]!.hierarchyOnly?.clear();
      expect(next.hierarchyOnly).toEqual(new Set(['node_0']));
    } finally {
      f.tracker.dispose();
      f.graph.destroy();
    }
  });

  it('retained snapshots and consumer mutations are isolated from later drains', () => {
    const f = fixture();
    try {
      f.poll();
      const first = f.tracker.flush();
      f.touched.get('node_0')!.add('fills');
      f.positions.set('node_0', false);
      f.poll();
      const second = f.tracker.flush();
      expect(first.nodeTouches.get('node_0')).toEqual(new Set(['transform']));
      expect(first.transformPositionOnly?.get('node_0')).toBe(true);
      first.nodes.add('consumer-only');
      first.nodeTouches.get('node_0')!.clear();
      first.nodeTouches.clear();
      first.transformPositionOnly?.clear();
      expect([...second.nodes]).toEqual(['node_0']);
      expect(second.nodeTouches.get('node_0')).toEqual(
        new Set(['transform', 'fills']),
      );
      expect(second.transformPositionOnly?.get('node_0')).toBe(false);
      f.poll();
      f.tracker.markAll();
      const full = f.tracker.flush();
      expect(full.nodes.has('__all__')).toBe(true);
      expect(full.nodeTouches.size).toBe(0);
      expect(full.transformPositionOnly?.size).toBe(0);
      expect(second.nodeTouches.get('node_0')).toEqual(
        new Set(['transform', 'fills']),
      );
      f.poll();
      expect(f.tracker.flush().nodeTouches.get('node_0')).toEqual(
        new Set(['transform', 'fills']),
      );
      expect(f.tracker.hasPending()).toBe(false);
    } finally {
      f.graph.destroy();
    }
  });

  it('keeps an editing node pending if a provider getter drains during poll', () => {
    const graph = createStandaloneSceneGraph();
    const snapshots: DirtyFlags[] = [];
    let active = false;
    let reads = 0;
    const editing = {
      get nodeId() {
        reads += 1;
        if (reads === 3) snapshots.push(tracker.flush());
        return 'editing-node';
      },
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    };
    const tracker = new DirtyTracker(
      mockProvider({
        getGraph: () => graph,
        getEditingState: () =>
          active
            ? editing
            : {
                nodeId: null,
                cursorPos: 0,
                selectionStart: null,
                selectionEnd: null,
              },
      }),
    );
    try {
      active = true;
      tracker.poll();
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0]!.nodes.size).toBe(0);
      expect(tracker.hasPending()).toBe(true);
      expect([...tracker.flush().nodes]).toEqual(['editing-node']);
      expect(snapshots[0]!.nodes.size).toBe(0);
    } finally {
      graph.destroy();
    }
  });

  it.each([false, true])(
    'keeps a drained touch snapshot detached from a suspended iterator (nested poll: %s)',
    (nested) => {
      const f = fixture();
      const snapshots: DirtyFlags[] = [];
      const keys = f.touched.get('node_0')!;
      const iterate = keys[Symbol.iterator].bind(keys);
      vi.spyOn(keys, Symbol.iterator).mockImplementation(() => {
        const iterator = iterate();
        const next = iterator.next.bind(iterator);
        let first = true;
        iterator.next = () => {
          if (first) {
            first = false;
            if (nested) {
              vi.mocked(f.graph.getVersion).mockReturnValueOnce(0);
              f.tracker.poll();
            }
            snapshots.push(f.tracker.flush());
          }
          return next();
        };
        return iterator;
      });
      try {
        f.poll();
        expect(snapshots).toHaveLength(1);
        expect([...snapshots[0]!.nodes]).toEqual(['node_0']);
        expect(snapshots[0]!.nodeTouches.get('node_0')?.size).toBe(0);
        expect(f.tracker.flush().nodeTouches.size).toBe(0);
        expect(snapshots[0]!.nodeTouches.get('node_0')?.size).toBe(0);
      } finally {
        f.graph.destroy();
      }
    },
  );

  it('does not copy set members again when draining already accumulated changes', () => {
    const f = fixture(400);
    const NativeSet = globalThis.Set;
    let copiedMembers = 0;
    try {
      vi.spyOn(f.graph, 'getVersion').mockImplementationOnce(() => {
        throw new Error('provider read failed');
      });
      expect(() => f.poll()).toThrow('provider read failed');
      f.poll();
      // Measure allocation work separately from wall time. Poll already owns
      // its accumulated changes; handing them to a frame must not clone them.
      globalThis.Set = new Proxy(NativeSet, {
        construct(target, args, newTarget) {
          if (args[0] instanceof NativeSet) copiedMembers += args[0].size;
          return Reflect.construct(target, args, newTarget);
        },
      });
      const flags = f.tracker.flush();
      expect(flags.nodes.size).toBe(400);
      expect(flags.nodeTouches.size).toBe(400);
      expect(copiedMembers).toBe(0);
    } finally {
      globalThis.Set = NativeSet;
      f.graph.destroy();
    }
  });
});

describe('DirtyTracker independent scene readers', () => {
  it('keeps hierarchy-only invalidation until a real write or explicit mark promotes it', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createTestNode('frame');
    graph.addNode(parent);
    let editingId: string | null = null;
    const tracker = new DirtyTracker(
      mockProvider({
        getGraph: () => graph,
        getEditingState: () => ({
          nodeId: editingId,
          cursorPos: 0,
          selectionStart: null,
          selectionEnd: null,
        }),
      }),
    );
    try {
      graph.addNode(createTestNode('rect'), parent.id);
      tracker.poll();
      const hierarchy = tracker.flush();
      expect(hierarchy.hierarchyOnly).toEqual(new Set([parent.id]));
      expect(hierarchy.nodeTouches.get(parent.id)).toEqual(
        new Set(['children']),
      );

      graph.addNode(createTestNode('rect'), parent.id);
      tracker.poll();
      graph.updateComponent(parent.id, 'transform', { width: 120 });
      tracker.poll();
      expect(tracker.flush().hierarchyOnly?.has(parent.id)).toBe(false);
      expect(hierarchy.hierarchyOnly).toEqual(new Set([parent.id]));

      graph.updateComponent(parent.id, 'appearance', { opacity: 0.5 });
      tracker.poll();
      graph.addNode(createTestNode('rect'), parent.id);
      tracker.poll();
      expect(tracker.flush().hierarchyOnly?.has(parent.id)).toBe(false);

      graph.addNode(createTestNode('rect'), parent.id);
      tracker.poll();
      tracker.markNode(parent.id);
      expect(tracker.flush().hierarchyOnly?.has(parent.id)).toBe(false);
      graph.addNode(createTestNode('rect'), parent.id);
      tracker.poll();
      tracker.markAll();
      expect(tracker.flush().hierarchyOnly?.size).toBe(0);

      graph.addNode(createTestNode('rect'), parent.id);
      editingId = parent.id;
      tracker.poll();
      expect(tracker.flush().hierarchyOnly?.has(parent.id)).toBe(false);
      graph.addNode(createTestNode('rect'), parent.id);
      editingId = null;
      tracker.poll();
      expect(tracker.flush().hierarchyOnly?.has(parent.id)).toBe(false);
    } finally {
      tracker.dispose();
      graph.destroy();
    }
  });

  it('preserves slower view updates and keeps delivery active after the other view closes', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('rect');
    graph.addNode(node);
    const provider = mockProvider({ getGraph: () => graph });
    const first = new DirtyTracker(provider);
    const second = new DirtyTracker(provider);
    try {
      graph.updateComponent(node.id, 'transform', { x: 12 });
      first.poll();
      expect(first.flush().transformPositionOnly?.get(node.id)).toBe(true);
      expect(graph.getRecentNodeChanges().size).toBe(0);
      graph.updateComponent(node.id, 'appearance', { opacity: 0.5 });
      first.poll();
      expect(first.flush().nodeTouches.get(node.id)).toEqual(
        new Set(['appearance']),
      );
      second.poll();
      const accumulated = second.flush();
      expect(accumulated.nodes).toEqual(new Set([node.id]));
      expect(accumulated.nodeTouches.get(node.id)).toEqual(
        new Set(['transform', 'appearance']),
      );
      expect(accumulated.transformPositionOnly?.get(node.id)).toBe(true);
      first.dispose();
      graph.updateComponent(node.id, 'transform', { y: 31 });
      second.poll();
      expect(second.flush().transformPositionOnly?.get(node.id)).toBe(true);
    } finally {
      first.dispose();
      second.dispose();
      graph.destroy();
    }
  });
});
