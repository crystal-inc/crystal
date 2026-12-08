import { solidFill, hexToRgba } from '@repo/paint';
import { afterEach, describe, expect, it } from 'vitest';
import { buildTextDocFragment, createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { serializeNodeToSvg } from '@repo/engine/svg-export';
import {
  setActiveTextLayoutSource,
  type TextLayoutOccurrence,
} from '@repo/renderer/render-core/readback/activeTextLayoutSource';
import type { TextOutline } from '@repo/renderer/render-core/readback/textOutlines';
import { createTextGeometryProvider } from '@/features/editor/core/operations/textGeometryProvider';

const red = solidFill(hexToRgba('#ff0000'));
const blue = solidFill(hexToRgba('#0000ff'));

/** A two-paragraph text node: an unmarked run (node Fill), then a red run. */
function fixture() {
  const graph = createStandaloneSceneGraph();
  const node = createNode('text', {
    transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    fills: { fills: [blue] },
  });
  node.components.text!.doc = buildTextDocFragment([
    { runs: [{ text: 'Plain', marks: [] }] },
    {
      runs: [
        { text: 'Red', marks: [{ type: 'fills', attrs: { value: [red] } }] },
      ],
    },
  ]);
  graph.addNode(node);
  return { graph, node };
}

function outline(
  paragraph: number,
  span: number,
  rgba: number | null = null,
): TextOutline {
  return {
    paragraph,
    span,
    rgba,
    d: `M${paragraph} ${span}Z`,
    bounds: { x: 0, y: 0, width: 1, height: 1 },
  };
}

afterEach(() => setActiveTextLayoutSource(null));

describe('createTextGeometryProvider', () => {
  it('fills each outline with the paint of the span it belongs to', () => {
    const { graph, node } = fixture();
    setActiveTextLayoutSource({
      getLayoutSnapshot: () => null,
      getTextOutlinesForOccurrence: () => ({
        revision: 1,
        outlines: [outline(0, 0), outline(1, 0), outline(1, 0, 0x00ff0080)],
      }),
    });

    const runs = createTextGeometryProvider(graph).getTextOutlines(node.id);

    expect(runs?.map((run) => [run.d, run.fills])).toEqual([
      ['M0 0Z', [{ ...blue, referenceId: 'fill-0' }]],
      ['M1 0Z', [red]],
      // An authored decoration colour fills its own outline.
      ['M1 0Z', [solidFill({ r: 0, g: 1, b: 0, a: 128 / 255 })]],
    ]);
  });

  it('lays out the exact materialized occurrence, keyed as the serializer asked', () => {
    const { graph, node } = fixture();
    const asked: TextLayoutOccurrence[] = [];
    const occurrence = { key: 'instance/label', node };

    createTextGeometryProvider(graph, {
      getLayoutSnapshot: () => null,
      getTextOutlinesForOccurrence: (request) => {
        asked.push(request);
        return { revision: 1, outlines: [] };
      },
    }).getTextOutlines(node.id, occurrence);

    expect(asked).toEqual([occurrence]);
  });

  it('answers null when render-core cannot lay the text out, and the SVG reports the node', () => {
    const { graph, node } = fixture();
    const provider = createTextGeometryProvider(graph, {
      getLayoutSnapshot: () => null,
    });

    expect(provider.getTextOutlines(node.id)).toBeNull();
    const { svg, report } = serializeNodeToSvg(graph, node.id, {
      text: provider,
    });
    expect(svg).not.toContain('<path');
    expect(report.outcomes).toContainEqual(
      expect.objectContaining({
        nodeId: node.id,
        reason: expect.objectContaining({ code: 'text-outlines-deferred' }),
      }),
    );
  });
});
