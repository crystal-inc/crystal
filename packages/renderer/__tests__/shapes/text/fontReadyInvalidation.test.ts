import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph, createTestNode } from '@repo/engine/testing';
import { textSchema } from '@repo/engine/nodes';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { textNodeIdsUsingFont } from '../../../src/shapes/text/fontReadyInvalidation';

function addText(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  id: string,
  family: string,
  weight: number,
  italic: boolean,
  text = id,
): void {
  const node = createTestNode('text');
  node.id = id;
  const marks = [
    textSchema.marks.fontFamily!.create({ value: family }),
    textSchema.marks.fontWeight!.create({ value: weight }),
    textSchema.marks.fontStyle!.create({
      value: italic ? 'italic' : 'normal',
    }),
  ];
  const doc = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, [textSchema.text(text, marks)]),
  ]);
  prosemirrorJSONToYXmlFragment(
    textSchema,
    doc.toJSON(),
    node.components.text!.doc,
  );
  graph.addNode(node);
}

describe('textNodeIdsUsingFont', () => {
  it('returns only text nodes using the exact family, weight, and style tuple', () => {
    const graph = createStandaloneSceneGraph();
    addText(graph, 'match', 'Inter', 700, true);
    addText(graph, 'wrong-weight', 'Inter', 400, true);
    addText(graph, 'wrong-style', 'Inter', 700, false);
    addText(graph, 'wrong-family', 'Roboto', 700, true);
    const rect = createTestNode('rect');
    rect.id = 'not-text';
    graph.addNode(rect);

    expect(
      textNodeIdsUsingFont(graph, {
        family: 'Inter',
        weight: 700,
        italic: true,
      }),
    ).toEqual(['match']);
  });

  it('limits subset registration to nodes using codepoints in that subset', () => {
    const graph = createStandaloneSceneGraph();
    addText(graph, 'latin', 'Remote', 400, false, 'Hello');
    addText(graph, 'cyrillic', 'Remote', 400, false, 'Привет');

    expect(
      textNodeIdsUsingFont(graph, {
        family: 'Remote',
        weight: 400,
        italic: false,
        unicodeRanges: [[0x0000, 0x00ff]],
      }),
    ).toEqual(['latin']);
  });
});
