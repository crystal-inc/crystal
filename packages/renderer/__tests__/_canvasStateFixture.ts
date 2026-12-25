import { vi } from 'vitest';
import { DEFAULT_TEXT_CREATION_PROPERTIES } from '@repo/engine/nodes';
import type { CanvasStateProvider } from '../src/types';
import { emptyComponentIndex, nodeSelection } from './_sceneSelection';
import { createNodeChangesGraph } from './_nodeChanges';

/** Shared interface defaults; each scenario supplies its graph, actions and observers. */
export function canvasStateFixture(
  overrides: Partial<CanvasStateProvider> = {},
): CanvasStateProvider {
  return {
    isEditable: () => true,
    getScene: () => ({ nodes: new Map(), rootIds: [] }),
    getGraph: () => createNodeChangesGraph() as any,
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
    nudgeSelection: vi.fn(),
    commit: async () => undefined,
    commitWithHistoryReceipt: async () => ({
      amend: () => {},
      withdraw: async () => false,
    }),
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
    tryReleaseLocks: vi.fn(),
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
