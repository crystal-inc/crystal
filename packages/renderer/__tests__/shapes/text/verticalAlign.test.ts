import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import type { LayoutOptions } from '../../../src/shapes/text/types';
import {
  makeFragmentFromParagraphs,
  makeFragmentFromSpec,
  NO_WRAP_OPTS,
} from './_fixtures';

const FIXED: LayoutOptions = {
  ...NO_WRAP_OPTS,
  autoResize: 'fixed',
  boxWidth: 1000,
  boxHeight: 100,
};

describe('layoutTextDoc — verticalAlign', () => {
  it('aligns a single line in a fixed box and leaves growing boxes at the top', () => {
    const fragment = makeFragmentFromParagraphs(['hi']);
    const [top] = layoutTextDoc(fragment, FIXED).lines;
    const [middle] = layoutTextDoc(fragment, {
      ...FIXED,
      verticalAlign: 'middle',
    }).lines;
    const [bottom] = layoutTextDoc(fragment, {
      ...FIXED,
      verticalAlign: 'bottom',
    }).lines;

    expect(top!.blockStart).toBe(0);
    expect(middle!.blockStart).toBeCloseTo((100 - middle!.blockSize) / 2, 3);
    expect(bottom!.blockStart + bottom!.blockSize).toBeCloseTo(100, 3);

    const exact = layoutTextDoc(fragment, {
      ...FIXED,
      boxHeight: 19.2,
      verticalAlign: 'middle',
    });
    expect(exact.lines[0]!.blockStart).toBeCloseTo(0, 3);

    const autoHeight = layoutTextDoc(fragment, {
      ...FIXED,
      autoResize: 'auto-height',
      verticalAlign: 'middle',
    });
    const bottomAutoHeight = layoutTextDoc(fragment, {
      ...NO_WRAP_OPTS,
      autoResize: 'auto-height',
      boxHeight: 1000,
      verticalAlign: 'bottom',
    });
    const autoBoth = layoutTextDoc(fragment, {
      ...FIXED,
      autoResize: 'auto-both',
      verticalAlign: 'bottom',
    });
    expect(autoHeight.lines[0]!.blockStart).toBe(0);
    expect(bottomAutoHeight.lines[0]!.blockStart).toBe(0);
    expect(autoBoth.lines[0]!.blockStart).toBe(0);
  });

  it('keeps overflowing fixed text at its unshifted block position for every alignment', () => {
    const fragment = makeFragmentFromParagraphs(['A', 'B', 'C', 'D']);
    for (const verticalAlign of ['top', 'middle', 'bottom'] as const) {
      const layout = layoutTextDoc(fragment, {
        ...FIXED,
        boxHeight: 10,
        verticalAlign,
      });
      expect(layout.lines).toHaveLength(4);
      expect(layout.lines[0]!.blockStart).toBe(0);
      expect(layout.lines.every((line) => line.blockStart >= 0)).toBe(true);
    }
  });

  it('centers empty paragraphs and shifts every line of a block together', () => {
    const empty = makeFragmentFromParagraphs(['']);
    const centered = { ...FIXED, verticalAlign: 'middle' } as const;
    const emptyLayout = layoutTextDoc(empty, { ...centered, boxHeight: 200 });
    expect(emptyLayout.lines).toHaveLength(1);
    const [emptyLine] = emptyLayout.lines;
    expect(emptyLine!.runs).toHaveLength(0);
    expect(emptyLine!.blockStart).toBeCloseTo(
      (200 - emptyLine!.blockSize) / 2,
      3,
    );

    const block = makeFragmentFromSpec([
      {
        type: 'paragraph',
        attrs: { paragraphSpacing: 20 },
        runs: [{ text: 'A' }],
      },
      { type: 'paragraph', runs: [{ text: 'B' }] },
      {
        type: 'paragraph',
        attrs: { paragraphSpacing: 20 },
        runs: [{ text: 'C' }],
      },
    ]);
    const layout = layoutTextDoc(block, { ...centered, boxHeight: 500 });
    expect(layout.lines).toHaveLength(3);
    const [first, second, last] = layout.lines;
    expect(second!.blockStart - first!.blockStart).toBeCloseTo(
      first!.blockSize,
      3,
    );
    expect(last!.blockStart - second!.blockStart).toBeCloseTo(
      second!.blockSize + 20,
      3,
    );
    const contentHeight =
      last!.blockStart - first!.blockStart + last!.blockSize;
    expect(first!.blockStart).toBeCloseTo((500 - contentHeight) / 2, 3);
  });
});
