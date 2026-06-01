/**
 * Regression: switching the active page must swap the canvas content so only
 * the active page's shapes are visible.
 *
 * `NodeSyncRenderer` reads scene structure *through* `context.localScene`
 * (`getMergedChildEntries` → `localScene.getEffectiveChildEntries`). The
 * overlay is bound to one `SceneGraph` at a time; on page switch the active
 * graph reference changes, so `CanvasEngine.renderFrame` re-points the overlay
 * via `localScene.rebind(getGraph())` before each frame. These tests mirror
 * that frame loop (`advanceFrame` = rebind + full sync) and pin:
 *
 *  1. Clean swap — switching to page B shows only B's shapes.
 *  2. No merge — a node created on page B (targeted sync) after the switch
 *     does not accumulate alongside page A's stale shapes.
 *
 * Before the rebind fix the overlay stayed bound to page A's graph, so syncAll
 * kept resolving page A's roots/nodes while targeted syncs pulled page B's real
 * nodes — exactly the "old content + new empty frames" merge users reported.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('pixi.js', () => {
  class Container {
    children: Container[] = [];
    parent: Container | null = null;
    destroyed = false;
    interactive = false;
    cursor = 'default';
    addChild(child: Container): void {
      if (child.parent === this) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) this.children.splice(idx, 1);
        this.children.push(child);
        return;
      }
      if (child.parent) child.parent.removeChild(child);
      child.parent = this;
      this.children.push(child);
    }
    removeChild(child: Container): void {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      if (child.parent === this) child.parent = null;
    }
    setChildIndex(child: Container, index: number): void {
      const current = this.children.indexOf(child);
      if (current < 0) return;
      this.children.splice(current, 1);
      this.children.splice(Math.max(0, Math.min(index, this.children.length)), 0, child);
    }
    destroy(_opts?: { children?: boolean }): void {
      if (this.destroyed) return;
      this.destroyed = true;
      const kids = [...this.children];
      for (const k of kids) k.destroy({ children: true });
      this.children.length = 0;
      if (this.parent) this.parent.removeChild(this);
    }
  }
  return { Container };
});

import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { NodeSyncRenderer } from '../../src/rendering/NodeSyncRenderer';
import type { CanvasStateProvider, DirtyFlags } from '../../src/types';
import type { EngineContext } from '../../src/core/EnginePlugin';
import {
  FakeContainer,
  FakePresenceProvider,
  createFakeShapeFactory,
  makeRect,
} from './invariants/_rendererArbitraries';

function emptyDirty(): DirtyFlags {
  return {
    isEmpty: true,
    nodes: new Set<string>(),
    nodeTouches: new Map(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    variables: false,
    presence: false,
  };
}

/** Two-page world. `current` is what the provider resolves imperatively each frame. */
function twoPageHarness() {
  const graphA = createStandaloneSceneGraph();
  const graphB = createStandaloneSceneGraph();
  graphA.addNode(makeRect('a1'), null);
  graphA.addNode(makeRect('a2'), null);
  graphB.addNode(makeRect('b1'), null);

  const current = { pageId: 'page-A' as string, graph: graphA as SceneGraph };

  const content = new FakeContainer();

  const provider = {
    getScene: () => ({ nodes: current.graph.getAllNodes(), rootIds: current.graph.getRootIds() }),
    getGraph: () => current.graph,
    getActivePageId: () => current.pageId,
    getSelection: () => ({ selectedIds: new Set<string>(), hoveredId: null, dropTargetFrameId: null }),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
    getTheme: () => ({ theme: 'light', dotColor: 0, background: 0, primaryColor: 0, selectionColor: 0, backgroundPattern: 'dots' as const, canvasColor: '#fff' }),
    getEditingPathId: () => null,
    getPages: () => [{ id: 'page-A', name: 'A' }, { id: 'page-B', name: 'B' }],
    getLocks: () => ({ isEscapeLocked: () => false, isEnterLocked: () => false }),
    getEditingState: () => ({ nodeId: null, cursorPos: 0, selectionStart: null, selectionEnd: null }),
  } as unknown as CanvasStateProvider;

  const localScene = new LocalScene(graphA);

  const context = {
    app: {} as never,
    canvas: {} as never,
    layers: { background: new FakeContainer(), content, ui: new FakeContainer() },
    state: provider,
    presence: new FakePresenceProvider(),
    keyboard: {} as never,
    dirtyTracker: { flush: () => emptyDirty(), markAll: () => {}, markNode: () => {} },
    getPlugin: () => undefined,
    requestRender: () => {},
    textEditing: null,
    worldTransformCache: {} as never,
    localScene,
  } as unknown as EngineContext;

  const renderer = new NodeSyncRenderer(createFakeShapeFactory() as never);
  renderer.init(context);

  /** Mirror CanvasEngine.renderFrame: rebind overlay to the active graph, then full sync. */
  function advanceFrame(): void {
    localScene.rebind(current.graph);
    renderer.update({ ...emptyDirty(), nodes: new Set(['__all__']) });
  }

  /** Mirror a targeted (non-__all__) sync pass for specific dirty ids. */
  function syncTargeted(...ids: string[]): void {
    localScene.rebind(current.graph);
    renderer.update({ ...emptyDirty(), nodes: new Set(ids) });
  }

  function attachedContainers(): FakeContainer[] {
    return content.children.filter((c) => !c.destroyed);
  }

  return { renderer, content, current, graphA, graphB, advanceFrame, syncTargeted, attachedContainers };
}

describe('NodeSyncRenderer page switching', () => {
  it('shows only the active page after a switch (no stale page A shapes)', () => {
    const { renderer, current, graphB, advanceFrame, attachedContainers } = twoPageHarness();
    advanceFrame();

    expect(renderer.getShape('a1')).toBeDefined();
    expect(renderer.getShape('a2')).toBeDefined();
    expect(renderer.getShape('b1')).toBeUndefined();
    expect(attachedContainers().length).toBe(1);

    current.pageId = 'page-B';
    current.graph = graphB;
    advanceFrame();

    expect(renderer.getShape('b1')).toBeDefined();
    expect(renderer.getShape('a1')).toBeUndefined();
    expect(renderer.getShape('a2')).toBeUndefined();
    expect(attachedContainers().length).toBe(1);
  });

  it('does not merge: a node added to page B after the switch does not coexist with page A shapes', () => {
    const { renderer, current, graphB, advanceFrame, syncTargeted } = twoPageHarness();
    advanceFrame();

    // Switch to B, then a node is created on B (targeted dirty sync — the path
    // that previously pulled real graph B nodes while syncAll still showed A).
    current.pageId = 'page-B';
    current.graph = graphB;
    advanceFrame();

    graphB.addNode(makeRect('b2'), null);
    syncTargeted('b2');

    expect(renderer.getShape('b1')).toBeDefined();
    expect(renderer.getShape('b2')).toBeDefined();
    // No page A leftovers merged in.
    expect(renderer.getShape('a1')).toBeUndefined();
    expect(renderer.getShape('a2')).toBeUndefined();
  });
});
