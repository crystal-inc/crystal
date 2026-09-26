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
  primaryDown,
  primaryFlags,
  makeCanvas,
  makeHarness,
  move,
  shiftDown,
  shiftUp,
  up,
} from './_selectionHarness';
import { boxGesturePresence, dragPresence } from '../_gesturePresence';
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

  it('hovers the deep child while the primary modifier is held, as a primary-click selects', () => {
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

    handler.onPointerMove(
      new PointerEvent('pointermove', {
        clientX: 100,
        clientY: 90,
        ...primaryFlags(),
      }),
      canvas,
    );

    expect(h.selection.hoveredId).toBe(child.id);
  });

  it('follows the primary modifier being pressed and released without moving', () => {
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
    const key = primaryFlags().metaKey ? 'Meta' : 'Control';

    handler.onPointerMove(move(100, 90), canvas);
    expect(h.selection.hoveredId).toBe(group.id);

    h.keydown(new KeyboardEvent('keydown', { key, ...primaryFlags() }));
    expect(h.selection.hoveredId).toBe(child.id);

    h.keyup(new KeyboardEvent('keyup', { key }));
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

  describe('inside a frame whose child is selected', () => {
    // Outer frame > inner frame > child; child world box (100,100)-(200,180).
    function selectedChildScene() {
      const graph = createStandaloneSceneGraph();
      const outer = createNode('frame', {
        transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
      });
      graph.addNode(outer);
      const inner = createNode('frame', {
        transform: { x: 50, y: 50, width: 300, height: 300, rotation: 0 },
      });
      graph.addNode(inner, outer.id);
      const child = createNode('rect', {
        transform: { x: 50, y: 50, width: 100, height: 80, rotation: 0 },
      });
      graph.addNode(child, inner.id);
      const h = makeHarness(graph);
      handler.init(h.ctx);
      h.selection.selectedIds = new Set([child.id]);
      return { h, inner, child, canvas: makeCanvas() };
    }

    it('hovers the child under the pointer, not the frame around it', () => {
      const { h, child, canvas } = selectedChildScene();

      handler.onPointerMove(move(150, 140), canvas);

      expect(h.selection.hoveredId).toBe(child.id);
    });

    it('hovers the frame where nothing else is under the pointer', () => {
      const { h, inner, canvas } = selectedChildScene();

      handler.onPointerMove(move(300, 300), canvas);

      expect(h.selection.hoveredId).toBe(inner.id);
    });

    it('keeps the child selected when it is clicked again', async () => {
      const { h, child, canvas } = selectedChildScene();

      handler.onPointerDown(down(150, 140), canvas);
      await handler.onPointerUp(up(150, 140), canvas);

      expect(h.selection.selectedIds).toEqual(new Set([child.id]));
    });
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

/**
 * What the pointer is OVER and what gets OUTLINED are one picture.
 *
 * The outline has always been drawn from the live gesture — the element where it
 * is being dragged to, resized to, turned to. The hit test used to be asked of
 * the committed document instead, so the two agreed only while the pointer
 * stayed inside the element's PRE-GESTURE footprint; past that the outline
 * detached from the thing it was outlining and reappeared around whatever
 * stationary element happened to lie under the cursor.
 *
 * The pointer is now asked about the same picture: the element as drawn.
 */
describe('SelectionHandler.updateHover — a gesture in flight', () => {
  let handler: SelectionHandler;

  beforeEach(() => {
    handler = new SelectionHandler();
  });

  /** Two root rects, 200 units of empty canvas between them. */
  function twoRects(order: 'a-first' | 'b-first' = 'a-first') {
    const graph = createStandaloneSceneGraph();
    const a = {
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'a',
    };
    const b = {
      ...createNode('rect', {
        transform: { x: 300, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'b',
    };
    if (order === 'a-first') {
      graph.addNode(a);
      graph.addNode(b);
    } else {
      graph.addNode(b);
      graph.addNode(a);
    }
    return graph;
  }

  it('hovers the dragged element where it is DRAWN, not where it was committed', () => {
    const graph = twoRects();
    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    // 'a' is being dragged 150 to the right: drawn over 150..250, committed 0..100.
    h.setPresence(dragPresence(graph, 'a', 150, 0));

    handler.onPointerMove(move(200, 50), canvas);

    expect(h.selection.hoveredId).toBe('a');
  });

  it('stops hovering the pre-drag footprint, where nothing is drawn any more', () => {
    const graph = twoRects();
    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    h.setPresence(dragPresence(graph, 'a', 150, 0));

    handler.onPointerMove(move(50, 50), canvas);

    expect(h.selection.hoveredId).toBeNull();
  });

  it('still reaches a stationary element, measured where IT is drawn', () => {
    const graph = twoRects();
    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    h.setPresence(dragPresence(graph, 'a', 150, 0));

    handler.onPointerMove(move(350, 50), canvas);

    expect(h.selection.hoveredId).toBe('b');
  });

  it('keeps the outline on the dragged element when it is dragged OVER another', () => {
    // 'a' is added last, so it is topmost — exactly what the user sees when a
    // dragged element passes over a stationary one.
    const graph = twoRects('b-first');
    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    h.setPresence(dragPresence(graph, 'a', 300, 0));

    handler.onPointerMove(move(350, 50), canvas);

    expect(h.selection.hoveredId).toBe('a');
  });

  it('follows a live RESIZE into the area the element has grown into', () => {
    const graph = twoRects();
    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    h.setPresence(
      boxGesturePresence('resize', 'a', {
        x: 0,
        y: 0,
        width: 250,
        height: 100,
        rotation: 0,
      }),
    );

    // 180 is outside the committed 0..100 box and inside the live 0..250 one.
    handler.onPointerMove(move(180, 50), canvas);

    expect(h.selection.hoveredId).toBe('a');
  });

  it('follows a live ROTATE, which swings the element off its committed box', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
      }),
      id: 'a',
    });
    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    h.setPresence(
      boxGesturePresence('rotate', 'a', {
        x: 0,
        y: 0,
        width: 200,
        height: 40,
        rotation: 90,
      }),
    );

    // A turn is about the box's CENTRE, here (100, 20), so the bar stands up
    // over x 80..120, y -80..120. (100, 100) is on the turned bar and well
    // clear of the committed one; (180, 20) is squarely inside the committed
    // bar and 60 units — many allowances — from the turned one.
    handler.onPointerMove(move(100, 100), canvas);
    expect(h.selection.hoveredId).toBe('a');

    handler.onPointerMove(move(180, 20), canvas);
    expect(h.selection.hoveredId).toBeNull();
  });

  it('carries a dragged container’s child with it', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      }),
      id: 'f',
    });
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
        }),
        id: 'c',
      },
      'f',
    );
    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    // A top-level frame is open, so its child is the hover answer.
    h.setPresence(dragPresence(graph, 'f', 300, 0));

    // The child is drawn at 350..450; its committed place is 50..150.
    handler.onPointerMove(move(400, 100), canvas);

    expect(h.selection.hoveredId).toBe('c');
  });

  /**
   * A press is the same question as a hover and gets the same answer — hover
   * exists to promise what a click will deliver, so a press asked of the
   * committed document while the outline advertised the drawn one would break
   * that promise in the one moment the user is watching most closely.
   *
   * This one settles through the drag interaction's own grab, which is the
   * press path an ordinary click takes.
   *
   * NOTHING IN THE PRODUCT REACHES THIS TODAY, and the two press cases here say
   * so deliberately. Every producer of a gesture presence is a canvas pointer
   * gesture holding capture (`NodeDragInteraction`, `TransformInteraction`,
   * `CornerRadiusInteraction`, `CreationHandler`) — the property panel's live
   * edit runs on `LocalScene`, not presence — so a press ARRIVING while one is
   * in flight needs a second pointer. They are pinned anyway because the
   * alternative is worse than an unexercised path: leaving the press on the
   * committed picture while hover reads the drawn one is a handler that answers
   * one question two ways, which is the fault this suite exists about.
   */
  it('takes a press on the dragged element where it is drawn', () => {
    const graph = twoRects();
    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    h.setPresence(dragPresence(graph, 'a', 150, 0));

    handler.onPointerDown(down(200, 50), canvas);

    expect(h.selection.selectedIds).toEqual(new Set(['a']));
  });

  /**
   * ...and so does the handler's OWN grab: the primary modifier selects the
   * child under the pointer, where the drill would give the group.
   */
  it('lets the primary modifier reach inside a dragged GROUP, where the group is drawn', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('group', {
        transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      }),
      id: 'g',
    });
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
        }),
        id: 'c',
      },
      'g',
    );
    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    h.setPresence(dragPresence(graph, 'g', 300, 0));

    // The child is drawn at 350..450; its committed place is 50..150. A plain
    // press there would take the group; the primary modifier asks for the child.
    handler.onPointerDown(primaryDown(400, 100), canvas);

    expect(h.selection.selectedIds).toEqual(new Set(['c']));
  });

  it('answers exactly as before when no gesture is in flight', () => {
    const graph = twoRects();
    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    handler.onPointerMove(move(50, 50), canvas);
    expect(h.selection.hoveredId).toBe('a');

    handler.onPointerMove(move(200, 50), canvas);
    expect(h.selection.hoveredId).toBeNull();

    handler.onPointerMove(move(350, 50), canvas);
    expect(h.selection.hoveredId).toBe('b');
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
