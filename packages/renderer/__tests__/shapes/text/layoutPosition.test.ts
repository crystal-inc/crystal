import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { textSchema } from '@repo/engine/nodes/text/schema';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import {
  buildSelectionRects,
  mapPMPosToLayout,
  type CaretMarkLike,
} from '../../../src/shapes/text/layoutPosition';
import type { LayoutOptions } from '../../../src/shapes/text/types';

const NO_WRAP_OPTS: LayoutOptions = {
  boxWidth: 10_000,
  boxHeight: 10_000,
  autoResize: 'auto-both',
  verticalAlign: 'top',
  textTruncation: 'none',
  maxLines: null,
};

function makeFragmentFromPMJson(json: unknown): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const node = textSchema.nodeFromJSON(json);
  prosemirrorJSONToYXmlFragment(textSchema, node.toJSON(), fragment);
  return fragment;
}

function makeEmptyDocFragment(): Y.XmlFragment {
  const ydoc = new Y.Doc();
  const fragment = ydoc.get('t', Y.XmlFragment);
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, []),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
  return fragment;
}

describe('mapPMPosToLayout', () => {
  describe('caret height — character priority rules', () => {
    it('single-line text "Hello" fontSize 16, pmPos=1 (before H) uses the following char fontSize', () => {
      const fragment = makeFragmentFromPMJson({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                marks: [{ type: 'fontSize', attrs: { value: 16 } }],
                text: 'Hello',
              },
            ],
          },
        ],
      });
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      const caret = mapPMPosToLayout(1, layout, NO_WRAP_OPTS.boxWidth, null);
      expect(caret.line).toBe(0);
      expect(caret.x).toBe(0);
      expect(caret.fontSize).toBe(16);
      expect(caret.height).toBeCloseTo(19.2, 5); // 16 * 1.2
      expect(caret.y).toBe(layout.lines[0]!.y);
      // No explicit color mark — layout pipeline default is #000000.
      expect(caret.color).toBe('#000000');
    });

    it('inherits color from the run the caret-height rule sampled', () => {
      const fragment = makeFragmentFromPMJson({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                marks: [
                  { type: 'fontSize', attrs: { value: 16 } },
                  { type: 'color', attrs: { value: '#ff0000' } },
                ],
                text: 'Hi',
              },
            ],
          },
        ],
      });
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      const caret = mapPMPosToLayout(2, layout, NO_WRAP_OPTS.boxWidth, null);
      expect(caret.color).toBe('#ff0000');
    });

    it('single-line text "Hi" fontSize 24, pmPos at end uses preceding char fontSize', () => {
      const fragment = makeFragmentFromPMJson({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                marks: [{ type: 'fontSize', attrs: { value: 24 } }],
                text: 'Hi',
              },
            ],
          },
        ],
      });
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      // PM positions: 0 [doc] 1 (before H) 2 (between H/i) 3 (after i) 4 [/doc]
      const run = layout.lines[0]!.runs[0]!;
      const caret = mapPMPosToLayout(3, layout, NO_WRAP_OPTS.boxWidth, null);
      expect(caret.line).toBe(0);
      expect(caret.x).toBeCloseTo(run.width, 5);
      expect(caret.fontSize).toBe(24);
      expect(caret.height).toBeCloseTo(28.8, 5); // 24 * 1.2
    });
  });

  describe('empty doc — storedMarks fallback', () => {
    it('empty doc with storedMarks fontSize=20 returns fontSize=20, height=24', () => {
      const fragment = makeEmptyDocFragment();
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      const storedMarks: readonly CaretMarkLike[] = [
        textSchema.marks.fontSize!.create({ value: 20 }),
      ];
      const caret = mapPMPosToLayout(1, layout, NO_WRAP_OPTS.boxWidth, storedMarks);
      expect(caret.line).toBe(0);
      expect(caret.fontSize).toBe(20);
      expect(caret.height).toBeCloseTo(24, 5); // 20 * 1.2
    });

    it('empty doc without storedMarks falls back to fontSize=16, height=19.2, black caret', () => {
      const fragment = makeEmptyDocFragment();
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      const caret = mapPMPosToLayout(1, layout, NO_WRAP_OPTS.boxWidth, null);
      expect(caret.line).toBe(0);
      expect(caret.fontSize).toBe(16);
      expect(caret.height).toBeCloseTo(19.2, 5);
      expect(caret.color).toBe('#000000');
    });

    it('empty doc with storedMarks color returns that color', () => {
      const fragment = makeEmptyDocFragment();
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      const storedMarks: readonly CaretMarkLike[] = [
        textSchema.marks.color!.create({ value: '#00ff00' }),
      ];
      const caret = mapPMPosToLayout(1, layout, NO_WRAP_OPTS.boxWidth, storedMarks);
      expect(caret.color).toBe('#00ff00');
    });
  });

  describe('line-level pm offsets', () => {
    it('annotates each line with pmStart/pmEnd matching its run range', () => {
      const fragment = makeFragmentFromPMJson({
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Hi' }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'Yo' }] },
        ],
      });
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      expect(layout.lines).toHaveLength(2);
      expect(layout.lines[0]!.pmStart).toBe(1);
      expect(layout.lines[0]!.pmEnd).toBe(3);
      expect(layout.lines[1]!.pmStart).toBe(5);
      expect(layout.lines[1]!.pmEnd).toBe(7);
    });

    it('empty paragraph between two filled paragraphs gets pmStart=pmEnd at the empty paragraph position', () => {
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
      expect(layout.lines[0]!.pmStart).toBe(1);
      expect(layout.lines[0]!.pmEnd).toBe(2);
      // Empty paragraph sits between p1's close (3) and p3's open. Its content
      // starts at position 4 (one past its own open token at 3).
      expect(layout.lines[1]!.pmStart).toBe(4);
      expect(layout.lines[1]!.pmEnd).toBe(4);
      expect(layout.lines[2]!.pmStart).toBe(6);
      expect(layout.lines[2]!.pmEnd).toBe(7);
    });
  });

  describe('wrapping — trailing-position rule', () => {
    it('caret at end of first wrapped line stays on line 0, not line 1', () => {
      // Build a paragraph that wraps. With the estimator at 16px * 0.6 = 9.6
      // px/char, "hello world" is ~105.6px; "hello" alone is ~48px. Set
      // boxWidth small enough to force a wrap between "hello" and "world".
      const fragment = makeFragmentFromPMJson({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                marks: [{ type: 'fontSize', attrs: { value: 16 } }],
                text: 'hello world',
              },
            ],
          },
        ],
      });
      const opts: LayoutOptions = {
        ...NO_WRAP_OPTS,
        autoResize: 'fixed',
        boxWidth: 60, // forces wrap between hello and world
        boxHeight: 1000,
      };
      const layout = layoutTextDoc(fragment, opts);
      expect(layout.lines.length).toBeGreaterThanOrEqual(2);

      // pmPos at the wrap boundary (end of "hello" on line 0, start of "world"
      // on line 1) should map to line 0.
      const line0LastRun = layout.lines[0]!.runs.at(-1)!;
      const boundaryPos = line0LastRun.pmEnd;
      // Sanity: the boundary should also equal line[1]'s first run pmStart
      // (or be very close — wrap may consume whitespace).
      const caret = mapPMPosToLayout(boundaryPos, layout, opts.boxWidth, null);
      expect(caret.line).toBe(0);
    });
  });
});

describe('buildSelectionRects', () => {
  it('returns [] for a collapsed selection', () => {
    const fragment = makeFragmentFromPMJson({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', marks: [{ type: 'fontSize', attrs: { value: 16 } }], text: 'Hello' },
          ],
        },
      ],
    });
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    expect(buildSelectionRects(2, 2, layout, NO_WRAP_OPTS.boxWidth)).toEqual([]);
  });

  it('single-line selection returns one rect with x>=0, width>0, matching the line height', () => {
    const fragment = makeFragmentFromPMJson({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', marks: [{ type: 'fontSize', attrs: { value: 16 } }], text: 'Hello' },
          ],
        },
      ],
    });
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    // PM positions 2..4 selects "ell".
    const rects = buildSelectionRects(2, 4, layout, NO_WRAP_OPTS.boxWidth);
    expect(rects).toHaveLength(1);
    expect(rects[0]!.x).toBeGreaterThan(0);
    expect(rects[0]!.width).toBeGreaterThan(0);
    expect(rects[0]!.y).toBe(layout.lines[0]!.y);
    expect(rects[0]!.height).toBe(layout.lines[0]!.height);
  });

  it('passes from/to as either order (lo > hi swapped)', () => {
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
    const a = buildSelectionRects(4, 2, layout, NO_WRAP_OPTS.boxWidth);
    const b = buildSelectionRects(2, 4, layout, NO_WRAP_OPTS.boxWidth);
    expect(a).toEqual(b);
  });

  it('multi-line selection returns one rect per line touched', () => {
    const fragment = makeFragmentFromPMJson({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              marks: [{ type: 'fontSize', attrs: { value: 16 } }],
              text: 'hello world',
            },
          ],
        },
      ],
    });
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 60,
      boxHeight: 1000,
    };
    const layout = layoutTextDoc(fragment, opts);
    expect(layout.lines.length).toBeGreaterThanOrEqual(2);
    // Select from middle of line 0 to middle of line 1.
    const line0 = layout.lines[0]!;
    const line1 = layout.lines[1]!;
    const from = line0.pmStart + 1;
    const to = line1.pmStart + 1;
    const rects = buildSelectionRects(from, to, layout, opts.boxWidth);
    expect(rects).toHaveLength(2);
    expect(rects[0]!.y).toBe(line0.y);
    expect(rects[1]!.y).toBe(line1.y);
  });

  it('clips selection width to glyph bounds, not container edge', () => {
    const fragment = makeFragmentFromPMJson({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', marks: [{ type: 'fontSize', attrs: { value: 16 } }], text: 'Hi' },
          ],
        },
      ],
    });
    const opts: LayoutOptions = { ...NO_WRAP_OPTS, boxWidth: 500 };
    const layout = layoutTextDoc(fragment, opts);
    // Select all of "Hi" — PM 1..3.
    const rects = buildSelectionRects(1, 3, layout, opts.boxWidth);
    expect(rects).toHaveLength(1);
    expect(rects[0]!.width).toBeLessThan(100);
    expect(rects[0]!.width).toBeGreaterThan(0);
  });

  it('renders a 4px-wide marker on an empty line covered by the selection', () => {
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
    // Select from start of first paragraph to end of last — must cover the
    // empty paragraph in between.
    const rects = buildSelectionRects(1, 7, layout, NO_WRAP_OPTS.boxWidth);
    expect(rects).toHaveLength(3);
    const emptyMarker = rects[1]!;
    expect(emptyMarker.width).toBe(4);
    expect(emptyMarker.y).toBe(layout.lines[1]!.y);
    expect(emptyMarker.height).toBe(layout.lines[1]!.height);
  });
});
