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
import {
  nodeImageKeys,
  nodeImageKeysOfText,
} from '../../../src/nodes/imageKeys';

// Build a Y.XmlFragment carrying one paragraph whose runs are described as
// `{ text, marks? }` objects — same idea as the layout-fixture helper but
// the scanner-side tests want a minimal local definition so the test reads
// without flipping files.
function makeTextFragment(
  runs: Array<{ text: string; marks?: Record<string, unknown> }>,
): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const pmRuns = runs.map((r) => {
    const marks = Object.entries(r.marks ?? {}).map(([name, value]) =>
      textSchema.marks[name]!.create({ value }),
    );
    return textSchema.text(r.text, marks);
  });
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, pmRuns),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
  return fragment;
}

function makeTextNode(
  runs: Array<{ text: string; marks?: Record<string, unknown> }>,
): BaseNode {
  const node = createTestNode('text');
  // createTestNode wires a fresh Y.XmlFragment under text.doc; swap in ours.
  if (node.components.text) {
    node.components.text = {
      ...node.components.text,
      doc: makeTextFragment(runs),
    };
  }
  return node;
}

function makeScene(nodes: BaseNode[]): {
  getAllNodes(): ReadonlyMap<string, BaseNode>;
} {
  const map = new Map(nodes.map((n) => [n.id, n]));
  return { getAllNodes: () => map };
}

describe('scanDocFonts', () => {
  it('returns empty when no text nodes exist', () => {
    const rect = createTestNode('rect');
    const scene = makeScene([rect]);
    expect(scanDocFonts(scene)).toEqual([]);
  });

  it('extracts (family, weight, italic) tuples from a single run', () => {
    const node = makeTextNode([
      { text: 'hello', marks: { fontFamily: 'Roboto', fontWeight: 700 } },
    ]);
    const scene = makeScene([node]);
    const used = scanDocFonts(scene);
    expect(used).toEqual([{ family: 'Roboto', weight: 700, italic: false }]);
  });

  it('dedupes identical (family, weight, italic) across runs and paragraphs', () => {
    const node = makeTextNode([
      { text: 'a', marks: { fontFamily: 'Inter', fontWeight: 400 } },
      { text: 'b', marks: { fontFamily: 'Inter', fontWeight: 400 } },
      { text: 'c', marks: { fontFamily: 'Inter', fontWeight: 400 } },
    ]);
    const scene = makeScene([node]);
    const used = scanDocFonts(scene);
    expect(used).toEqual([{ family: 'Inter', weight: 400, italic: false }]);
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

  it('treats italic vs upright as distinct tuples', () => {
    const node = makeTextNode([
      {
        text: 'a',
        marks: { fontFamily: 'Inter', fontWeight: 400, fontStyle: 'normal' },
      },
      {
        text: 'b',
        marks: { fontFamily: 'Inter', fontWeight: 400, fontStyle: 'italic' },
      },
    ]);
    const scene = makeScene([node]);
    const used = scanDocFonts(scene);
    expect(used).toHaveLength(2);
    expect(used).toContainEqual({
      family: 'Inter',
      weight: 400,
      italic: false,
    });
    expect(used).toContainEqual({ family: 'Inter', weight: 400, italic: true });
  });

  it('runs with no marks fall back to schema defaults (Inter / 400 / upright)', () => {
    const node = makeTextNode([{ text: 'plain' }]);
    const scene = makeScene([node]);
    const used = scanDocFonts(scene);
    expect(used).toEqual([{ family: 'Inter', weight: 400, italic: false }]);
  });

  it('partial marks fill in: weight mark present, family + style fall back to defaults', () => {
    const node = makeTextNode([{ text: 'bold', marks: { fontWeight: 700 } }]);
    const scene = makeScene([node]);
    const used = scanDocFonts(scene);
    expect(used).toEqual([{ family: 'Inter', weight: 700, italic: false }]);
  });

  it('walks multiple text nodes across the scene', () => {
    const a = makeTextNode([{ text: 'one', marks: { fontFamily: 'Inter' } }]);
    const b = makeTextNode([
      { text: 'two', marks: { fontFamily: 'Roboto', fontWeight: 500 } },
    ]);
    const c = makeTextNode([
      {
        text: 'three',
        marks: { fontFamily: 'Georgia', fontWeight: 700, fontStyle: 'italic' },
      },
    ]);
    const scene = makeScene([a, b, c]);
    const used = scanDocFonts(scene);
    expect(used).toHaveLength(3);
    expect(used).toContainEqual({
      family: 'Inter',
      weight: 400,
      italic: false,
    });
    expect(used).toContainEqual({
      family: 'Roboto',
      weight: 500,
      italic: false,
    });
    expect(used).toContainEqual({
      family: 'Georgia',
      weight: 700,
      italic: true,
    });
  });

  it('skips non-text nodes mixed in with text nodes', () => {
    const text = makeTextNode([{ text: 'x', marks: { fontFamily: 'Inter' } }]);
    const rect = createTestNode('rect');
    const frame = createTestNode('frame');
    const scene = makeScene([text, rect, frame]);
    const used = scanDocFonts(scene);
    expect(used).toEqual([{ family: 'Inter', weight: 400, italic: false }]);
  });

  it('empty paragraph (no text runs) contributes nothing', () => {
    const node = makeTextNode([]);
    const scene = makeScene([node]);
    expect(scanDocFonts(scene)).toEqual([]);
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
    expect(nodeImageKeysOfText({ ...node, components: detached }, json)).toEqual([
      'in-text',
    ]);
  });
});
