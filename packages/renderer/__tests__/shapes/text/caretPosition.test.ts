import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { mapPMPosToLayout } from '../../../src/shapes/text/caretPosition';
import { NO_WRAP_OPTS, makeFragmentFromPlainText } from './_fixtures';

describe('mapPMPosToLayout — empty doc + line lookup', () => {
  it('empty doc falls back to (0,0) with default block size', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText(''), NO_WRAP_OPTS);
    const caret = mapPMPosToLayout({
      pmPos: 0,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    expect(caret.inlineStart).toBe(0);
    expect(caret.blockStart).toBe(0);
    expect(caret.line).toBe(0);
    expect(caret.blockSize).toBeGreaterThan(0);
  });

  it('PM position 1 of "hello" (doc start) sits at left edge', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const caret = mapPMPosToLayout({
      pmPos: 1, // PM positions are 1-indexed for doc start
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    expect(caret.inlineStart).toBeCloseTo(0, 0);
    expect(caret.line).toBe(0);
  });

  it('position at end of "hello" sits at the right edge', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    const endPos = run.pmEnd;
    const caret = mapPMPosToLayout({
      pmPos: endPos,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    expect(caret.inlineStart).toBeCloseTo(run.inlineSize, 0);
  });
});
