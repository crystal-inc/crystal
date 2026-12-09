import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { serializeNodeToSvg } from '../../src/svg-export/serialize';
import type { Fill } from '@repo/paint';

const redFill: Fill = {
  paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
  opacity: 1,
  visible: true,
};

describe('serializeNodeToSvg — radial primitive', () => {
  it('serializes a polygon to a <path d> derived from the radial contour', () => {
    const graph = createStandaloneSceneGraph();
    const polygon = createNode('polygon', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      radialShape: { pointCount: 5 },
      fills: { fills: [redFill] },
    });
    graph.addNode(polygon);

    const { svg } = serializeNodeToSvg(graph, polygon.id);
    expect(svg).toContain('<path');
    expect(svg).toContain('d="');
    expect(svg).toContain('fill="#ff0000"');
  });

  it('serializes a star to a <path d>', () => {
    const graph = createStandaloneSceneGraph();
    const star = createNode('star', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      radialShape: { pointCount: 5, innerRatio: 0.382 },
      fills: { fills: [redFill] },
    });
    graph.addNode(star);

    const { svg } = serializeNodeToSvg(graph, star.id);
    expect(svg).toContain('<path');
    expect(svg).toContain('d="');
  });
});
