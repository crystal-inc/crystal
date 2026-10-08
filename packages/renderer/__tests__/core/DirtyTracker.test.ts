// packages/renderer/__tests__/core/DirtyTracker.test.ts
import { describe, it, expect, vi } from 'vitest';
import { DEFAULT_TEXT_CREATION_PROPERTIES } from '@repo/engine/nodes';
import { componentLayerId, type SceneTarget } from '@repo/engine/scene';
import { DirtyTracker } from '../../src/core/DirtyTracker';
import type { CanvasStateProvider } from '../../src/types';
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

function mockProvider(
  overrides: Partial<CanvasStateProvider> = {},
): CanvasStateProvider {
  return {
    getScene: () => ({ nodes: new Map(), rootIds: [] }),
    isEditable: () => true,
    getGraph: () =>
      ({
        getVersion: () => 0,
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
      isEditable: () => true,
      getGraph: () =>
        ({
          getVersion: () => version,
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

  it('detects a primary-target change when the selected target set is unchanged', () => {
    const first: SceneTarget = { kind: 'node', nodeId: 'first' };
    const second: SceneTarget = { kind: 'node', nodeId: 'second' };
    let selection = targetSelection([first, second]);
    const dt = new DirtyTracker(
      mockProvider({ getSelection: () => selection }),
    );
    dt.flush();

    selection = targetSelection([second, first]);
    dt.poll();

    expect(dt.flush().selection).toBe(true);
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
      isEditable: () => true,
      getGraph: () =>
        ({
          getVersion: () => version,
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
      getRecentChangedNodeIds: () => new Set<string>(),
    };
    dt.poll();
    const flags = dt.flush();

    expect(flags.nodes.has('__all__')).toBe(true);
    expect(flags.nodeTouches.size).toBe(0);
  });
});
