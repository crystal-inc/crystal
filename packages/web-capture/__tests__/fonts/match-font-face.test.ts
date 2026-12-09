import { describe, expect, it } from 'vitest';
import {
  declaredFontWeights,
  matchFontFace,
  rankFontFacesByWeight,
  type FontWeightRange,
} from '../../src/fonts/match-font-face';

const range = (face: { range: FontWeightRange }) => face.range;
const face = (name: string, min: number, max = min) => ({
  name,
  range: [min, max] as const,
});

describe('matchFontFace', () => {
  it('ranks face ranges, CSS middle weights and declaration ties', () => {
    const faces = [face('exact-ish', 590), face('range', 100, 900)];
    expect(matchFontFace(faces, 600, range)?.name).toBe('range');

    // desired 300 searches lighter faces first: [100, 250] reaches 250, nearer than 200.
    const lightFaces = [
      face('single', 200),
      face('range', 100, 250),
      face('heavier', 350),
    ];
    expect(
      rankFontFacesByWeight(lightFaces, 300, range).map((f) => f.name),
    ).toEqual(['range', 'single', 'heavier']);

    const middleFaces = [face('600', 600), face('300', 300), face('500', 500)];
    expect(
      rankFontFacesByWeight(middleFaces, 400, range).map((f) => f.name),
    ).toEqual(['500', '300', '600']);

    const equalRanges = [face('first', 100, 900), face('second', 100, 900)];
    expect(matchFontFace(equalRanges, 400, range)?.name).toBe('second');
  });
});

describe('declaredFontWeights', () => {
  it('normalizes missing, named, numeric and pair descriptors', () => {
    const inputs = [
      '',
      'auto',
      'normal',
      'bold',
      '300',
      '100 900',
      'normal bold',
    ];
    expect(inputs.map(declaredFontWeights)).toEqual([
      'auto',
      'auto',
      [400, 400],
      [700, 700],
      [300, 300],
      [100, 900],
      [400, 700],
    ]);
  });
});
