import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { textSchema } from '@repo/engine/nodes';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import type { LayoutOptions } from '../../../src/shapes/text/types';

const NO_WRAP_OPTS: LayoutOptions = {
  boxWidth: 1000,
  boxHeight: 1000,
  autoResize: 'auto-both',
  verticalAlign: 'top',
  textTruncation: 'none',
  maxLines: null,
};

function makeFragment(): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, textSchema.text('Hello world')),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
  return fragment;
}

function makeFragmentFromPMJson(json: unknown): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const node = textSchema.nodeFromJSON(json);
  prosemirrorJSONToYXmlFragment(textSchema, node.toJSON(), fragment);
  return fragment;
}

describe('layoutTextDoc', () => {
  it('produces one line per paragraph for short single-line text', () => {
    const fragment = makeFragment();
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    expect(layout.lines).toHaveLength(1);
    expect(layout.lines[0]!.runs[0]!.text).toBe('Hello world');
  });

  it('reports total inline and block size', () => {
    const fragment = makeFragment();
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    expect(layout.inlineSize).toBeGreaterThan(0);
    expect(layout.blockSize).toBeGreaterThan(0);
  });

  describe('pm offsets on layout runs', () => {
    it('annotates a single-text-run paragraph with pmStart=1, pmEnd=1+text.length', () => {
      const fragment = makeFragmentFromPMJson({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'Hello' }],
          },
        ],
      });
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      const run = layout.lines[0]!.runs[0]!;
      expect(run.text).toBe('Hello');
      expect(run.pmStart).toBe(1);
      expect(run.pmEnd).toBe(6);
    });

    it('annotates consecutive same-paragraph runs with contiguous PM ranges', () => {
      const fragment = makeFragmentFromPMJson({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Hi ' },
              {
                type: 'text',
                marks: [{ type: 'fontWeight', attrs: { value: 700 } }],
                text: 'bold',
              },
            ],
          },
        ],
      });
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      const runs = layout.lines[0]!.runs;
      expect(runs).toHaveLength(2);
      expect(runs[0]!.text).toBe('Hi ');
      expect(runs[0]!.pmStart).toBe(1);
      expect(runs[0]!.pmEnd).toBe(4);
      expect(runs[1]!.text).toBe('bold');
      expect(runs[1]!.pmStart).toBe(4);
      expect(runs[1]!.pmEnd).toBe(8);
    });

    it('annotates the second paragraph past the first paragraph-close+open tokens', () => {
      // Two paragraphs: [p1 "Hi"] [p2 "Yo"]
      // PM positions (each paragraph contributes 2 structural tokens + text length):
      //   0  before p1 opens
      //   1  inside p1 before "H"   ← p1 text run pmStart
      //   2  between "H" and "i"
      //   3  inside p1 after "i"    ← p1 text run pmEnd
      //   4  after p1 close (between paragraphs)
      //   5  inside p2 before "Y"   ← p2 text run pmStart
      //   6  between "Y" and "o"
      //   7  inside p2 after "o"    ← p2 text run pmEnd
      //   8  after p2 close
      const fragment = makeFragmentFromPMJson({
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Hi' }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'Yo' }] },
        ],
      });
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      expect(layout.lines).toHaveLength(2);
      expect(layout.lines[0]!.runs[0]!.pmStart).toBe(1);
      expect(layout.lines[0]!.runs[0]!.pmEnd).toBe(3);
      expect(layout.lines[1]!.runs[0]!.pmStart).toBe(5);
      expect(layout.lines[1]!.runs[0]!.pmEnd).toBe(7);
      // Line-level pmStart/pmEnd mirror the first/last run on each line.
      expect(layout.lines[0]!.pmStart).toBe(1);
      expect(layout.lines[0]!.pmEnd).toBe(3);
      expect(layout.lines[1]!.pmStart).toBe(5);
      expect(layout.lines[1]!.pmEnd).toBe(7);
    });

    it('annotates an empty paragraph line with pmStart === pmEnd at the paragraph content position', () => {
      // Doc: [doc] [p1 "a"] [p2 (empty)] [p3 "b"]
      // PM positions: 0  1  2     3      4         5  6  7
      //                  ^a^pCl ^pOp           ^pCl/pOp ^b^
      // p2's content position is 4 — empty paragraph means pmStart === pmEnd.
      const fragment = makeFragmentFromPMJson({
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'a' }] },
          { type: 'paragraph', content: [] },
          { type: 'paragraph', content: [{ type: 'text', text: 'b' }] },
        ],
      });
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      expect(layout.lines).toHaveLength(3);
      expect(layout.lines[1]!.runs).toHaveLength(0);
      expect(layout.lines[1]!.pmStart).toBe(4);
      expect(layout.lines[1]!.pmEnd).toBe(4);
    });

    // Known issue — see the TODO in `packages/renderer/src/shapes/text/wrap.ts`
    // ("text/wrap"). textCase transforms that change glyph count desync
    // charIndex from source-text positions, so pmEnd on the resulting
    // LayoutRun overshoots the source PM range. The source text 'straße'
    // (6 code units, source PM range [1, 7)) uppercases to 'STRASSE' (7 code
    // units), and the current wrap pipeline accounts charIndex in transformed
    // coordinates so pmEnd lands at 8 instead of 7. Pinned here so the fix
    // has a clear test to update.
    it('textCase upper grows ß → SS — known issue, pmEnd overshoots', () => {
      const fragment = makeFragmentFromPMJson({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                marks: [{ type: 'textCase', attrs: { value: 'upper' } }],
                text: 'straße',
              },
            ],
          },
        ],
      });
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      const run = layout.lines[0]!.runs[0]!;
      expect(run.text).toBe('STRASSE');
      expect(run.pmStart).toBe(1);
      // Source PM range is [1, 7) (text 'straße' has length 6). Current
      // behaviour pins pmEnd to 8 — the overshoot caused by ß → SS expanding
      // the transformed text by one code unit.
      expect(run.pmEnd).toBe(8);
    });

    it('accounts for list_item + paragraph open tokens', () => {
      // Doc: [doc] [bullet_list] [list_item] [paragraph] "ab" [/p] [/li] [/bl]
      // Positions:   0       1            2          3      3..5
      // The "ab" text run gets pmStart=3, pmEnd=5.
      const fragment = makeFragmentFromPMJson({
        type: 'doc',
        content: [
          {
            type: 'bullet_list',
            content: [
              {
                type: 'list_item',
                content: [
                  { type: 'paragraph', content: [{ type: 'text', text: 'ab' }] },
                ],
              },
            ],
          },
        ],
      });
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      const run = layout.lines[0]!.runs[0]!;
      expect(run.text).toBe('ab');
      expect(run.pmStart).toBe(3);
      expect(run.pmEnd).toBe(5);
    });
  });
});
