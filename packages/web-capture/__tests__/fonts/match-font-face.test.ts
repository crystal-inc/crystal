import { describe, expect, it } from 'vitest';
import {
  declaredFontWeights,
  matchFontFace,
  rankFontFacesByWeight,
  type FontWeightRange,
} from '../../src/fonts/match-font-face';

const range = (face: { range: FontWeightRange }) => face.range;
const face = (name: string, min: number, max = min) => ({ name, range: [min, max] as const });

describe('matchFontFace', () => {
  it('takes a face whose range contains the weight over a nearer single weight', () => {
    const faces = [face('exact-ish', 590), face('range', 100, 900)];
    expect(matchFontFace(faces, 600, range)?.name).toBe('range');
  });

  it('measures a range by its nearest end', () => {
    // desired 300 searches lighter faces first: [100, 250] reaches 250, nearer than 200.
    const faces = [face('single', 200), face('range', 100, 250), face('heavier', 350)];
    expect(rankFontFacesByWeight(faces, 300, range).map((f) => f.name)).toEqual([
      'range',
      'single',
      'heavier',
    ]);
  });

  it('resolves faces with the same range to the last declared', () => {
    const faces = [face('first', 100, 900), face('second', 100, 900)];
    expect(matchFontFace(faces, 400, range)?.name).toBe('second');
  });

  it('walks 400–500 up to 500, then down, then above 500', () => {
    const faces = [face('600', 600), face('300', 300), face('500', 500)];
    expect(rankFontFacesByWeight(faces, 400, range).map((f) => f.name)).toEqual([
      '500',
      '300',
      '600',
    ]);
  });
});

describe('declaredFontWeights', () => {
  it.each([
    ['', 'auto'],
    ['auto', 'auto'],
    ['normal', [400, 400]],
    ['bold', [700, 700]],
    ['300', [300, 300]],
    ['100 900', [100, 900]],
    ['normal bold', [400, 700]],
  ])('reads %j', (descriptor, expected) => {
    expect(declaredFontWeights(descriptor)).toEqual(expected);
  });
});
