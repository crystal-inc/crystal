import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { serializeNodeToSvg } from '../../src/svg-export/serialize';
import type { SvgLossyEntry } from '../../src/svg-export/types';

const imageEntry = (report: { lossy: SvgLossyEntry[] }): SvgLossyEntry | undefined =>
  report.lossy.find((e) => e.kind === 'image-attributes-dropped');

describe('serializeNodeToSvg — image', () => {
  it('emits <image> and reports NO loss for a plain fill image', () => {
    const graph = createStandaloneSceneGraph();
    const img = createNode('image', {
      transform: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
      image: { src: 'data:image/png;base64,AAAA', fit: 'fill' },
    });
    graph.addNode(img);

    const { svg, report } = serializeNodeToSvg(graph, img.id);
    expect(svg).toContain('<image');
    expect(svg).toContain('href="data:image/png;base64,AAAA"');
    expect(imageEntry(report)).toBeUndefined();
  });

  it('reports every dropped image attribute (fit / adjustments / crop / tileScale)', () => {
    const graph = createStandaloneSceneGraph();
    const img = createNode('image', {
      transform: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
      image: {
        src: 'data:image/png;base64,AAAA',
        fit: 'cover',
        adjustments: {
          exposure: 0.3,
          contrast: 0,
          saturation: 0,
          temperature: 0,
          tint: 0,
          highlights: 0,
          shadows: 0,
        },
        cropTransform: [1, 0, 0.1, 0, 1, 0],
        tileScale: 2,
      },
    });
    graph.addNode(img);

    const { report } = serializeNodeToSvg(graph, img.id);
    const entry = imageEntry(report);
    expect(entry).toBeDefined();
    // fit≠fill + non-neutral adjustments + non-identity crop + tileScale≠1 = 4 losses.
    expect(entry!.count).toBe(4);
    expect(entry!.details).toEqual([
      'image fit "cover" approximated as stretch',
      'image tone adjustments dropped',
      'image crop dropped',
      'image tile scale 2 dropped',
    ]);
  });

  it('does not report crop for the identity transform or a neutral tileScale', () => {
    const graph = createStandaloneSceneGraph();
    const img = createNode('image', {
      transform: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
      image: {
        src: 'data:image/png;base64,AAAA',
        fit: 'fill',
        cropTransform: [1, 0, 0, 0, 1, 0], // identity — full image, no loss
        tileScale: 1, // neutral
      },
    });
    graph.addNode(img);

    const { report } = serializeNodeToSvg(graph, img.id);
    expect(imageEntry(report)).toBeUndefined();
  });
});
