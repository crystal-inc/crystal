// @vitest-environment jsdom
import { solidFill, hexToRgba } from '@repo/paint';
import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { buildTextDocFragment } from '../../src/nodes/text/buildTextDocFragment';
import {
  serializeNodeToSvg,
  serializeNodeToSvgWithImages,
} from '../../src/svg-export/serialize';
import type {
  TextGeometryProvider,
  TextOutlineRun,
} from '../../src/svg-export/types';
import { uniformValue } from '@repo/shared';

const BOX = { x: 0, y: 0, width: 10, height: 10 };

function outline(d: string, ...colors: string[]): TextOutlineRun {
  return {
    d,
    fills: colors.map((color) => solidFill(hexToRgba(color))),
    bounds: BOX,
  };
}

function textScene(
  strokes?: NonNullable<Parameters<typeof createNode>[1]>['strokes'],
) {
  const graph = createStandaloneSceneGraph();
  const node = createNode('text', {
    transform: { x: 0, y: 0, width: 200, height: 60, rotation: 0 },
    ...(strokes ? { strokes } : {}),
  });
  graph.addNode(node);
  return { graph, node };
}

function paths(svg: string): Element[] {
  const document = new DOMParser().parseFromString(svg, 'image/svg+xml');
  return Array.from(document.querySelectorAll('path'));
}

describe('serializeNodeToSvg — text is drawn as its outlines', () => {
  it('draws each outline as a path in each of its Fill layers', () => {
    const { graph, node } = textScene();
    const provider: TextGeometryProvider = {
      getTextOutlines: () => [
        outline('M0 0L4 0L4 4Z', '#111111'),
        outline('M5 0L9 0L9 4Z', '#ff0000', '#0000ff'),
      ],
    };

    const { svg, report } = serializeNodeToSvg(graph, node.id, {
      text: provider,
    });

    expect(
      paths(svg).map((path) => [
        path.getAttribute('d'),
        path.getAttribute('fill'),
      ]),
    ).toEqual([
      ['M0 0L4 0L4 4Z', '#111111'],
      ['M5 0L9 0L9 4Z', '#ff0000'],
      ['M5 0L9 0L9 4Z', '#0000ff'],
    ]);
    expect(report.outcomes).toContainEqual({ kind: 'vector', nodeId: node.id });
  });

  it('outlines each shape once, on its top Fill layer, and reports alignment honestly', () => {
    const { graph, node } = textScene({
      strokes: [
        {
          paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
          weight: uniformValue(4),
          opacity: 0.5,
          position: 'outside',
          visible: true,
        },
      ],
    });

    const { svg, report } = serializeNodeToSvg(graph, node.id, {
      text: {
        getTextOutlines: () => [outline('M0 0L4 0Z', '#111111', '#222222')],
      },
    });

    expect(
      paths(svg).map((path) => [
        path.getAttribute('fill'),
        path.getAttribute('stroke'),
        path.getAttribute('stroke-width'),
      ]),
    ).toEqual([
      ['#111111', null, null],
      ['#222222', '#ff0000', '4'],
    ]);
    expect(report.outcomes).toContainEqual({
      kind: 'approximated',
      nodeId: node.id,
      reason: {
        code: 'stroke-alignment-approximated',
        detail: 'outside stroke approximated as SVG center stroke',
      },
    });
  });

  it('leaves out text it cannot lay out and says so', () => {
    const { graph, node } = textScene();

    const { svg, report } = serializeNodeToSvg(graph, node.id, {
      text: { getTextOutlines: () => null },
    });

    expect(paths(svg)).toEqual([]);
    expect(report.outcomes).toContainEqual(
      expect.objectContaining({
        kind: 'omitted',
        nodeId: node.id,
        reason: expect.objectContaining({ code: 'text-outlines-deferred' }),
      }),
    );
  });
});

it('outlines text at the exported revision while loading a sibling image', async () => {
  const graph = createStandaloneSceneGraph();
  const frame = createNode('frame');
  graph.addNode(frame);
  const text = createNode('text');
  text.components.text!.doc = buildTextDocFragment([
    { runs: [{ text: 'First revision', marks: [] }] },
  ]);
  graph.addNode(text, frame.id);
  const image = createNode('image');
  image.components.image!.src = 'a'.repeat(64);
  graph.addNode(image, frame.id);
  let revision = 'M0 0L1 1Z';
  const provider: TextGeometryProvider = {
    getTextOutlines: () => [outline(revision, '#000000')],
  };

  const job = serializeNodeToSvgWithImages(
    graph,
    frame.id,
    { text: provider },
    () => {
      revision = 'M9 9L8 8Z';
      return null;
    },
  );

  expect((await job).svg).toContain('d="M0 0L1 1Z"');
});
