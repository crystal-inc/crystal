/**
 * Unit tests for `SelectionHandler.updateHover` — the hover routing logic
 * driven by `onPointerMove`. Three paths feed into hover state:
 *
 *   1. Wrong active tool → clear hover, return.
 *   2. ContainerLabelRenderer.hitTestLabel (screen-space) → label hover wins
 *      over body and bypasses drill scope (top-level frames are reachable
 *      only via their label).
 *   3. Engine `hitTest` + `findClickTarget` (step-by-step drill through the
 *      scope of open containers).
 *
 * PixiJS is mocked because the gesture interactions (Transform/NodeDrag/
 * CornerRadius/PathEdit/Marquee) import it via Container/Graphics at module
 * eval time. The renderer plugin we depend on — ContainerLabelRenderer — is
 * faked at the `getPlugin('containerLabels')` boundary so the test never
 * builds the real label-layout/text pipeline.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('pixi.js', () => {
  class Container {
    children: unknown[] = [];
    addChild(c: unknown): void {
      this.children.push(c);
    }
    destroy(): void {}
  }
  class Graphics {
    clear(): this {
      return this;
    }
    moveTo(): this {
      return this;
    }
    lineTo(): this {
      return this;
    }
    closePath(): this {
      return this;
    }
    stroke(): this {
      return this;
    }
    rect(): this {
      return this;
    }
    fill(): this {
      return this;
    }
    destroy(): void {}
  }
  class Text {
    visible = true;
    width = 0;
    style: Record<string, unknown> = {};
    position = { set: () => {} };
    text = '';
    destroy(): void {}
  }
  return { Container, Graphics, Text };
});

import { SelectionHandler } from '../../src/interactions/handlers/SelectionHandler';
import { reconcileSpatialIndex } from '../../src/systems/SpatialIndexSystem';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { WorldTransformCache, SpatialIndex } from '@repo/engine/geometry';

interface SelectionState {
  selectedIds: Set<string>;
  hoveredId: string | null;
  dropTargetFrameId: string | null;
}

interface TestHarness {
  ctx: SharedEngineContext;
  selection: SelectionState;
  setActiveTool: (tool: string) => void;
  setLabelHit: (id: string | null) => void;
}

function makeHarness(graph: ReturnType<typeof createStandaloneSceneGraph>): TestHarness {
  const selection: SelectionState = {
    selectedIds: new Set<string>(),
    hoveredId: null,
    dropTargetFrameId: null,
  };
  let activeTool = 'move';
  let labelHit: string | null = null;

  const containerLabelsPlugin = {
    hitTestLabel(_x: number, _y: number): string | null {
      return labelHit;
    },
  };

  // Real spatial index populated from the graph, matching production wiring —
  // the hover hit-test searches it for candidate filtering.
  const spatialIndex = new SpatialIndex();
  reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));

  const ctx = {
    localScene: new LocalScene(graph),
    layers: {
      ui: { addChild: () => {} },
      content: { addChild: () => {} },
      background: { addChild: () => {} },
    },
    state: {
      getGraph: () => graph,
      getScene: () => ({
        nodes: graph.getAllNodes(),
        rootIds: graph.getRootIds(),
      }),
      getSelection: () => selection,
      getActiveTool: () => ({ activeTool, activeSubTool: '' }),
      getViewport: () => ({ x: 0, y: 0, scale: 1 }),
      getTheme: () => ({ selectionColor: 0x0d99ff }),
      getEditingState: () => ({ nodeId: null }),
      getLocks: () => ({
        isEscapeLocked: () => false,
        isEnterLocked: () => false,
      }),
      setHovered: vi.fn((id: string | null) => {
        selection.hoveredId = id;
      }),
      select: vi.fn((ids: string[]) => {
        selection.selectedIds = new Set(ids);
      }),
      toggleSelect: vi.fn((id: string) => {
        const next = new Set(selection.selectedIds);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        selection.selectedIds = next;
      }),
      clearSelection: vi.fn(() => {
        selection.selectedIds = new Set();
      }),
      setEditingPathId: vi.fn(),
      setDropTargetFrame: vi.fn(),
    },
    presence: {
      getLocalPresence: () => null,
      setLocalPresence: () => {},
    },
    keyboard: { onKeydown: () => () => {}, onKeyup: () => () => {} },
    worldTransformCache: new WorldTransformCache(),
    spatialIndex,
    textEditing: null,
    getPlugin: <T>(name: string): T | undefined =>
      name === 'containerLabels' ? (containerLabelsPlugin as unknown as T) : undefined,
    requestRender: () => {},
  };

  return {
    ctx: ctx as unknown as SharedEngineContext,
    selection,
    setActiveTool: (t: string) => {
      activeTool = t;
    },
    setLabelHit: (id: string | null) => {
      labelHit = id;
    },
  };
}

function makeCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    right: 800,
    bottom: 600,
    width: 800,
    height: 600,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
  return canvas;
}

function move(x: number, y: number): PointerEvent {
  return new PointerEvent('pointermove', { clientX: x, clientY: y, button: 0 });
}

describe('SelectionHandler.updateHover (onPointerMove)', () => {
  let handler: SelectionHandler;

  beforeEach(() => {
    handler = new SelectionHandler();
  });

  it('sets hoveredId to a rect when the cursor is over it', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 80 },
    });
    graph.addNode(rect);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    handler.onPointerMove(move(100, 90), canvas);

    expect(h.selection.hoveredId).toBe(rect.id);
  });

  it('sets hoveredId to the frame when hovering an empty frame body', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200 },
    });
    graph.addNode(frame);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    handler.onPointerMove(move(100, 100), canvas);

    expect(h.selection.hoveredId).toBe(frame.id);
  });

  it('keeps hoveredId null when hovering a frame-with-children body (avoiding children)', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400 },
    });
    graph.addNode(frame);
    const child = createNode('rect', {
      transform: { x: 10, y: 10, width: 50, height: 50 },
    });
    graph.addNode(child, frame.id);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    // (200, 200) is inside the frame but outside the child (10,10)-(60,60).
    handler.onPointerMove(move(200, 200), canvas);

    expect(h.selection.hoveredId).toBeNull();
  });

  it('sets hoveredId to the frame when hovering its name label (via hitTestLabel)', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400 },
    });
    graph.addNode(frame);
    const child = createNode('rect', {
      transform: { x: 10, y: 10, width: 50, height: 50 },
    });
    graph.addNode(child, frame.id);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    // Simulate the renderer plugin reporting a label hit for the frame.
    h.setLabelHit(frame.id);

    // Label sits above the frame; coords land outside the frame's body so
    // engine hit-test alone would miss. Label hit must win.
    handler.onPointerMove(move(20, -10), canvas);

    expect(h.selection.hoveredId).toBe(frame.id);
  });

  it('keeps hoveredId null when hovering an empty section body', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', {
      transform: { x: 0, y: 0, width: 300, height: 300 },
    });
    graph.addNode(section);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    // Empty section, cursor inside its body — sections are label-only.
    handler.onPointerMove(move(150, 150), canvas);

    expect(h.selection.hoveredId).toBeNull();
  });

  it('sets hoveredId to the section when hovering its name label', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', {
      transform: { x: 0, y: 0, width: 300, height: 300 },
    });
    graph.addNode(section);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    h.setLabelHit(section.id);
    handler.onPointerMove(move(20, -10), canvas);

    expect(h.selection.hoveredId).toBe(section.id);
  });

  it('hovers the GROUP (not the descendant) when the cursor is over a group child', () => {
    // A group is an atomic selection unit — hover mirrors click, so hovering a
    // group's descendant highlights the group. Both routes share findClickTarget.
    const graph = createStandaloneSceneGraph();
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 200, height: 200 },
    });
    graph.addNode(group);
    const child = createNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 80 },
    });
    graph.addNode(child, group.id);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    // (100, 90) is inside the child rect.
    handler.onPointerMove(move(100, 90), canvas);

    expect(h.selection.hoveredId).toBe(group.id);
  });

  it('hovers the child once the group is selected (you have entered the unit)', () => {
    const graph = createStandaloneSceneGraph();
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 200, height: 200 },
    });
    graph.addNode(group);
    const child = createNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 80 },
    });
    graph.addNode(child, group.id);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    h.selection.selectedIds = new Set([group.id]);
    handler.onPointerMove(move(100, 90), canvas);

    expect(h.selection.hoveredId).toBe(child.id);
  });

  it('skips hover and clears any previous hoveredId when activeTool !== "move"', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 80 },
    });
    graph.addNode(rect);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    // Seed a stale hovered id so we can assert the handler clears it.
    h.selection.hoveredId = rect.id;
    h.setActiveTool('frame');

    handler.onPointerMove(move(100, 90), canvas);

    expect(h.selection.hoveredId).toBeNull();
  });
});

describe('SelectionHandler.onPointerDown — label-click short-circuit', () => {
  let handler: SelectionHandler;

  beforeEach(() => {
    handler = new SelectionHandler();
  });

  function down(clientX: number, clientY: number, opts: { shiftKey?: boolean } = {}): PointerEvent {
    return new PointerEvent('pointerdown', {
      clientX,
      clientY,
      shiftKey: opts.shiftKey ?? false,
      pointerType: 'mouse',
      button: 0,
      pointerId: 1,
    });
  }

  it('selects the container when its label is hit, regardless of drill scope', () => {
    // Top-level frame with a child. Body-click would normally drill to the
    // child or clear selection; the label-hit short-circuit must win.
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400 },
    });
    graph.addNode(frame);
    graph.addNode(
      createNode('rect', {
        transform: { x: 10, y: 10, width: 50, height: 50 },
      }),
      frame.id,
    );

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    // Cursor over the label band above the frame body. The exact coordinates
    // don't matter — the label fake returns `frame.id` for any input.
    h.setLabelHit(frame.id);
    handler.onPointerDown(down(20, -10), canvas);

    expect(h.selection.selectedIds.has(frame.id)).toBe(true);
  });

  it('toggles the container when the label is shift-clicked + released without drag', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200 },
    });
    graph.addNode(frame);
    graph.addNode(createNode('rect'), frame.id);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    h.setLabelHit(frame.id);
    handler.onPointerDown(down(20, -10, { shiftKey: true }), canvas);

    // Shift-label-click defers to pointerup like a body shift-click.
    expect(h.selection.selectedIds.has(frame.id)).toBe(false);

    handler.onPointerUp(
      new PointerEvent('pointerup', {
        clientX: 20,
        clientY: -10,
        shiftKey: true,
        pointerType: 'mouse',
        button: 0,
        pointerId: 1,
      }),
      canvas,
    );

    expect(h.selection.selectedIds.has(frame.id)).toBe(true);
  });
});
