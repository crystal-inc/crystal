// packages/renderer/__tests__/core/DirtyTracker.test.ts
import { describe, it, expect, vi } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph, SceneSchemaError } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import {
  DEFAULT_TEXT_CREATION_PROPERTIES,
  type NodeComponents,
} from '@repo/engine/nodes';
import { componentLayerId, type SceneTarget } from '@repo/engine/scene';
import { DirtyTracker } from '../../src/core/DirtyTracker';
import type { CanvasStateProvider, DirtyFlags } from '../../src/types';
import type {
  GesturePresence,
  KeyedPresence,
  PresenceProvider,
} from '../../src/core/PresenceProvider';
import {
  emptyComponentIndex,
  nodeSelection,
  targetSelection,
} from '../_sceneSelection';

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

/** Project the existing independently-controlled fixture streams into one journal. */
function fixtureNodeChanges(graph: {
  getRecentChangedNodeIds(): ReadonlySet<string>;
  getRecentTouchedComponents(): ReadonlyMap<string, ReadonlySet<string>>;
  getRecentTransformPositionOnly?(): ReadonlyMap<string, boolean>;
}) {
  const touched = graph.getRecentTouchedComponents();
  const positions = graph.getRecentTransformPositionOnly?.();
  return new Map(
    [...graph.getRecentChangedNodeIds()].map((id) => [
      id,
      {
        touched: touched.get(id),
        positionOnly: positions?.get(id),
      },
    ]),
  );
}

function mockProvider(
  overrides: Partial<CanvasStateProvider> = {},
): CanvasStateProvider {
  return {
    getScene: () => ({ nodes: new Map(), rootIds: [] }),
    getGraph: () =>
      ({
        getVersion: () => 0,
        getRecentNodeChanges() {
          return fixtureNodeChanges(this);
        },
        getRecentChangedNodeIds: () => new Set<string>(),
        getRecentTouchedComponents: () => new Map(),
      }) as any,
    getComponentIndex: () => emptyComponentIndex,
    getSelection: () => nodeSelection(),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getActiveTool: () =>
      ({ activeTool: 'move', activeSubTool: 'move' }) satisfies ReturnType<
        CanvasStateProvider['getActiveTool']
      >,
    getTheme: () => ({
      theme: 'light' as const,
      dotColor: 0xcccccc,
      background: 0xf5f5f5,
      selectionColor: 0x4f6ef7,
      backgroundPattern: 'dots' as const,
      canvasColor: '#f5f5f5',
    }),
    getLocks: () => ({
      isEscapeLocked: () => false,
      isEnterLocked: () => false,
    }),
    getPages: () => [{ id: 'page_1', name: 'Page 1' }],
    getActivePageId: () => 'page_1',
    subscribe: () => () => {},
    addNode: vi.fn(),
    removeNode: vi.fn(),
    moveNode: vi.fn(),
    reorderChildren: vi.fn(),
    updateNode: vi.fn(),
    updateComponent: vi.fn(),
    updateCollectionItem: vi.fn(),
    insertCollectionItem: vi.fn(),
    removeCollectionItem: vi.fn(),
    toggleAutoLayoutOnSelection: vi.fn(),
    commit: async () => undefined,
    commitWithHistoryReceipt: async () => ({ amend: () => {} }),
    commitEditIntents: async () => undefined,
    commitEphemeral: (fn: () => void) => fn(),
    select: vi.fn(),
    deselect: vi.fn(),
    toggleSelect: vi.fn(),
    clearSelection: vi.fn(),
    setHovered: vi.fn(),
    setDropTargetFrame: vi.fn(),
    setViewport: vi.fn(),
    setActiveTool: vi.fn(),
    setActiveSubTool: vi.fn(),
    setCursor: vi.fn(),
    setActivePage: vi.fn(),
    setLock: vi.fn(),
    clearLock: vi.fn(),
    tryReleaseLock: vi.fn(),
    getEditingPathId: () => null,
    setEditingPathId: vi.fn(),
    getEditingState: () => ({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    }),
    getCreationProperties: ((type) =>
      type === 'text'
        ? DEFAULT_TEXT_CREATION_PROPERTIES
        : null) as CanvasStateProvider['getCreationProperties'],
    enterEditing: vi.fn(),
    exitEditing: vi.fn(),
    updateEditingCursor: vi.fn(),
    createComponentFromSelection: vi.fn(),
    createInstance: vi.fn().mockReturnValue(null),
    removeComponent: vi.fn(),
    ...overrides,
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

  it('detects scene version change via poll', () => {
    let version = 0;
    const changedIds = new Set<string>();
    const provider = mockProvider({
      getGraph: () =>
        ({
          getVersion: () => version,
          getRecentNodeChanges() {
            return fixtureNodeChanges(this);
          },
          getRecentChangedNodeIds: () => {
            const result = new Set(changedIds);
            changedIds.clear();
            return result;
          },
          getRecentTouchedComponents: () => new Map(),
        }) as any,
    });
    const dt = new DirtyTracker(provider);
    dt.flush();
    version = 1;
    changedIds.add('__all__');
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

  it('detects editing cursor change via poll', () => {
    let editing = {
      nodeId: 'node_1' as string | null,
      cursorPos: 0,
      selectionStart: null as number | null,
      selectionEnd: null as number | null,
    };
    const provider = mockProvider({
      getEditingState: () => editing,
    });
    const dt = new DirtyTracker(provider);
    dt.flush();
    editing = { ...editing, cursorPos: 5 };
    dt.poll();
    const flags = dt.flush();
    expect(flags.editing).toBe(true);
    expect(flags.nodes.has('node_1')).toBe(true);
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
    const changedIds = new Set<string>();

    // Stable graph reference — DirtyTracker uses reference inequality on
    // getGraph() as a page-switch signal that forces __all__. Returning a
    // fresh object per call would mask the "specific-ids" path being tested.
    const graph = {
      getVersion: () => version,
      getRecentNodeChanges() {
        return fixtureNodeChanges(this);
      },
      getRecentChangedNodeIds: () => {
        const result = new Set(changedIds);
        changedIds.clear();
        return result;
      },
      getRecentTouchedComponents: () => new Map(),
    };

    const provider = mockProvider({ getGraph: () => graph as any });

    const dt = new DirtyTracker(provider);

    // Simulate a single node property change
    version = 1;
    changedIds.add('node_1');
    dt.poll();
    const flags = dt.flush();

    expect(flags.nodes.has('node_1')).toBe(true);
    expect(flags.nodes.has('__all__')).toBe(false);
    expect(flags.nodes.size).toBe(1);
  });

  it('reports __all__ on structural changes', () => {
    let version = 0;
    const changedIds = new Set<string>();

    const provider = mockProvider({
      getGraph: () =>
        ({
          getVersion: () => version,
          getRecentNodeChanges() {
            return fixtureNodeChanges(this);
          },
          getRecentChangedNodeIds: () => {
            const result = new Set(changedIds);
            changedIds.clear();
            return result;
          },
          getRecentTouchedComponents: () => new Map(),
        }) as any,
    });

    const dt = new DirtyTracker(provider);

    version = 1;
    changedIds.add('__all__');
    dt.poll();
    const flags = dt.flush();

    expect(flags.nodes.has('__all__')).toBe(true);
  });

  it('populates nodeTouches from the engine, draining touched BEFORE ids', () => {
    let version = 0;
    const changedIds = new Set<string>();
    const touched = new Map<string, Set<string>>();
    const callOrder: string[] = [];

    // Stable graph reference (avoid the page-switch __all__ path). The touched
    // getter records its call order; the ids getter clears `touched` to mirror
    // the engine's lockstep side effect. If DirtyTracker called ids first,
    // the touched map would already be empty by the time it reads it.
    const graph = {
      getVersion: () => version,
      getRecentTouchedComponents: () => {
        callOrder.push('touched');
        const out = new Map(touched);
        touched.clear();
        return out;
      },
      getRecentNodeChanges() {
        return fixtureNodeChanges(this);
      },
      getRecentChangedNodeIds: () => {
        callOrder.push('ids');
        const out = new Set(changedIds);
        changedIds.clear();
        // Engine side effect: draining ids clears the touched accumulator.
        touched.clear();
        return out;
      },
    };
    const provider = mockProvider({ getGraph: () => graph as any });

    const dt = new DirtyTracker(provider);
    dt.flush();

    version = 1;
    changedIds.add('node_1');
    touched.set('node_1', new Set(['transform']));
    dt.poll();
    const flags = dt.flush();

    expect(callOrder).toEqual(['touched', 'ids']);
    expect(flags.nodes.has('node_1')).toBe(true);
    expect(flags.nodeTouches.get('node_1')).toEqual(new Set(['transform']));
  });

  it('unions nodeTouches across multiple polls before a flush', () => {
    let version = 0;
    const changedIds = new Set<string>();
    const touched = new Map<string, Set<string>>();
    const graph = {
      getVersion: () => version,
      getRecentTouchedComponents: () => {
        const out = new Map(touched);
        touched.clear();
        return out;
      },
      getRecentNodeChanges() {
        return fixtureNodeChanges(this);
      },
      getRecentChangedNodeIds: () => {
        const out = new Set(changedIds);
        changedIds.clear();
        touched.clear();
        return out;
      },
    };
    const provider = mockProvider({ getGraph: () => graph as any });

    const dt = new DirtyTracker(provider);
    dt.flush();

    version = 1;
    changedIds.add('node_1');
    touched.set('node_1', new Set(['transform']));
    dt.poll();

    version = 2;
    changedIds.add('node_1');
    touched.set('node_1', new Set(['fills']));
    dt.poll();

    const flags = dt.flush();
    expect(flags.nodeTouches.get('node_1')).toEqual(
      new Set(['transform', 'fills']),
    );
  });

  it('keeps a later width edit from being classified as position-only', () => {
    let version = 0;
    const changed = new Set<string>();
    const positionOnly = new Map<string, boolean>();
    const graph = {
      getVersion: () => version,
      getRecentTouchedComponents: () =>
        new Map([['node_1', new Set(['transform'])]]),
      getRecentTransformPositionOnly: () => {
        const out = new Map(positionOnly);
        positionOnly.clear();
        return out;
      },
      getRecentNodeChanges() {
        return fixtureNodeChanges(this);
      },
      getRecentChangedNodeIds: () => {
        const out = new Set(changed);
        changed.clear();
        return out;
      },
    };
    const tracker = new DirtyTracker(
      mockProvider({ getGraph: () => graph as any }),
    );
    tracker.flush();

    version = 1;
    changed.add('node_1');
    positionOnly.set('node_1', true);
    tracker.poll();
    version = 2;
    changed.add('node_1');
    positionOnly.set('node_1', false);
    tracker.poll();

    expect(tracker.flush().transformPositionOnly?.get('node_1')).toBe(false);
  });

  it('does not populate nodeTouches for the __all__ sentinel (page switch)', () => {
    // Page switch = fresh graph reference → __all__. Even if the new graph's
    // touched getter would return entries, the page-switch path discards them
    // and __all__ stays a full resync.
    let graphRef = {
      getVersion: () => 1,
      getRecentTouchedComponents: () =>
        new Map([['node_1', new Set(['transform'])]]),
      getRecentNodeChanges() {
        return fixtureNodeChanges(this);
      },
      getRecentChangedNodeIds: () => new Set<string>(),
    };
    const provider = mockProvider({ getGraph: () => graphRef as any });
    const dt = new DirtyTracker(provider);
    dt.flush();

    // Swap the graph reference to trigger the page-switch branch.
    graphRef = {
      getVersion: () => 2,
      getRecentTouchedComponents: () =>
        new Map([['node_2', new Set(['fills'])]]),
      getRecentNodeChanges() {
        return fixtureNodeChanges(this);
      },
      getRecentChangedNodeIds: () => new Set<string>(),
    };
    dt.poll();
    const flags = dt.flush();

    expect(flags.nodes.has('__all__')).toBe(true);
    expect(flags.nodeTouches.size).toBe(0);
  });
});

describe('DirtyTracker full update accumulation', () => {
  it.each(['full-first', 'full-last'] as const)(
    'retains %s across polls before one flush',
    (order) => {
      const graph = createStandaloneSceneGraph();
      const node = createTestNode('rect');
      graph.addNode(node);
      graph.getRecentChangedNodeIds();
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
      graph.getRecentChangedNodeIds();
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
    vi.spyOn(graph, 'getVersion').mockImplementation(() => version);
    vi.spyOn(graph, 'getRecentNodeChanges').mockImplementation(
      () =>
        new Map(
          [...ids].map((id) => [
            id,
            { touched: touched.get(id), positionOnly: positions.get(id) },
          ]),
        ),
    );
    const tracker = new DirtyTracker(mockProvider({ getGraph: () => graph }));
    return {
      graph,
      tracker,
      ids,
      touched,
      positions,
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
