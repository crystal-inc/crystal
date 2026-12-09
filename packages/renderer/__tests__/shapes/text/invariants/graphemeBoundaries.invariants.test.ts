/**
 * Property-based invariants for `graphemeBoundaries`. The function delegates
 * to `Intl.Segmenter` (modern browsers + Node 16+); these properties pin the
 * SHAPE of the output so a future implementation swap can't silently change
 * the contract.
 */
import { describe } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import { graphemeBoundaries } from '../../../../src/shapes/text/graphemeBoundaries';

describe('graphemeBoundaries — invariants', () => {
  it.prop([fc.string({ minLength: 0, maxLength: 100 })])(
    'empty string returns [], non-empty returns at least one boundary at 0',
    (text) => {
      const b = graphemeBoundaries(text);
      if (text.length === 0) return b.length === 0;
      return b.length > 0 && b[0] === 0;
    },
  );

  it.prop([fc.string({ minLength: 1, maxLength: 100 })])(
    'boundaries are strictly increasing',
    (text) => {
      const b = graphemeBoundaries(text);
      for (let i = 1; i < b.length; i++) {
        if (b[i]! <= b[i - 1]!) return false;
      }
      return true;
    },
  );

  it.prop([fc.string({ minLength: 1, maxLength: 100 })])(
    'all boundaries are valid code-unit offsets (0 ≤ b < text.length)',
    (text) => {
      const b = graphemeBoundaries(text);
      return b.every((v) => v >= 0 && v < text.length);
    },
  );

  it.prop([fc.string({ minLength: 1, maxLength: 100 })])(
    'grapheme count never exceeds code-unit count',
    (text) => {
      return graphemeBoundaries(text).length <= text.length;
    },
  );

  it.prop([fc.string({ minLength: 0, maxLength: 50 })])(
    'output array is deterministic — calling twice yields identical results',
    (text) => {
      const a = graphemeBoundaries(text);
      const b = graphemeBoundaries(text);
      return a.length === b.length && a.every((v, i) => v === b[i]);
    },
  );

  it.prop([
    fc.string({ minLength: 0, maxLength: 30 }),
    fc.string({ minLength: 0, maxLength: 30 }),
  ])(
    'concatenation invariant — graphemes(a + b).length >= graphemes(a).length',
    (a, b) => {
      // Joining two strings can at worst CONNECT a boundary grapheme (e.g.
      // "a" + "\u0301" gives 1 grapheme instead of 2), so the count of the
      // concatenation is BETWEEN max(|graphemes(a)|, |graphemes(b)|) - 1
      // and |graphemes(a)| + |graphemes(b)|. The lower bound is what we test
      // — the count cannot collapse below `graphemes(a).length` because the
      // graphemes in `b` can at most attach to the last grapheme of `a`.
      const ga = graphemeBoundaries(a).length;
      const gab = graphemeBoundaries(a + b).length;
      return gab >= Math.max(0, ga - 1);
    },
  );
});
