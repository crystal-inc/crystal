import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { textSchema } from '@repo/engine/nodes/text/schema';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { buildSelectionRects } from '../../../src/shapes/text/selectionRects';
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
