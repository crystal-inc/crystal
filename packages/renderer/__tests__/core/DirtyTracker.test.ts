// packages/renderer/__tests__/core/DirtyTracker.test.ts
import { describe, it, expect, vi } from 'vitest';
import { DirtyTracker } from '../../src/core/DirtyTracker';
import type { CanvasStateProvider } from '../../src/types';

function mockProvider(overrides: Partial<CanvasStateProvider> = {}): CanvasStateProvider {
  return {
    getScene: () => ({ nodes: new Map(), rootIds: [] }),
    getGraph: () => ({ getVersion: () => 0, getRecentChangedNodeIds: () => new Set<string>() }) as any,
    getSelection: () => ({ selectedIds: new Set(), hoveredId: null, dropTargetFrameId: null }),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' } satisfies ReturnType<CanvasStateProvider['getActiveTool']>),
    getTheme: () => ({ theme: 'light' as const, dotColor: 0xcccccc, background: 0xf5f5f5, primaryColor: 0x4f6ef7, selectionColor: 0x4f6ef7, backgroundPattern: 'dots' as const, canvasColor: '#f5f5f5' }),
    getLocks: () => ({ isEscapeLocked: () => false, isEnterLocked: () => false }),
    getPages: () => [{ id: 'page_1', name: 'Page 1' }],
    getActivePageId: () => 'page_1',
    subscribe: () => () => {},
    addNode: vi.fn(), removeNode: vi.fn(), moveNode: vi.fn(),
    reorderChildren: vi.fn(), updateNode: vi.fn(), updateComponent: vi.fn(),
    updateCollectionItem: vi.fn(), insertCollectionItem: vi.fn(), removeCollectionItem: vi.fn(),
    toggleAutoLayoutOnSelection: vi.fn(),
    commit: (_label: string, fn: () => void) => Promise.resolve(fn()),
    commitEphemeral: (fn: () => void) => fn(),
    select: vi.fn(), deselect: vi.fn(), toggleSelect: vi.fn(),
    clearSelection: vi.fn(), setHovered: vi.fn(), setDropTargetFrame: vi.fn(),
    setViewport: vi.fn(), setActiveTool: vi.fn(), setActiveSubTool: vi.fn(),
    setCursor: vi.fn(),
    setActivePage: vi.fn(),
    setLock: vi.fn(), clearLock: vi.fn(), tryReleaseLock: vi.fn(),
    getEditingPathId: () => null,
    setEditingPathId: vi.fn(),
    getEditingState: () => ({ nodeId: null, cursorPos: 0, selectionStart: null, selectionEnd: null }),
    enterEditing: vi.fn(), exitEditing: vi.fn(), updateEditingCursor: vi.fn(),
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

  it('detects scene version change via poll', () => {
    let version = 0;
    const changedIds = new Set<string>();
    const provider = mockProvider({
      getGraph: () => ({
        getVersion: () => version,
        getRecentChangedNodeIds: () => {
          const result = new Set(changedIds);
          changedIds.clear();
          return result;
        },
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

  it('detects screen dimension change via poll', () => {
    const screen = { width: 800, height: 600 };
    const app = { screen } as any;
    const dt = new DirtyTracker(mockProvider(), app);
    dt.flush();
    screen.width = 1024;
    dt.poll();
    const flags = dt.flush();
    expect(flags.viewport).toBe(true);
  });

  it('does not flag viewport when screen dimensions unchanged', () => {
    const screen = { width: 800, height: 600 };
    const app = { screen } as any;
    const dt = new DirtyTracker(mockProvider(), app);
    dt.flush();
    dt.poll();
    const flags = dt.flush();
    expect(flags.viewport).toBe(false);
  });

  it('detects selectionColor change via poll (drives AI-mode purple selection redraw)', () => {
    let selectionColor = 0x4f6ef7;
    const provider = mockProvider({
      getTheme: () => ({
        theme: 'light' as const,
        dotColor: 0xcccccc,
        background: 0xf5f5f5,
        primaryColor: 0x4f6ef7,
        selectionColor,
        backgroundPattern: 'dots' as const,
        canvasColor: '#f5f5f5',
      }),
    });
    const dt = new DirtyTracker(provider);
    dt.flush();
    // Same selection set, only the selection color flips (AI mode → purple).
    selectionColor = 0x6366f1;
    dt.poll();
    const flags = dt.flush();
    // SelectionRenderer.shouldUpdate keys on `background`, so it must be set.
    expect(flags.background).toBe(true);
  });

  it('detects editing cursor change via poll', () => {
    let editing = { nodeId: 'node_1' as string | null, cursorPos: 0, selectionStart: null as number | null, selectionEnd: null as number | null };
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
      getGraph: () => ({
        getVersion: () => version,
        getRecentChangedNodeIds: () => {
          const result = new Set(changedIds);
          changedIds.clear();
          return result;
        },
      }) as any,
    });

    const dt = new DirtyTracker(provider);

    version = 1;
    changedIds.add('__all__');
    dt.poll();
    const flags = dt.flush();

    expect(flags.nodes.has('__all__')).toBe(true);
  });
});
