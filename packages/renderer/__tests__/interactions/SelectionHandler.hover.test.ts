/**
 * Unit tests for `SelectionHandler.updateHover` — the hover routing logic
 * driven by `onPointerMove`. Three paths feed into hover state:
 *
 *   1. Wrong active tool → clear hover, return.
 *   2. Container-label hit testing (screen-space) → label hover wins
 *      over body and bypasses drill scope (top-level frames are reachable
 *      only via their label).
 *   3. Engine `hitTest` + `findClickTarget` (step-by-step drill through the
 *      scope of open containers).
 *
 * The container-label boundary is faked so the test never builds the real
 * label-layout/text pipeline.
 */

import { describe, it, expect, beforeEach } from 'vitest';

import { SelectionHandler } from '../../src/interactions/handlers/SelectionHandler';
import {
  down,
  makeCanvas,
  makeHarness,
  move,
  shiftDown,
  shiftUp,
  up,
} from './_selectionHarness';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';

describe('SelectionHandler.updateHover (onPointerMove)', () => {
  let handler: SelectionHandler;

  beforeEach(() => {
    handler = new SelectionHandler();
  });

  it('sets hoveredId to a rect when the cursor is over it', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 80, rotation: 0 },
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
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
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
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
    });
    graph.addNode(frame);
    const child = createNode('rect', {
      transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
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
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
    });
    graph.addNode(frame);
    const child = createNode('rect', {
      transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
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
      transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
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
      transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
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
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(group);
    const child = createNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 80, rotation: 0 },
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
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(group);
    const child = createNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 80, rotation: 0 },
    });
    graph.addNode(child, group.id);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    h.selection.selectedIds = new Set([group.id]);
    handler.onPointerMove(move(100, 90), canvas);

    expect(h.selection.hoveredId).toBe(child.id);
  });

  it('shows the hover the click itself made reachable, with no further movement', async () => {
    // What the pointer is over depends on WHAT IS SELECTED: a group is atomic
    // until you enter it. Clicking it opens it, so the answer for this very
    // point changes — and the pointer never moved to ask again.
    const graph = createStandaloneSceneGraph();
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(group);
    const child = createNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 80, rotation: 0 },
    });
    graph.addNode(child, group.id);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    handler.onPointerMove(move(100, 90), canvas);
    expect(h.selection.hoveredId).toBe(group.id);

    handler.onPointerDown(down(100, 90), canvas);
    await handler.onPointerUp(up(100, 90), canvas);

    expect(h.selection.selectedIds).toEqual(new Set([group.id]));
    expect(h.selection.hoveredId).toBe(child.id);
  });

  it('previews the parent, not the child, when the child IS the parent box', async () => {
    // Hover promises what a click delivers. For a coinciding pair the click
    // takes the parent, so the hover has to say the parent — otherwise the
    // outline is drawn in the component accent of the wrong node, and the
    // container's name never lights up for the element about to be selected.
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(frame);
    const full = createNode('rect', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(full, frame.id);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    handler.onPointerMove(move(100, 100), canvas);
    expect(h.selection.hoveredId).toBe(frame.id);

    // And it keeps agreeing once the click has landed.
    handler.onPointerDown(down(100, 100), canvas);
    await handler.onPointerUp(up(100, 100), canvas);
    expect(h.selection.selectedIds).toEqual(new Set([frame.id]));
    expect(h.selection.hoveredId).toBe(frame.id);
  });

  it('does the same for a Shift-click, which settles on its own path', async () => {
    const graph = createStandaloneSceneGraph();
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(group);
    const child = createNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 80, rotation: 0 },
    });
    graph.addNode(child, group.id);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    handler.onPointerMove(move(100, 90), canvas);
    expect(h.selection.hoveredId).toBe(group.id);

    handler.onPointerDown(shiftDown(100, 90), canvas);
    await handler.onPointerUp(shiftUp(100, 90), canvas);

    expect(h.selection.selectedIds).toEqual(new Set([group.id]));
    expect(h.selection.hoveredId).toBe(child.id);
  });

  it('skips hover and clears any previous hoveredId when activeTool !== "move"', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 80, rotation: 0 },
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

  function down(
    clientX: number,
    clientY: number,
    opts: { shiftKey?: boolean } = {},
  ): PointerEvent {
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
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
    });
    graph.addNode(frame);
    graph.addNode(
      createNode('rect', {
        transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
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
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(frame);
    graph.addNode(createTestNode('rect'), frame.id);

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
