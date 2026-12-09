import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { serializeNodeToSvg } from '../../src/svg-export/serialize';
import { createStandaloneSceneGraph } from '../../src/testing';
import { parseViewBox } from './_svgTransformList';

describe('SVG subtree viewBox', () => {
  it('includes zero-size group origins alongside the transformed child box', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('group', {
      transform: { x: 100, y: 200, width: 0, height: 0, rotation: 30 },
    });
    const group = createNode('group', {
      transform: { x: 70, y: -30, width: 0, height: 0, rotation: 90 },
    });
    const rect = createNode('rect', {
      transform: { x: 10, y: 20, width: 10, height: 5, rotation: 0 },
    });
    graph.addNode(root);
    graph.addNode(group, root.id);
    graph.addNode(rect, group.id);

    // In root-local space the rectangle spans (45, -20) to (50, -10).
    // The two group origins supply the outer edges at (0, 0) and (70, -30).
    const { svg } = serializeNodeToSvg(graph, root.id, { contentsOnly: false });
    expect(parseViewBox(svg)).toEqual({ x: 0, y: -30, w: 70, h: 30 });
  });

  it('spans visible origins when every exported node is a point', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('group', {
      transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0 },
    });
    graph.addNode(root);
    for (const [x, y] of [
      [-10, 20],
      [30, -40],
    ] as const) {
      graph.addNode(
        createNode('group', {
          transform: { x, y, width: 0, height: 0, rotation: 0 },
        }),
        root.id,
      );
    }
    graph.addNode(
      createNode('group', {
        transform: { x: 400, y: -500, width: 0, height: 0, rotation: 0 },
        appearance: { visible: false },
      }),
      root.id,
    );

    const { svg } = serializeNodeToSvg(graph, root.id, { contentsOnly: false });
    expect(parseViewBox(svg)).toEqual({ x: -10, y: -40, w: 40, h: 60 });
  });
});
