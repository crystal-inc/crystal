import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { DEFAULT_TEXT_PRESET } from '../../../src/nodes/presets';
import type { Fill } from '@repo/paint';
import { createInitialTextDoc } from '../../../src/nodes/text/createInitialTextDoc';
import { editDetachedTextBody } from '../../../src/nodes/text/textBody';
import {
  readTextRangeFills,
  readTextFillRuns,
  resolveTextRunFills,
} from '../../../src/nodes/text/textFills';

const black: Fill[] = [
  {
    referenceId: 'base',
    paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
    opacity: 1,
    visible: true,
  },
];
const red: Fill[] = [
  {
    referenceId: 'red',
    paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
    opacity: 0.5,
    visible: true,
  },
];

describe('text fills', () => {
  it('distinguishes explicit transparent glyphs from inherited defaults', () => {
    expect(resolveTextRunFills(undefined, black)).toEqual(black);
    expect(
      resolveTextRunFills([{ type: 'fills', attrs: { value: [] } }], black),
    ).toEqual([]);
  });
  it('reads mixed inherited and marked ranges and returns exact effective runs', () => {
    const doc = new Y.Doc().getXmlFragment('text');
    createInitialTextDoc(DEFAULT_TEXT_PRESET, doc, undefined, 'abcd');
    editDetachedTextBody(doc, (body) =>
      body.applyMark('fills', red, { range: { from: 2, to: 4 } }),
    );
    expect(readTextRangeFills(doc, black)).toBeUndefined();
    expect(readTextRangeFills(doc, black, { from: 2, to: 4 })).toEqual(red);
    expect(readTextFillRuns(doc, black)).toEqual([
      { from: 1, to: 2, fills: black, inherited: true },
      { from: 2, to: 4, fills: red, inherited: false },
      { from: 4, to: 5, fills: black, inherited: true },
    ]);
  });
});

it('includes empty paragraph inheritance when reading a whole text Fill selection', async () => {
  const { createStandaloneTextFragment } =
    await import('../../../src/nodes/text/textDocFragment');
  const doc = createStandaloneTextFragment({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'red',
            marks: [{ type: 'fills', attrs: { value: red } }],
          },
        ],
      },
      { type: 'paragraph' },
    ],
  });
  expect(readTextRangeFills(doc, black)).toBeUndefined();
});
