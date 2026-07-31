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
        instance: { mainComponentId: 'cs1', activeVariantId: 'v1' },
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

describe('projectNodeBoxes — text painted extent (overflow + ink pad)', () => {
  it('extends a text box by its painted extent plus the glyph ink pad', () => {
    const graph = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 100, y: 50, width: 100, height: 40, rotation: 0 },
    });
    graph.addNode(text, null);

    const boxes = projectNodeBoxes(
      graph,
      { x: 0, y: 0, scale: 1, dpr: 1, deviceWidth: 2000, deviceHeight: 2000 },
      // Three laid-out lines overflow the fixed 40px box down to 120px.
      { textExtent: () => ({ width: 100, height: 120 }) },
    );
    const box = boxes.find((b) => b.id === text.id)!;
    expect(box).toBeDefined();
    // Ink pad (2 local units) expands every side; height additionally covers
    // the 80px overflow. (x/y shift left/up by the pad.)
    expect(box.x).toBe(98);
    expect(box.y).toBe(48);
    expect(box.width).toBe(104);
    expect(box.height).toBe(40 + 80 + 4);
  });

  it('a rotated text node skips the extent extension (rotation would need the extent rotated too)', () => {
    const graph = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 100, y: 50, width: 100, height: 40, rotation: 30 },
    });
    graph.addNode(text, null);

    const withExtent = projectNodeBoxes(
      graph,
      { x: 0, y: 0, scale: 1, dpr: 1, deviceWidth: 2000, deviceHeight: 2000 },
      { textExtent: () => ({ width: 100, height: 120 }) },
    ).find((b) => b.id === text.id)!;
    const without = projectNodeBoxes(graph, {
      x: 0,
      y: 0,
      scale: 1,
      dpr: 1,
      deviceWidth: 2000,
      deviceHeight: 2000,
    }).find((b) => b.id === text.id)!;
    expect(withExtent.width).toBe(without.width);
    expect(withExtent.height).toBe(without.height);
  });
});
