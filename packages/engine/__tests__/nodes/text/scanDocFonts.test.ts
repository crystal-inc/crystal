import { hexToRgba, solidFill } from '@repo/paint';
import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { createTestNode } from '../../../src/testing';
import { textSchema } from '../../../src/nodes/text/schema';
import type { BaseNode } from '../../../src/nodes/types';
import {
  scanDocFonts,
  scanDocFontUsages,
  scanTextDocFonts,
  scanTextNodeFonts,
} from '../../../src/nodes/text/scanDocFonts';
import { textFragmentToPmJson } from '../../../src/nodes/text/textDocFragment';
import { scanTextStyles } from '../../../src/nodes/text/scanTextStyles';
import {
  nodeImageKeys,
  nodeImageKeysOfText,
} from '../../../src/nodes/imageKeys';

interface TextRun {
  text: string;
  marks?: Record<string, unknown>;
}

interface TextParagraph {
  runs: TextRun[];
  attrs?: Record<string, unknown>;
}

function makeTextNode(
  runs: TextRun[],
  following: TextParagraph[] = [],
): BaseNode {
  const node = createTestNode('text');
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const entries: TextParagraph[] = [{ runs }, ...following];
  const paragraphs = entries.map((paragraph) => {
    const pmRuns = paragraph.runs.map((run) => {
      const marks = Object.entries(run.marks ?? {}).map(([name, value]) =>
        textSchema.marks[name]!.create({ value }),
      );
      return textSchema.text(run.text, marks);
    });
    return textSchema.nodes.paragraph!.create(paragraph.attrs ?? null, pmRuns);
  });
  const doc = textSchema.nodes.doc!.create(null, paragraphs);
  prosemirrorJSONToYXmlFragment(textSchema, doc.toJSON(), fragment);
  const text = node.components.text;
  if (!text)
    throw new Error('Expected a text component in the scanner fixture');
  node.components.text = { ...text, doc: fragment };
  return node;
}

function makeScene(nodes: BaseNode[]): {
  getAllNodes(): ReadonlyMap<string, BaseNode>;
} {
  const map = new Map(nodes.map((n) => [n.id, n]));
  return { getAllNodes: () => map };
}

describe('document text scans', () => {
  it('returns no usage or styles for a non-text scene or a real empty paragraph', () => {
    const noText = makeScene([createTestNode('rect')]);
    expect(scanDocFonts(noText)).toEqual([]);
    expect(scanTextStyles(noText)).toEqual([]);

    const empty = makeScene([makeTextNode([])]);
    expect(scanDocFonts(empty)).toEqual([]);
  });

  it('dedupes fonts while retaining individual styles across the same runs, paragraphs and nodes', () => {
    const marked = makeTextNode(
      [
        {
          text: 'hello',
          marks: {
            fontFamily: 'Roboto',
            fontWeight: 700,
            fontSize: 24,
            fills: [solidFill(hexToRgba('#ff0000'))],
          },
        },
        {
          text: 'a',
          marks: {
            fontFamily: 'Inter',
            fontWeight: 400,
            fontStyle: 'normal',
            fontSize: 12,
          },
        },
        {
          text: 'b',
          marks: { fontFamily: 'Inter', fontWeight: 400, fontSize: 20 },
        },
      ],
      [
        {
          attrs: { textAlign: 'center' },
          runs: [
            { text: 'centered' },
            { text: 'bold', marks: { fontWeight: 700 } },
            {
              text: 'b',
              marks: {
                fontFamily: 'Inter',
                fontWeight: 400,
                fontStyle: 'italic',
              },
            },
          ],
        },
      ],
    );
    const unmarked = makeTextNode([{ text: 'abcd' }]);
    const otherFonts = makeTextNode([
      { text: 'one', marks: { fontFamily: 'Fira Sans' } },
      { text: 'two', marks: { fontFamily: 'Roboto', fontWeight: 500 } },
      {
        text: 'three',
        marks: { fontFamily: 'Georgia', fontWeight: 700, fontStyle: 'italic' },
      },
    ]);
    const scene = makeScene([
      marked,
      createTestNode('rect'),
      unmarked,
      createTestNode('frame'),
      otherFonts,
    ]);
    const fonts = scanDocFonts(scene);
    expect(fonts).toHaveLength(7);
    expect(fonts).toEqual(
      expect.arrayContaining([
        { family: 'Roboto', weight: 700, italic: false },
        { family: 'Inter', weight: 400, italic: false },
        { family: 'Inter', weight: 700, italic: false },
        { family: 'Inter', weight: 400, italic: true },
        { family: 'Fira Sans', weight: 400, italic: false },
        { family: 'Roboto', weight: 500, italic: false },
        { family: 'Georgia', weight: 700, italic: true },
      ]),
    );
    // The explicit Inter tuple in the shared scene must not mask a dropped default.
    expect(scanDocFonts(makeScene([unmarked]))).toEqual([
      { family: 'Inter', weight: 400, italic: false },
    ]);

    const samples = scanTextStyles(scene);
    expect(samples).toHaveLength(10);
    expect(samples[0]).toMatchObject({
      family: 'Roboto',
      weight: 700,
      size: 24,
      fills: [solidFill(hexToRgba('#ff0000'))],
      charCount: 5,
      textAlign: 'left',
    });
    expect(
      samples
        .slice(1, 3)
        .map(({ family, weight, size }) => ({ family, weight, size })),
    ).toEqual([
      { family: 'Inter', weight: 400, size: 12 },
      { family: 'Inter', weight: 400, size: 20 },
    ]);
    expect(samples[3]).toMatchObject({ textAlign: 'center', charCount: 8 });
    expect(samples[6]).toMatchObject({
      family: 'Inter',
      weight: 400,
      size: 16,
      fills: unmarked.components.fills?.fills,
      charCount: 4,
      lineHeight: null,
      letterSpacing: null,
      textCase: null,
    });
  });

  it('collects unique unicode codepoints under the tuple that owns each run', () => {
    const node = makeTextNode([
      { text: 'AاA', marks: { fontFamily: 'Roboto', fontWeight: 400 } },
      {
        text: '😀',
        marks: { fontFamily: 'Noto Color Emoji', fontWeight: 400 },
      },
    ]);

    expect(scanDocFontUsages(makeScene([node]))).toEqual([
      {
        family: 'Roboto',
        weight: 400,
        italic: false,
        codepoints: [0x41, 0x0627],
      },
      {
        family: 'Noto Color Emoji',
        weight: 400,
        italic: false,
        codepoints: [0x1f600],
      },
    ]);
  });
});

describe('scans of an already read body', () => {
  it('answer as the node scans do, without reading the body again', () => {
    const node = makeTextNode([
      { text: 'a', marks: { fontFamily: 'Roboto', fontWeight: 500 } },
      { text: 'b', marks: { fontStyle: 'italic' } },
    ]);
    const json = textFragmentToPmJson(node.components.text!.doc);
    // A frozen copy keeps the body apart from the node it described.
    const { text: _text, ...detached } = node.components;
    expect(scanTextDocFonts(json)).toEqual(scanTextNodeFonts(node));
    expect(
      nodeImageKeysOfText({ ...node, components: detached }, json),
    ).toEqual(nodeImageKeys(node));
  });

  it('finds an image paint inside the read body of a detached node', () => {
    const node = createTestNode('text');
    const json = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'x',
              marks: [
                {
                  type: 'fills',
                  attrs: {
                    value: [{ paint: { type: 'image', imageHash: 'in-text' } }],
                  },
                },
              ],
            },
          ],
        },
      ],
    };
    const { text: _text, ...detached } = node.components;
    expect(
      nodeImageKeysOfText({ ...node, components: detached }, json),
    ).toEqual(['in-text']);
  });
});
