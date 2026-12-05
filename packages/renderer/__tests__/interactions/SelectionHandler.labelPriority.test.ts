/**
 * A container's name label is a low-priority grab surface: content painted
 * under the pointer wins over it, except the label owner's own ancestors (the
 * label sits on them by construction) and content its clip hides. Hover and
 * press share one rule, so each case is asserted against the same expectation
 * for both.
 */
import { describe, it, expect } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { SelectionHandler } from '../../src/interactions/handlers/SelectionHandler';
import { down, makeCanvas, makeHarness, move, up } from './_selectionHarness';

type Graph = ReturnType<typeof createStandaloneSceneGraph>;

async function outcome(
  graph: Graph,
  labelId: string | null,
  x: number,
  y: number,
): Promise<{ hovered: string | null; selected: string[] }> {
  const hover = new SelectionHandler();
  const hoverHarness = makeHarness(graph);
  hover.init(hoverHarness.ctx);
  const press = new SelectionHandler();
  const pressHarness = makeHarness(graph);
  press.init(pressHarness.ctx);
  try {
    hoverHarness.setLabelHit(labelId);
    hover.onPointerMove(move(x, y), makeCanvas());
    pressHarness.setLabelHit(labelId);
    const canvas = makeCanvas();
    press.onPointerDown(down(x, y), canvas);
    await press.onPointerUp(up(x, y), canvas);
    return {
      hovered: hoverHarness.selection.hoveredId,
      selected: [...pressHarness.selection.selectedIds],
    };
  } finally {
    press.destroy();
    hover.destroy();
  }
}

function frame(
  graph: Graph,
  x: number,
  y: number,
  width: number,
  height: number,
  parentId?: string,
  clipContent = true,
) {
  const node = createNode('frame', {
    transform: { x, y, width, height, rotation: 0 },
    children: { clipContent },
  });
  graph.addNode(node, parentId);
  return node;
}

function rect(
  graph: Graph,
  x: number,
  y: number,
  width: number,
  height: number,
  parentId?: string,
) {
  const node = createNode('rect', {
    transform: { x, y, width, height, rotation: 0 },
  });
  graph.addNode(node, parentId);
  return node;
}

describe('container label priority', () => {
  it('yields to another element under the pointer, for hover and press alike', async () => {
    const graph = createStandaloneSceneGraph();
    const left = frame(graph, 0, 0, 200, 200);
    rect(graph, 10, 10, 50, 50, left.id);
    const right = rect(graph, 220, 0, 200, 200);

    const withoutLabel = await outcome(graph, null, 240, 10);
    expect(withoutLabel.hovered).toBe(right.id);
    // The left frame's label overlaps the right element: the element wins.
    expect(await outcome(graph, left.id, 240, 10)).toEqual(withoutLabel);
  });

  it('wins over empty canvas and over an element merely within grab reach', async () => {
    const graph = createStandaloneSceneGraph();
    const owner = frame(graph, 0, 0, 200, 200);
    rect(graph, 10, 10, 50, 50, owner.id);
    const expected = { hovered: owner.id, selected: [owner.id] };

    expect(await outcome(graph, owner.id, 20, -10)).toEqual(expected);
    // Two px away from the pointer: grabbable, but not under it.
    const nearby = rect(graph, 22, -40, 50, 28);
    expect((await outcome(graph, null, 20, -10)).hovered).toBe(nearby.id);
    expect(await outcome(graph, owner.id, 20, -10)).toEqual(expected);
  });

  it('wins over its owner’s ancestors', async () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', {
      transform: { x: 0, y: 0, width: 600, height: 600, rotation: 0 },
    });
    graph.addNode(section);
    const owner = frame(graph, 100, 100, 200, 200, section.id);
    rect(graph, 110, 110, 50, 50, owner.id);

    // The label sits above the frame, on the section body.
    expect(await outcome(graph, owner.id, 120, 90)).toEqual({
      hovered: owner.id,
      selected: [owner.id],
    });
  });

  it('yields to overflowing content until the owner clips it away', async () => {
    const graph = createStandaloneSceneGraph();
    const owner = frame(graph, 0, 0, 200, 200, undefined, false);
    const child = rect(graph, 10, -40, 50, 80, owner.id);

    const childOutcome = await outcome(graph, null, 20, -10);
    expect(childOutcome.hovered).toBe(child.id);
    expect(await outcome(graph, owner.id, 20, -10)).toEqual(childOutcome);

    graph.updateComponent(owner.id, 'children', { clipContent: true });
    expect(await outcome(graph, owner.id, 20, -10)).toEqual({
      hovered: owner.id,
      selected: [owner.id],
    });
  });
});
