import { describe, expect, it } from 'vitest';
import {
  buildTextDocFragment,
  textFragmentToPmJson,
  textSchema,
  type BaseNode,
  type TextDocParagraph,
} from '@repo/engine/nodes';
import { MIXED } from '@/features/editor/core/utils/mixed';
import {
  readTextMarkSources,
  readTextNodeValues,
  reduceTextNodeValues,
  resolveTextParagraphAt,
} from '@/features/editor/core/text-creation-properties/textValueReader';
import { createTestNode } from '@repo/engine/testing';

function textNode(paragraphs: readonly TextDocParagraph[]): BaseNode {
  const node = createTestNode('text');
  const text = node.components.text;
  if (!text) throw new Error('text component missing');

  return {
    ...node,
    components: {
      ...node.components,
      text: {
        ...text,
        doc: buildTextDocFragment(paragraphs),
      },
    },
  };
}

describe('textValueReader', () => {
  it('reads only marks inside an exact range', () => {
    const node = textNode([
      {
        runs: [
          {
            text: 'bold',
            marks: [
              {
                type: 'fontWeight',
                attrs: { value: 700, tokenRef: null },
              },
            ],
          },
          { text: 'regular', marks: [] },
        ],
      },
    ]);

    expect(
      readTextNodeValues(node, {
        kind: 'range',
        from: 1,
        to: 5,
      })?.fontWeight,
    ).toBe(700);
  });

  it('resolves the paragraph containing a cursor', () => {
    const node = textNode([
      { attrs: { textAlign: 'left' }, runs: [{ text: 'first', marks: [] }] },
      { attrs: { textAlign: 'right' }, runs: [{ text: 'second', marks: [] }] },
    ]);
    const text = node.components.text;
    if (!text) throw new Error('text component missing');
    const doc = textSchema.nodeFromJSON(textFragmentToPmJson(text.doc));

    expect(resolveTextParagraphAt(doc, 9)?.attrs.textAlign).toBe('right');
  });

  it('reads paragraph spacing over the painted gaps, the first paragraph only alone', () => {
    // Positions: "one" 0..5, "two" 5..10, "three" 10..17.
    const node = textNode(
      [0, 12, 12].map((paragraphSpacing, index) => ({
        attrs: { paragraphSpacing },
        runs: [{ text: ['one', 'two', 'three'][index]!, marks: [] }],
      })),
    );
    const spacing = (mode: Parameters<typeof readTextNodeValues>[1]) =>
      readTextNodeValues(node, mode)?.paragraphSpacing;

    expect(spacing({ kind: 'whole' })).toBe(12);
    expect(spacing({ kind: 'range', from: 1, to: 8 })).toBe(12);
    expect(spacing({ kind: 'cursor', pos: 2 })).toBe(0);
    expect(spacing({ kind: 'range', from: 1, to: 3 })).toBe(0);

    const differing = textNode(
      [0, 12, 8].map((paragraphSpacing) => ({
        attrs: { paragraphSpacing },
        runs: [{ text: 'x', marks: [] }],
      })),
    );
    expect(
      readTextNodeValues(differing, { kind: 'whole' })?.paragraphSpacing,
    ).toBe(MIXED);
  });

  it('retains mark provenance for later sticky-property resolution', () => {
    const node = textNode([
      {
        runs: [
          {
            text: 'bound',
            marks: [
              {
                type: 'fontSize',
                attrs: {
                  value: 24,
                  tokenRef: 'var.heading.size',
                },
              },
            ],
          },
        ],
      },
    ]);
    const text = node.components.text;
    if (!text) throw new Error('text component missing');
    const doc = textSchema.nodeFromJSON(textFragmentToPmJson(text.doc));
    const run = doc.firstChild?.firstChild;
    if (!run?.isText) throw new Error('text run missing');

    expect(readTextMarkSources(run.marks).get('fontSize')).toEqual({
      value: 24,
      tokenRef: 'var.heading.size',
    });
  });

  it('treats absent letter spacing as exact zero percent', () => {
    const node = textNode([
      {
        runs: [
          { text: 'plain', marks: [] },
          {
            text: 'explicit',
            marks: [
              {
                type: 'letterSpacing',
                attrs: {
                  value: { unit: 'percent', value: 0 },
                  tokenRef: null,
                },
              },
            ],
          },
        ],
      },
    ]);

    expect(readTextNodeValues(node, { kind: 'whole' })?.letterSpacing).toEqual({
      unit: 'percent',
      value: 0,
    });
  });

  it('reduces multiple node reads without hiding a mixed field', () => {
    const first = readTextNodeValues(
      textNode([
        {
          runs: [
            {
              text: 'a',
              marks: [
                {
                  type: 'fontSize',
                  attrs: { value: 16, tokenRef: null },
                },
              ],
            },
          ],
        },
      ]),
      { kind: 'whole' },
    );
    const second = readTextNodeValues(
      textNode([
        {
          runs: [
            {
              text: 'b',
              marks: [
                {
                  type: 'fontSize',
                  attrs: { value: 24, tokenRef: null },
                },
              ],
            },
          ],
        },
      ]),
      { kind: 'whole' },
    );
    if (!first || !second) throw new Error('text reads missing');

    expect(reduceTextNodeValues([first, second])?.fontSize).toBe(MIXED);
  });
});
