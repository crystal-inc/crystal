import { expect, it } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import {
  makeFragmentFromSpec,
  NO_WRAP_OPTS,
  type ParagraphSpec,
} from './_fixtures';

const paragraph = (
  text: string,
  attrs?: ParagraphSpec['attrs'],
): ParagraphSpec => ({
  type: 'paragraph',
  attrs,
  runs: [{ text }],
});

it('starts each list at its own first item and keeps ordinary paragraphs unmarked', () => {
  const layout = layoutTextDoc(
    makeFragmentFromSpec([
      paragraph('Intro'),
      {
        type: 'bullet_list',
        items: [{ paragraphs: [paragraph('Only bullet')] }],
      },
      {
        type: 'ordered_list',
        items: [{ paragraphs: [paragraph('Only number')] }],
      },
      paragraph('Outro'),
    ]),
    NO_WRAP_OPTS,
  );
  expect(layout.lines[0]!.listPrefix).toBeNull();
  expect(layout.lines[3]!.listPrefix).toBeNull();
  expect(layout.lines.map((line) => line.listPrefix?.glyph ?? null)).toEqual([
    null,
    '\u2022',
    '1.',
    null,
  ]);
});

it('uses one prefix per item and keeps paragraph and list spacing independent', () => {
  const layout = layoutTextDoc(
    makeFragmentFromSpec([
      {
        type: 'bullet_list',
        items: [
          {
            attrs: { listSpacing: 5 },
            paragraphs: [
              paragraph('First'),
              paragraph('Continuation', { paragraphSpacing: 10 }),
            ],
          },
          {
            attrs: { listSpacing: 5 },
            paragraphs: [paragraph('Second bullet')],
          },
        ],
      },
      {
        type: 'ordered_list',
        items: [
          {
            attrs: { listSpacing: 20 },
            paragraphs: [paragraph('First number')],
          },
          {
            attrs: { listSpacing: 20 },
            paragraphs: [paragraph('Second number')],
          },
        ],
      },
    ]),
    NO_WRAP_OPTS,
  );
  expect(layout.lines[1]!.listPrefix).toBeNull();
  expect(
    layout.lines.map((line) => [
      line.listPrefix?.glyph ?? null,
      line.spacingAbove,
    ]),
  ).toEqual([
    ['\u2022', 0],
    [null, 10],
    ['\u2022', 5],
    ['1.', 0],
    ['2.', 20],
  ]);
});
