/**
 * Unit tests for `HoverRenderer` — the dimmed-outline hover indicator.
 *
 * The renderer mirrors `SelectionRenderer`'s single-selection geometry so the
 * two visuals align pixel-for-pixel. These tests cover the skip-conditions
 * (no hover, hovered ∈ selection, wrong active tool) and the label-tint
 * handoff to `NodeSyncRenderer` when hover moves between shapes.
 *
 * PixiJS is mocked minimally — `Container` is a structural stub and
 * `Graphics` exposes a `_drawn` flag toggled by `clear()`/`stroke()` so tests
 * can assert "did an outline get drawn?" without a real renderer.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('pixi.js', () => {
  class Container {
    interactive = false;
    children: unknown[] = [];
    addChild(c: unknown): void { this.children.push(c); }
    destroy(): void {}
  }
  class Graphics {
    _drawn = false;
    clear(): this { this._drawn = false; return this; }
    moveTo(): this { return this; }
    lineTo(): this { return this; }
    closePath(): this { return this; }
    stroke(): this { this._drawn = true; return this; }
    rect(): this { return this; }
    fill(): this { return this; }
    destroy(): void {}
  }
  return { Container, Graphics };
});

import { HoverRenderer } from '../../src/rendering/HoverRenderer';
import type { DirtyFlags } from '../../src/types';
import type { EngineContext } from '../../src/core/EnginePlugin';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { WorldTransformCache } from '@repo/engine/geometry';

interface FakeShape {
  setLabelHovered: ReturnType<typeof vi.fn>;
  getLabel: () => { visible: boolean; width: number } | null;
}

function makeShape(): FakeShape {
  return {
    setLabelHovered: vi.fn(),
    getLabel: () => ({ visible: true, width: 30 }),
  };
}

interface SelectionState {
  selectedIds: Set<string>;
  hoveredId: string | null;
  dropTargetFrameId: string | null;
}

interface TestContext {
  ctx: EngineContext;
  selection: SelectionState;
  setActiveTool: (tool: string) => void;
  shapes: Map<string, FakeShape>;
  uiLayer: { children: unknown[] };
}

function makeContext(graph: ReturnType<typeof createStandaloneSceneGraph>): TestContext {
  const selection: SelectionState = {
    selectedIds: new Set<string>(),
    hoveredId: null,
    dropTargetFrameId: null,
  };
  let activeTool = 'move';
  const shapes = new Map<string, FakeShape>();
  const uiLayer = { children: [] as unknown[], addChild(c: unknown) { this.children.push(c); } };

  const nodeSyncPlugin = {
    getShape(id: string): FakeShape | undefined { return shapes.get(id); },
  };

  const ctx = {
    layers: { ui: uiLayer },
    state: {
      getGraph: () => graph,
      getSelection: () => selection,
      getActiveTool: () => ({ activeTool, activeSubTool: '' }),
      getTheme: () => ({ selectionColor: 0x0d99ff }),
      getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    },
    presence: {
      getLocalPresence: () => null,
    },
    worldTransformCache: new WorldTransformCache(),
    getPlugin: <T,>(name: string): T | undefined =>
      name === 'nodeSync' ? (nodeSyncPlugin as unknown as T) : undefined,
  };

  return {
    ctx: ctx as unknown as EngineContext,
    selection,
    setActiveTool: (tool: string) => { activeTool = tool; },
    shapes,
    uiLayer,
  };
}

function makeDirty(overrides: Partial<DirtyFlags> = {}): DirtyFlags {
  return {
    isEmpty: false,
    nodes: new Set<string>(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    variables: false,
    presence: false,
    ...overrides,
  };
}

function getHoverGraphics(renderer: HoverRenderer): { _drawn: boolean } {
  return (renderer as unknown as { graphics: { _drawn: boolean } }).graphics;
}

describe('HoverRenderer', () => {
  let renderer: HoverRenderer;

  beforeEach(() => {
    renderer = new HoverRenderer();
  });

  it('draws an outline when hoveredId is set and node is not selected', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 50, y: 60, width: 100, height: 80 } });
    graph.addNode(rect);

    const { ctx, selection } = makeContext(graph);
    renderer.init(ctx);
    selection.hoveredId = rect.id;

    renderer.update(makeDirty({ selection: true }));

    expect(getHoverGraphics(renderer)._drawn).toBe(true);
  });

  it('does NOT draw when hoveredId is null', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 50, y: 60, width: 100, height: 80 } });
    graph.addNode(rect);

    const { ctx } = makeContext(graph);
    renderer.init(ctx);
    // hoveredId stays null

    renderer.update(makeDirty({ selection: true }));

    expect(getHoverGraphics(renderer)._drawn).toBe(false);
  });

  it('does NOT draw when the hovered node is already in selection', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 50, y: 60, width: 100, height: 80 } });
    graph.addNode(rect);

    const { ctx, selection } = makeContext(graph);
    renderer.init(ctx);
    selection.hoveredId = rect.id;
    selection.selectedIds = new Set([rect.id]);

    renderer.update(makeDirty({ selection: true }));

    expect(getHoverGraphics(renderer)._drawn).toBe(false);
  });

  it('does NOT draw when activeTool !== "move"', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 50, y: 60, width: 100, height: 80 } });
    graph.addNode(rect);

    const { ctx, selection, setActiveTool } = makeContext(graph);
    renderer.init(ctx);
    selection.hoveredId = rect.id;
    setActiveTool('frame');

    renderer.update(makeDirty({ selection: true }));

    expect(getHoverGraphics(renderer)._drawn).toBe(false);
  });

  it('clears the previous shape\'s label hover tint when hover moves to another shape', () => {
    const graph = createStandaloneSceneGraph();
    const frameA = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    const frameB = createNode('frame', { transform: { x: 200, y: 0, width: 100, height: 100 } });
    graph.addNode(frameA);
    graph.addNode(frameB);

    const { ctx, selection, shapes } = makeContext(graph);
    const shapeA = makeShape();
    const shapeB = makeShape();
    shapes.set(frameA.id, shapeA);
    shapes.set(frameB.id, shapeB);

    renderer.init(ctx);

    // First: hover frameA → tinted.
    selection.hoveredId = frameA.id;
    renderer.update(makeDirty({ selection: true }));
    expect(shapeA.setLabelHovered).toHaveBeenCalledWith(true);

    // Then: hover moves to frameB → frameA must be untinted, frameB tinted.
    selection.hoveredId = frameB.id;
    renderer.update(makeDirty({ selection: true }));

    expect(shapeA.setLabelHovered).toHaveBeenCalledWith(false);
    expect(shapeB.setLabelHovered).toHaveBeenCalledWith(true);
  });

  it('clears the previous label tint when hover clears (hoveredId → null)', () => {
    const graph = createStandaloneSceneGraph();
    const frameA = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100 } });
    graph.addNode(frameA);

    const { ctx, selection, shapes } = makeContext(graph);
    const shapeA = makeShape();
    shapes.set(frameA.id, shapeA);

    renderer.init(ctx);

    selection.hoveredId = frameA.id;
    renderer.update(makeDirty({ selection: true }));
    expect(shapeA.setLabelHovered).toHaveBeenLastCalledWith(true);

    selection.hoveredId = null;
    renderer.update(makeDirty({ selection: true }));
    expect(shapeA.setLabelHovered).toHaveBeenLastCalledWith(false);
  });
});
