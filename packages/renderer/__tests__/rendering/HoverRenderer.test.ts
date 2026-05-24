/**
 * Unit tests for `HoverRenderer` — the hover outline indicator.
 *
 * The renderer mirrors `SelectionRenderer`'s single-selection geometry so the
 * two visuals align pixel-for-pixel. Container labels are tinted independently
 * by `ContainerLabelRenderer`, so this suite only covers the outline
 * skip-conditions: no hover, hovered ∈ selection, wrong active tool.
 *
 * PixiJS is mocked minimally — `Container` is a structural stub and
 * `Graphics` exposes a `_drawn` flag toggled by `clear()`/`stroke()` so tests
 * can assert "did an outline get drawn?" without a real renderer.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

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

interface SelectionState {
  selectedIds: Set<string>;
  hoveredId: string | null;
  dropTargetFrameId: string | null;
}

interface TestContext {
  ctx: EngineContext;
  selection: SelectionState;
  setActiveTool: (tool: string) => void;
}

function makeContext(graph: ReturnType<typeof createStandaloneSceneGraph>): TestContext {
  const selection: SelectionState = {
    selectedIds: new Set<string>(),
    hoveredId: null,
    dropTargetFrameId: null,
  };
  let activeTool = 'move';
  const uiLayer = { children: [] as unknown[], addChild(c: unknown) { this.children.push(c); } };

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
    getPlugin: <T,>(_name: string): T | undefined => undefined,
  };

  return {
    ctx: ctx as unknown as EngineContext,
    selection,
    setActiveTool: (tool: string) => { activeTool = tool; },
  };
}

function makeDirty(overrides: Partial<DirtyFlags> = {}): DirtyFlags {
  return {
    isEmpty: false,
    nodes: new Set<string>(),
    nodeTouches: new Map(),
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

});
