import { describe, it, expect } from 'vitest';
import { perSideStrokeWeight, uniformStrokeWeight } from '@repo/paint';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { serializeNodeToSvg } from '../../src/svg-export/serialize';

describe('serializeNodeToSvg — per-side stroke', () => {
  it('emits a filled even-odd border <path> for a per-side stroke, not a scalar stroke-width', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
      cornerRadius: { cornerRadius: 8 },
      fills: { fills: [] },
      strokes: {
        strokes: [
          {
            paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
            weight: perSideStrokeWeight({ top: 10, right: 2, bottom: 4, left: 6 }),
            opacity: 1,
            position: 'outside',
            visible: true,
          },
        ],
      },
    });
    graph.addNode(rect);

    const { svg } = serializeNodeToSvg(graph, rect.id);

    expect(svg).toContain('<path');
    expect(svg).toContain('fill-rule="evenodd"');
    expect(svg).toContain('fill="#ff0000"');
    // A per-side border is a FILLED region, never reduced to one scalar stroke-width.
    expect(svg).not.toContain('stroke-width');
  });

  it('a uniform stroke still exports as a center stroke-width (unchanged)', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
      fills: { fills: [] },
      strokes: {
        strokes: [
          {
            paint: { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } },
            weight: uniformStrokeWeight(3),
            opacity: 1,
            position: 'center',
            visible: true,
          },
        ],
      },
    });
    graph.addNode(rect);

    const { svg } = serializeNodeToSvg(graph, rect.id);

    expect(svg).toContain('stroke="#0000ff"');
    expect(svg).toContain('stroke-width="3"');
  });
});
