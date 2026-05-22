import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { resolveLetterSpacing, resolveLineHeight } from '../../../src/shapes/text/measure';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';

describe('resolveLineHeight', () => {
  it('auto unit → fontSize × 1.2', () => {
    expect(resolveLineHeight({ unit: 'auto' }, 16)).toBeCloseTo(19.2, 5);
    expect(resolveLineHeight({ unit: 'auto' }, 20)).toBeCloseTo(24, 5);
  });

  it('px unit → value verbatim', () => {
    expect(resolveLineHeight({ unit: 'px', value: 30 }, 16)).toBe(30);
  });

  it('percent unit → fontSize × (value/100)', () => {
    expect(resolveLineHeight({ unit: 'percent', value: 150 }, 16)).toBeCloseTo(24, 5);
    expect(resolveLineHeight({ unit: 'percent', value: 100 }, 12)).toBeCloseTo(12, 5);
  });

  it('undefined → auto fallback', () => {
    expect(resolveLineHeight(undefined, 16)).toBeCloseTo(19.2, 5);
  });
});

describe('resolveLetterSpacing', () => {
  it('px unit → value verbatim', () => {
    expect(resolveLetterSpacing({ unit: 'px', value: 2 }, 16)).toBe(2);
  });

  it('px unit allows negative tracking', () => {
    expect(resolveLetterSpacing({ unit: 'px', value: -1 }, 16)).toBe(-1);
  });

  it('percent unit → fontSize × (value/100)', () => {
    expect(resolveLetterSpacing({ unit: 'percent', value: 10 }, 16)).toBeCloseTo(1.6, 5);
    expect(resolveLetterSpacing({ unit: 'percent', value: 5 }, 20)).toBeCloseTo(1, 5);
  });

  it('undefined → 0', () => {
    expect(resolveLetterSpacing(undefined, 16)).toBe(0);
  });
});

describe('layoutTextDoc — line-height resolution per run', () => {
  it('uses px lineHeight on the run', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        runs: [{ text: 'hi', marks: { lineHeight: { unit: 'px', value: 50 } } }],
      },
    ]);
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    expect(layout.lines[0]!.runs[0]!.blockSize).toBe(50);
    expect(layout.lines[0]!.blockSize).toBe(50);
  });

  it('uses auto lineHeight as fontSize × 1.2', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        runs: [{ text: 'hi', marks: { fontSize: 20, lineHeight: { unit: 'auto' } } }],
      },
    ]);
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    expect(layout.lines[0]!.runs[0]!.blockSize).toBeCloseTo(24, 5);
  });

  it('uses percent lineHeight relative to fontSize', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        runs: [{ text: 'hi', marks: { fontSize: 16, lineHeight: { unit: 'percent', value: 200 } } }],
      },
    ]);
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    expect(layout.lines[0]!.runs[0]!.blockSize).toBeCloseTo(32, 5);
  });
});

describe('layoutTextDoc — letter-spacing resolution per run', () => {
  it('px letterSpacing surfaces on the run', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        runs: [{ text: 'hi', marks: { letterSpacing: { unit: 'px', value: 3 } } }],
      },
    ]);
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    expect(layout.lines[0]!.runs[0]!.letterSpacing).toBe(3);
  });

  it('percent letterSpacing resolves against fontSize', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        runs: [
          {
            text: 'hi',
            marks: { fontSize: 20, letterSpacing: { unit: 'percent', value: 10 } },
          },
        ],
      },
    ]);
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    expect(layout.lines[0]!.runs[0]!.letterSpacing).toBeCloseTo(2, 5);
  });
});
