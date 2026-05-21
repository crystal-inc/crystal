import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { textSchema } from '@repo/engine/nodes/text/schema';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import {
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

    it('empty doc without storedMarks falls back to fontSize=16, height=19.2', () => {
      const fragment = makeEmptyDocFragment();
      const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
      const caret = mapPMPosToLayout(1, layout, NO_WRAP_OPTS.boxWidth, null);
      expect(caret.line).toBe(0);
      expect(caret.fontSize).toBe(16);
      expect(caret.height).toBeCloseTo(19.2, 5);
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
