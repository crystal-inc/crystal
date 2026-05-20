/**
 * Multi-selection rendering: combined bbox + per-node outlines.
 *
 * Asserts that when `selectedIds.size >= 2`, SelectionRenderer draws a single
 * rect into the dedicated `combinedBoxGraphics` instance whose extent matches
 * `computeCombinedBounds(graph, ids)`. Per-node outlines (drawn into a
 * different Graphics) stay visible as lighter strokes.
 *
 * Pixi is mocked at module level via `pixiStub()` from `_pixiTestEnv.ts`.
 * Each fake Graphics records every `rect(x, y, w, h)` call, which is the only
 * surface this test needs to reason about.
 */
import { describe, it, expect, vi } from 'vitest';
import { pixiStub, type FakeGraphics } from './_pixiTestEnv';

vi.mock('pixi.js', () => pixiStub());

import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { WorldTransformCache } from '@repo/engine/geometry';
import type { SceneGraph } from '@repo/engine/scene';
import type { CanvasStateProvider } from '../../src/types';
import type { EngineContext } from '../../src/core/EnginePlugin';
import { SelectionRenderer } from '../../src/rendering/SelectionRenderer';

interface Setup {
  renderer: SelectionRenderer;
  graph: SceneGraph;
  combinedBoxGfx: FakeGraphics;
  boundaryGfx: FakeGraphics;
  handleGfx: FakeGraphics;
}

function makeProvider(graph: SceneGraph, selectedIds: Set<string>): CanvasStateProvider {
  const noop = () => {};
  return {
    getScene: () => ({ nodes: graph.getAllNodes(), rootIds: graph.getRootIds() }),
    getGraph: () => graph,
    getSelection: () => ({ selectedIds, hoveredId: null, dropTargetFrameId: null }),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move', pendingImage: null }),
    getTheme: () => ({
      theme: 'light',
      dotColor: 0,
      background: 0,
      primaryColor: 0x0066ff,
      selectionColor: 0x0066ff,
      backgroundPattern: 'dots',
      canvasColor: '#fff',
    }),
    getEditingPathId: () => null,
    getPages: () => [{ id: 'page-1', name: 'Page 1' }],
    getActivePageId: () => 'page-1',
    getLocks: () => ({ isEscapeLocked: () => false, isEnterLocked: () => false }),
    addNode: (n, p) => graph.addNode(n, p),
    removeNode: (id) => graph.removeNode(id),
    moveNode: (id, p, i) => graph.moveNode(id, p, i),
    reorderChildren: (p, o) => graph.reorderChildren(p, o),
    updateNode: (id, partial) => graph.updateNode(id, partial),
    updateComponent: (id, k, partial) => graph.updateComponent(id, k, partial),
    updateCollectionItem: (id, c, i, partial) => graph.updateCollectionItem(id, c, i, partial),
    insertCollectionItem: (id, c, item, i) => graph.insertCollectionItem(id, c, item, i),
    removeCollectionItem: (id, c, i) => graph.removeCollectionItem(id, c, i),
    toggleAutoLayoutOnSelection: vi.fn(),
    commit: (_label, fn) => { fn(); return Promise.resolve(); },
    commitEphemeral: (fn) => fn(),
    select: vi.fn(),
    deselect: vi.fn(),
    toggleSelect: vi.fn(),
    clearSelection: vi.fn(),
    setHovered: vi.fn(),
    setDropTargetFrame: vi.fn(),
    setViewport: vi.fn(),
    setActiveTool: vi.fn(),
    setActiveSubTool: vi.fn(),
    setPendingImage: vi.fn(),
    setCursor: vi.fn(),
    setActivePage: vi.fn(),
    setLock: vi.fn(),
    clearLock: vi.fn(),
    tryReleaseLock: vi.fn(),
    setEditingPathId: vi.fn(),
    createComponentFromSelection: vi.fn(),
    createInstance: vi.fn(() => null),
    removeComponent: vi.fn(),
    getEditingState: () => ({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
      cursorVisible: true,
    }),
    enterEditing: vi.fn(),
    exitEditing: vi.fn(),
    updateEditingCursor: vi.fn(),
    setCursorVisible: vi.fn(),
    subscribe: () => noop,
  };
}

function setup(selectedIds: string[]): Setup {
  const graph = createStandaloneSceneGraph();
  graph.addNode({ ...createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10 } }), id: 'a' });
  graph.addNode({ ...createNode('rect', { transform: { x: 100, y: 100, width: 10, height: 10 } }), id: 'b' });

  const provider = makeProvider(graph, new Set(selectedIds));

  const presence = {
    getLocalPresence: () => null,
    setLocalPresence: () => {},
    getRemotePresences: () => new Map(),
    subscribe: () => () => {},
    setLocalKey: () => {},
    setSharedKey: () => {},
    getKeyedPresences: () => new Map(),
    subscribeKeyed: () => () => {},
  };

  const ctx = {
    app: {} as unknown,
    canvas: {} as unknown,
    layers: { background: {}, content: {}, ui: { addChild: vi.fn() } } as unknown,
    state: provider,
    presence,
    keyboard: {} as unknown,
    dirtyTracker: { flush: vi.fn(), markAll: vi.fn(), markNode: vi.fn() },
    getPlugin: () => undefined,
    requestRender: vi.fn(),
    textEditing: null,
    worldTransformCache: new WorldTransformCache(),
  } as unknown as EngineContext;

  const renderer = new SelectionRenderer();
  renderer.init(ctx);

  // Internal Graphics fields — narrow back through the FakeGraphics shape so
  // assertions can read the recorded rect calls.
  const internal = renderer as unknown as {
    boundaryGraphics: FakeGraphics;
    combinedBoxGraphics: FakeGraphics;
    handleGraphics: FakeGraphics;
  };

  return {
    renderer,
    graph,
    combinedBoxGfx: internal.combinedBoxGraphics,
    boundaryGfx: internal.boundaryGraphics,
    handleGfx: internal.handleGraphics,
  };
}

const DIRTY_SELECTION = {
  isEmpty: false,
  nodes: new Set<string>(),
  viewport: false,
  selection: true,
  background: false,
  cursor: false,
  editing: false,
  variables: false,
  presence: false,
};

describe('SelectionRenderer multi-selection', () => {
  it('draws one combined bbox rect matching computeCombinedBounds when selectedIds.size >= 2', () => {
    const { renderer, combinedBoxGfx } = setup(['a', 'b']);
    renderer.update(DIRTY_SELECTION);
    expect(combinedBoxGfx.rects).toEqual([{ x: 0, y: 0, w: 110, h: 110 }]);
  });

  it('does not draw the combined bbox for a single-node selection', () => {
    const { renderer, combinedBoxGfx } = setup(['a']);
    renderer.update(DIRTY_SELECTION);
    expect(combinedBoxGfx.rects).toEqual([]);
  });

  it('does not draw the combined bbox when nothing is selected', () => {
    const { renderer, combinedBoxGfx } = setup([]);
    renderer.update(DIRTY_SELECTION);
    expect(combinedBoxGfx.rects).toEqual([]);
  });

  it('draws transform handles for the multi-selection bbox', () => {
    // Eight handles: 4 corners + 4 edge midpoints. Each handle is drawn via a
    // rect call into handleGraphics; we just count them.
    const { renderer, handleGfx } = setup(['a', 'b']);
    renderer.update(DIRTY_SELECTION);
    expect(handleGfx.rects).toHaveLength(8);
  });

  it('still draws per-node outlines into boundaryGraphics for multi-selection', () => {
    // Per-node outlines use moveTo / lineTo / closePath (not rect), so we
    // check that closePath fired once per selected node.
    const { renderer, boundaryGfx } = setup(['a', 'b']);
    renderer.update(DIRTY_SELECTION);
    expect(boundaryGfx.closePath).toHaveBeenCalledTimes(2);
  });
});
