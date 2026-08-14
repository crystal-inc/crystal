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
                attrs: { value: 700, variableRef: null },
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
                  variableRef: 'var.heading.size',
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
      variableRef: 'var.heading.size',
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
                  variableRef: null,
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
                  attrs: { value: 16, variableRef: null },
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
                  attrs: { value: 24, variableRef: null },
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
