import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { mapPMPosToLayout, locatePmPosAtInline } from '../../../src/shapes/text/caretPosition';
import { NO_WRAP_OPTS, makeFragmentFromPlainText, makeFragmentFromParagraphs } from './_fixtures';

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

describe('mapPMPosToLayout — alignment + style sampling', () => {
  it('per-glyph indexing: monotonically increasing positions across glyphs', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('iWi'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    const positions = [run.pmStart, run.pmStart + 1, run.pmStart + 2, run.pmStart + 3];
    const xs = positions.map((p) =>
      mapPMPosToLayout({
        pmPos: p,
        layout,
        containerInlineSize: 200,
        storedMarks: null,
      }).inlineStart,
    );
    expect(xs[0]).toBeLessThan(xs[1]!);
    expect(xs[1]!).toBeLessThan(xs[2]!);
    expect(xs[2]!).toBeLessThan(xs[3]!);
  });

  // jsdom's canvas2d (via `EstimatedMeasureContext` in `measure.ts`) reports
  // a uniform per-glyph advance — `length * avgCharWidth` — so proportional
  // font metrics ('W' wider than 'i') cannot be observed in this environment.
  // The helper itself indexes per-glyph via `glyphAdvances`, so the moment it
  // runs against real canvas metrics (browser / node-canvas), proportional
  // accuracy is automatic. We pin the monotonicity invariant above; the
  // proportional assertion lives here for documentation but stays skipped
  // until a measurement backend that mimics real font metrics is available.
  it.skip('per-glyph accuracy: proportional glyphs produce non-linear advances', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('iWi'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    const positions = [run.pmStart, run.pmStart + 1, run.pmStart + 2, run.pmStart + 3];
    const xs = positions.map((p) =>
      mapPMPosToLayout({
        pmPos: p,
        layout,
        containerInlineSize: 200,
        storedMarks: null,
      }).inlineStart,
    );
    const advanceI = xs[1]! - xs[0]!;
    const advanceW = xs[2]! - xs[1]!;
    // If linear interpolation, both would equal run.inlineSize / 3.
    // The "W" advance should noticeably exceed the "i" advance.
    expect(advanceW).toBeGreaterThan(advanceI * 1.2);
  });

  it('empty paragraph caret height comes from storedMarks fontSize mark', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText(''), NO_WRAP_OPTS);
    const caret = mapPMPosToLayout({
      pmPos: 0,
      layout,
      containerInlineSize: 200,
      storedMarks: [{ type: { name: 'fontSize' }, attrs: { value: 32 } }],
    });
    expect(caret.fontSize).toBe(32);
    expect(caret.blockSize).toBeGreaterThan(32);
  });

  it('empty paragraph caret color comes from storedMarks color mark', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText(''), NO_WRAP_OPTS);
    const caret = mapPMPosToLayout({
      pmPos: 0,
      layout,
      containerInlineSize: 200,
      storedMarks: [{ type: { name: 'color' }, attrs: { value: '#ff0000' } }],
    });
    expect(caret.color).toBe('#ff0000');
  });
});

describe('locatePmPosAtInline', () => {
  it('inline=0 returns first position of the line', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const line = layout.lines[0]!;
    const pos = locatePmPosAtInline({
      line,
      targetInlineStart: 0,
      containerInlineSize: 200,
    });
    expect(pos).toBe(line.pmStart);
  });

  it('inline beyond run extent returns end of line', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const line = layout.lines[0]!;
    const pos = locatePmPosAtInline({
      line,
      targetInlineStart: 999,
      containerInlineSize: 200,
    });
    expect(pos).toBe(line.pmEnd);
  });

  it('round-trips through mapPMPosToLayout for mid-line positions', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello world'), NO_WRAP_OPTS);
    const line = layout.lines[0]!;
    const mid = line.pmStart + 5; // after "hello"
    const caret = mapPMPosToLayout({
      pmPos: mid,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    const recoveredPos = locatePmPosAtInline({
      line,
      targetInlineStart: caret.inlineStart,
      containerInlineSize: 200,
    });
    expect(recoveredPos).toBe(mid);
  });

  it('empty line returns line.pmStart', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['', 'second']),
      NO_WRAP_OPTS,
    );
    const emptyLine = layout.lines[0]!;
    expect(emptyLine.runs.length).toBe(0);
    const pos = locatePmPosAtInline({
      line: emptyLine,
      targetInlineStart: 50,
      containerInlineSize: 200,
    });
    expect(pos).toBe(emptyLine.pmStart);
  });
});
