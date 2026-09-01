import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { solidFill } from '@repo/paint';
import { projectNodeBoxes } from '@repo/renderer/render-core/chrome/projectNodeBoxes';

describe('projectNodeBoxes', () => {
  it('projects a world AABB into device-pixel screen space (scale + pan + dpr)', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      createNode('rect', { transform: { x: 100, y: 50, width: 40, height: 20, rotation: 0 } }),
      null,
    );
    const boxes = projectNodeBoxes(graph, {
      x: 10,
      y: 5,
      scale: 2,
      dpr: 2,
      deviceWidth: 2000,
      deviceHeight: 2000,
    });
    expect(boxes).toHaveLength(1);
    const b = boxes[0]!;
    // world→css: (100*2+10, 50*2+5) = (210, 105); ×dpr 2 → (420, 210).
    expect(b.x).toBeCloseTo(420);
    expect(b.y).toBeCloseTo(210);
    // size: 40*2*2 = 160, 20*2*2 = 80.
    expect(b.width).toBeCloseTo(160);
    expect(b.height).toBeCloseTo(80);
    expect(b.kind).toBe('rect');
    expect(b.reBaseline).toBe(false);
  });

  it('flags a node with a gradient fill as re-baseline', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
        fills: {
          fills: [
            {
              paint: {
                type: 'linear-gradient',
                angle: 0,
                stops: [
                  { id: 'stop-0', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
                  { id: 'stop-1', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
                ],
              },
              opacity: 1,
              visible: true,
            },
          ],
        },
      }),
      null,
    );
    const boxes = projectNodeBoxes(graph, { x: 0, y: 0, scale: 1, dpr: 1, deviceWidth: 500, deviceHeight: 500 });
    expect(boxes[0]!.reBaseline).toBe(true);
  });

  it('flags a node with a visible drop shadow as re-baseline', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
        fills: { fills: [solidFill({ r: 0.5, g: 0.5, b: 0.5, a: 1 })] },
        effects: {
          effects: [
            { type: 'dropShadow', visible: true, color: { r: 0, g: 0, b: 0, a: 0.4 }, offset: { x: 0, y: 4 }, radius: 8, spread: 0 },
          ],
        },
      }),
      null,
    );
    const boxes = projectNodeBoxes(graph, { x: 0, y: 0, scale: 1, dpr: 1, deviceWidth: 500, deviceHeight: 500 });
    expect(boxes[0]!.reBaseline).toBe(true);
  });

  it('flags a component instance as re-baseline (zoom-flat snapshot, C.7)', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      createNode('frame', {
        transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
        instance: { componentSetId: 'cs1', variantId: 'v1' },
      }),
      null,
    );
    const boxes = projectNodeBoxes(graph, { x: 0, y: 0, scale: 1, dpr: 1, deviceWidth: 500, deviceHeight: 500 });
    expect(boxes[0]!.reBaseline).toBe(true);
  });

  it('culls boxes fully outside the captured frame', () => {
    const graph = createStandaloneSceneGraph();
    // Way off to the right of a 100×100 device frame.
    graph.addNode(createNode('rect', { transform: { x: 5000, y: 0, width: 10, height: 10, rotation: 0 } }), null);
    const boxes = projectNodeBoxes(graph, { x: 0, y: 0, scale: 1, dpr: 1, deviceWidth: 100, deviceHeight: 100 });
    expect(boxes).toHaveLength(0);
  });
});

describe('projectNodeBoxes — text ink overflow', () => {
  const VIEWPORT = {
    x: 0,
    y: 0,
    scale: 1,
    dpr: 1,
    deviceWidth: 2000,
    deviceHeight: 2000,
  };

  /** A 100 × 40 text node at (100, 50), optionally rotated. */
  const textNodeAt = (rotation: number) => {
    const graph = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 100, y: 50, width: 100, height: 40, rotation },
    });
    graph.addNode(text, null);
    return { graph, text };
  };

  it('covers ink that overhangs the box on every side, with no constant pad', () => {
    const { graph, text } = textNodeAt(0);

    const box = projectNodeBoxes(graph, VIEWPORT, {
      // Ink reaching 1 left of the origin, 3 past the right edge and 15 below a
      // 40-unit box — the shape of the measured Lobster / small-line-height
      // reference cases.
      textInk: () => ({ x: -1, y: 0, width: 104, height: 55 }),
    }).find((b) => b.id === text.id)!;

    expect(box).toBeDefined();
    // Exactly the union of the logical box and the ink. Nothing added anywhere:
    // the left edge moves by the 1 unit the ink actually overhangs, the right by
    // the 3 it actually overhangs, and the top not at all.
    expect(box.x).toBeCloseTo(99);
    expect(box.y).toBeCloseTo(50);
    expect(box.x + box.width).toBeCloseTo(203);
    expect(box.y + box.height).toBeCloseTo(105);
  });

  it('leaves a node whose ink sits inside its box exactly at the box', () => {
    const { graph, text } = textNodeAt(0);

    const withInk = projectNodeBoxes(graph, VIEWPORT, {
      textInk: () => ({ x: 4, y: 4, width: 80, height: 30 }),
    }).find((b) => b.id === text.id)!;
    const withoutInk = projectNodeBoxes(graph, VIEWPORT).find(
      (b) => b.id === text.id,
    )!;

    expect(withInk.x).toBeCloseTo(withoutInk.x);
    expect(withInk.y).toBeCloseTo(withoutInk.y);
    expect(withInk.width).toBeCloseTo(withoutInk.width);
    expect(withInk.height).toBeCloseTo(withoutInk.height);
  });

  it('rotates the ink with the node instead of skipping the overflow', () => {
    const { graph, text } = textNodeAt(90);

    const ink = { x: 0, y: 0, width: 130, height: 40 };
    const rotated = projectNodeBoxes(graph, VIEWPORT, {
      textInk: () => ink,
    }).find((b) => b.id === text.id)!;
    const unrotated = projectNodeBoxes(textNodeAt(0).graph, VIEWPORT, {
      textInk: () => ink,
    })[0]!;

    // A 30-unit horizontal overhang turned 90° becomes a VERTICAL one: the
    // rotated box grows in height by exactly what the unrotated one grew in
    // width. Skipping rotated text (the old behaviour) left that 30 uncovered.
    expect(rotated.height).toBeCloseTo(unrotated.width);
    expect(rotated.width).toBeCloseTo(unrotated.height);
  });

  it('is not consulted for a non-text node', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(rect, null);

    let asked = false;
    const box = projectNodeBoxes(graph, VIEWPORT, {
      textInk: () => {
        asked = true;
        return { x: -50, y: -50, width: 200, height: 200 };
      },
    })[0]!;

    expect(asked).toBe(false);
    expect(box.width).toBeCloseTo(10);
    expect(box.height).toBeCloseTo(10);
  });
});
