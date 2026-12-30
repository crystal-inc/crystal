import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import {
  serializeNodeToSvg,
  serializeNodeToSvgWithImages,
} from '../../src/svg-export/serialize';
import type { ExportElementOutcome, ExportReport } from '../../src/export';

const droppedImageDetails = (report: ExportReport): (string | undefined)[] =>
  report.outcomes
    .filter(
      (o): o is Extract<ExportElementOutcome, { kind: 'omitted' }> =>
        o.kind === 'omitted' && o.reason.code === 'image-attributes-dropped',
    )
    .map((o) => o.reason.detail);

describe('serializeNodeToSvg: image', () => {
  it('emits <image> and reports a faithful vector outcome for a plain fill image', () => {
    const graph = createStandaloneSceneGraph();
    const img = createNode('image', {
      transform: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
      image: { src: 'data:image/png;base64,AAAA', fit: 'fill' },
    });
    graph.addNode(img);

    const { svg, report } = serializeNodeToSvg(graph, img.id);
    expect(svg).toContain('<image');
    expect(svg).toContain('href="data:image/png;base64,AAAA"');
    expect(report.outcomes).toEqual([{ kind: 'vector', nodeId: img.id }]);
  });

  it.each([64, 40])(
    'omits an unavailable %i-digit stored image and reports its node',
    async (length) => {
      const graph = createStandaloneSceneGraph();
      const key = 'a'.repeat(length);
      const img = createNode('image', { image: { src: key, fit: 'fill' } });
      graph.addNode(img);

      const { svg, report } = await serializeNodeToSvgWithImages(
        graph,
        img.id,
        {},
        () => null,
      );
      expect(svg).not.toContain('<image');
      expect(report.outcomes).toEqual([
        expect.objectContaining({
          kind: 'omitted',
          nodeId: img.id,
          reason: expect.objectContaining({ code: 'image-asset-missing' }),
        }),
      ]);
      // A caller of the synchronous API may resolve bare handles after serialization.
      expect(serializeNodeToSvg(graph, img.id).svg).toContain(`href="${key}"`);
      const embedded = 'data:image/png;base64,AAAA';
      expect(
        serializeNodeToSvg(graph, img.id, { image: () => embedded }).svg,
      ).toContain(`href="${embedded}"`);
    },
  );

  it.each([
    'https://example.org/logo.png',
    '../media/logo.png',
    'data:image/png;base64,AAAA',
  ])('preserves the original image URL %s after a store miss', async (src) => {
    const graph = createStandaloneSceneGraph();
    const img = createNode('image', { image: { src, fit: 'fill' } });
    graph.addNode(img);
    const { svg, report } = await serializeNodeToSvgWithImages(
      graph,
      img.id,
      {},
      () => null,
    );
    expect(svg).toContain(`href="${src}"`);
    expect(report.outcomes).toEqual([{ kind: 'vector', nodeId: img.id }]);
  });

  it('says a pixelated image is one, and nothing about a smooth one', () => {
    const graph = createStandaloneSceneGraph();
    const svgOf = (scaling?: 'smooth' | 'pixelated') => {
      const img = createNode('image', {
        transform: { x: 0, y: 0, width: 308, height: 400, rotation: 0 },
        image: { src: 'data:image/png;base64,AAAA', fit: 'fill', scaling },
      });
      graph.addNode(img);
      return serializeNodeToSvg(graph, img.id).svg;
    };
    expect(svgOf('pixelated')).toContain(' image-rendering="pixelated"/>');
    expect(svgOf('smooth')).not.toContain('image-rendering');
    expect(svgOf()).not.toContain('image-rendering');
  });

  it('says a pixelated image fill is one', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 308, height: 400, rotation: 0 },
      fills: {
        fills: [
          {
            paint: {
              type: 'image',
              imageHash: 'data:image/png;base64,AAAA',
              scaleMode: 'fill',
              scaling: 'pixelated',
            },
            opacity: 1,
            visible: true,
          },
        ],
      },
    });
    graph.addNode(rect);
    expect(serializeNodeToSvg(graph, rect.id).svg).toContain(
      ' image-rendering="pixelated"/></pattern>',
    );
  });

  it('emits one omitted outcome per dropped image attribute (fit / adjustments / crop / tileScale)', () => {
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
    // fit≠fill + non-neutral adjustments + non-identity crop + tileScale≠1 = 4 omitted outcomes.
    expect(droppedImageDetails(report)).toEqual([
      'image fit "cover" approximated as stretch',
      'image tone adjustments dropped',
      'image crop dropped',
      'image tile scale 2 dropped',
    ]);
    expect(report.outcomes.every((o) => o.nodeId === img.id)).toBe(true);
  });

  it('does not report crop for the identity transform or a neutral tileScale', () => {
    const graph = createStandaloneSceneGraph();
    const img = createNode('image', {
      transform: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
      image: {
        src: 'data:image/png;base64,AAAA',
        fit: 'fill',
        cropTransform: [1, 0, 0, 0, 1, 0], // identity, full image, no loss
        tileScale: 1, // neutral
      },
    });
    graph.addNode(img);

    const { report } = serializeNodeToSvg(graph, img.id);
    expect(droppedImageDetails(report)).toHaveLength(0);
    expect(report.outcomes).toEqual([{ kind: 'vector', nodeId: img.id }]);
  });
});
