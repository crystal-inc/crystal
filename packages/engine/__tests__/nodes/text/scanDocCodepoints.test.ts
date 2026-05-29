import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { createNode } from '../../../src/nodes/factory';
import { textSchema } from '../../../src/nodes/text/schema';
import type { BaseNode } from '../../../src/nodes/types';
import {
  scanDocCodepoints,
  fontTupleKey,
  parseFontTupleKey,
} from '../../../src/nodes/text/scanDocCodepoints';

// Same helper shape as scanDocFonts.test.ts — build a Y.XmlFragment containing
// one paragraph whose runs are described as `{ text, marks? }` objects. Kept
// local rather than shared so each test file reads top-to-bottom without
// jumping across files.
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
  const node = createNode('text');
  if (node.components.text) {
    node.components.text = {
      ...node.components.text,
      doc: makeTextFragment(runs),
    };
  }
  return node;
}

function makeScene(nodes: BaseNode[]): { getAllNodes(): ReadonlyMap<string, BaseNode> } {
  const map = new Map(nodes.map((n) => [n.id, n]));
  return { getAllNodes: () => map };
}

const INTER_DEFAULT_KEY = fontTupleKey('Inter', 400, false);

describe('fontTupleKey', () => {
  it('formats family, weight, and italic-flag', () => {
    expect(fontTupleKey('Inter', 400, false)).toBe('Inter|400|normal');
    expect(fontTupleKey('Inter', 700, true)).toBe('Inter|700|italic');
  });
});

describe('parseFontTupleKey', () => {
  it('round-trips with fontTupleKey (incl. spaced / hyphenated families)', () => {
    const cases: ReadonlyArray<readonly [string, number, boolean]> = [
      ['Inter', 400, false],
      ['Noto Sans', 700, true],
      ['PT-Sans', 300, false],
    ];
    for (const [family, weight, italic] of cases) {
      expect(parseFontTupleKey(fontTupleKey(family, weight, italic))).toEqual({
        family,
        weight,
        italic,
      });
    }
  });

  it('returns null for a malformed key (missing segment)', () => {
    expect(parseFontTupleKey('Inter')).toBeNull();
    expect(parseFontTupleKey('Inter|400')).toBeNull();
    expect(parseFontTupleKey('')).toBeNull();
  });
});

describe('scanDocCodepoints', () => {
  it('returns an empty map when the scene contains no text nodes', () => {
    const rect = createNode('rect');
    const scene = makeScene([rect]);
    const result = scanDocCodepoints(scene);
    expect(result.size).toBe(0);
  });

  it('collects codepoints from a single run under the right tuple key', () => {
    const node = makeTextNode([
      { text: 'abc', marks: { fontFamily: 'Roboto', fontWeight: 700 } },
    ]);
    const scene = makeScene([node]);
    const result = scanDocCodepoints(scene);
    const key = fontTupleKey('Roboto', 700, false);
    expect(result.size).toBe(1);
    expect(result.get(key)).toEqual(new Set(['a', 'b', 'c'].map((c) => c.codePointAt(0)!)));
  });

  it('merges codepoints across multiple text nodes sharing a tuple', () => {
    const a = makeTextNode([{ text: 'abc', marks: { fontFamily: 'Inter' } }]);
    const b = makeTextNode([{ text: 'cde', marks: { fontFamily: 'Inter' } }]);
    const scene = makeScene([a, b]);
    const result = scanDocCodepoints(scene);
    const set = result.get(INTER_DEFAULT_KEY);
    expect(set).toBeDefined();
    expect(set).toEqual(new Set(['a', 'b', 'c', 'd', 'e'].map((c) => c.codePointAt(0)!)));
  });

  it('splits codepoints into separate buckets for distinct tuples', () => {
    const node = makeTextNode([
      { text: 'a', marks: { fontFamily: 'Inter', fontWeight: 400 } },
      { text: 'b', marks: { fontFamily: 'Roboto', fontWeight: 700 } },
      { text: 'c', marks: { fontFamily: 'Inter', fontWeight: 400, fontStyle: 'italic' } },
    ]);
    const scene = makeScene([node]);
    const result = scanDocCodepoints(scene);
    expect(result.size).toBe(3);
    expect(result.get(fontTupleKey('Inter', 400, false))).toEqual(new Set(['a'.codePointAt(0)!]));
    expect(result.get(fontTupleKey('Roboto', 700, false))).toEqual(new Set(['b'.codePointAt(0)!]));
    expect(result.get(fontTupleKey('Inter', 400, true))).toEqual(new Set(['c'.codePointAt(0)!]));
  });

  it('runs with no marks fall back to schema defaults (Inter / 400 / upright)', () => {
    const node = makeTextNode([{ text: 'xy' }]);
    const scene = makeScene([node]);
    const result = scanDocCodepoints(scene);
    expect(result.size).toBe(1);
    expect(result.get(INTER_DEFAULT_KEY)).toEqual(
      new Set(['x', 'y'].map((c) => c.codePointAt(0)!)),
    );
  });

  it('preserves astral codepoints via codePointAt (no split surrogates)', () => {
    // U+1F600 GRINNING FACE encoded as a UTF-16 surrogate pair.
    const node = makeTextNode([{ text: 'a\u{1F600}b', marks: { fontFamily: 'Inter' } }]);
    const scene = makeScene([node]);
    const result = scanDocCodepoints(scene);
    const set = result.get(INTER_DEFAULT_KEY);
    expect(set).toBeDefined();
    expect(set!.has(0x1f600)).toBe(true);
    expect(set!.has('a'.codePointAt(0)!)).toBe(true);
    expect(set!.has('b'.codePointAt(0)!)).toBe(true);
    // The high-surrogate code unit (0xD83D) MUST NOT leak in as a separate
    // codepoint — that's the surrogate-pair regression we're guarding.
    expect(set!.has(0xd83d)).toBe(false);
    expect(set!.has(0xde00)).toBe(false);
  });

  it('skips non-text nodes mixed in with text nodes', () => {
    const text = makeTextNode([{ text: 'x', marks: { fontFamily: 'Inter' } }]);
    const rect = createNode('rect');
    const frame = createNode('frame');
    const scene = makeScene([text, rect, frame]);
    const result = scanDocCodepoints(scene);
    expect(result.size).toBe(1);
    expect(result.get(INTER_DEFAULT_KEY)).toEqual(new Set(['x'.codePointAt(0)!]));
  });

  it('dedupes repeated codepoints within and across runs', () => {
    const node = makeTextNode([
      { text: 'aaaa', marks: { fontFamily: 'Inter' } },
      { text: 'aaa', marks: { fontFamily: 'Inter' } },
    ]);
    const scene = makeScene([node]);
    const result = scanDocCodepoints(scene);
    expect(result.get(INTER_DEFAULT_KEY)).toEqual(new Set(['a'.codePointAt(0)!]));
  });
});
