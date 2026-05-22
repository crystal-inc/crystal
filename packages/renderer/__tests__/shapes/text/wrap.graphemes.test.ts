import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { makeFragmentFromPlainText, NO_WRAP_OPTS } from './_fixtures';

describe('wrap.ts graphemeToCodeUnit', () => {
  it('populates one grapheme per ASCII char', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    expect(run.graphemeToCodeUnit).toEqual([0, 1, 2, 3, 4]);
  });

  it('treats emoji as one grapheme mapping to start of surrogate pair', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('a😀b'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    expect(run.graphemeToCodeUnit).toEqual([0, 1, 3]);
  });
});
