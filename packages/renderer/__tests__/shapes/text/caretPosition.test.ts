import { describe, it, expect } from 'vitest';
import { solidFill } from '@repo/paint';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { mapPMPosToLayout, locatePMPosAtInline } from '../../../src/shapes/text/caretPosition';
import type { LayoutOptions } from '../../../src/shapes/text/types';
import {
  NO_WRAP_OPTS,
  makeFragmentFromPlainText,
  makeFragmentFromParagraphs,
  makeFragmentWithTextCaseMark,
} from './_fixtures';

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

  // jsdom ships no canvas, so this suite measures through the fixed-ratio
  // stand-in in `__tests__/_setup/canvasTextMeasurement.ts`. It reports a
  // uniform per-glyph advance — `length * averageCharWidth` — so proportional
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

  it('empty paragraph caret color comes from stored Fill', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText(''), NO_WRAP_OPTS);
    const caret = mapPMPosToLayout({
      pmPos: 0,
      layout,
      containerInlineSize: 200,
      storedMarks: [{ type: { name: 'fills' }, attrs: { value: [solidFill({ r: 1, g: 0, b: 0, a: 1 })] } }],
    });
    expect(caret.color).toBe('rgba(255, 0, 0, 1)');
  });
});

describe('locatePMPosAtInline', () => {
  it('inline=0 returns first position of the line', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const line = layout.lines[0]!;
    const pos = locatePMPosAtInline({
      line,
      targetInlineStart: 0,
      containerInlineSize: 200,
    });
    expect(pos).toBe(line.pmStart);
  });

  it('inline beyond run extent returns end of line', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const line = layout.lines[0]!;
    const pos = locatePMPosAtInline({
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
    const recoveredPos = locatePMPosAtInline({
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
    const pos = locatePMPosAtInline({
      line: emptyLine,
      targetInlineStart: 50,
      containerInlineSize: 200,
    });
    expect(pos).toBe(emptyLine.pmStart);
  });
});

describe('mapPMPosToLayout — edge cases', () => {
  it('does not throw for negative pmPos — clamps to a sensible line', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const caret = mapPMPosToLayout({
      pmPos: -42,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    expect(caret.line).toBe(0);
    expect(Number.isFinite(caret.inlineStart)).toBe(true);
  });

  it('pmPos=0 on a doc starting at pmPos=1 lands at the line\'s leading edge', () => {
    // Spec: for `pmPos < firstRun.pmStart` (e.g. pmPos=0 against a normal
    // paragraph whose content starts at pmPos=1 — the structural position
    // BEFORE the paragraph-open token), the caret sits at the line's
    // LEADING edge, not the trailing edge of the first run.
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const caret = mapPMPosToLayout({
      pmPos: 0,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    expect(caret.line).toBe(0);
    expect(caret.inlineStart).toBeCloseTo(0, 0);
  });

  it('negative pmPos lands at the line\'s leading edge (not trailing)', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const caret = mapPMPosToLayout({
      pmPos: -10,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    expect(caret.line).toBe(0);
    expect(caret.inlineStart).toBeCloseTo(0, 0);
  });

  it('correctly resolves line for 100-paragraph doc', () => {
    const paragraphs = Array.from({ length: 100 }, (_, i) => `para${i}`);
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(paragraphs),
      NO_WRAP_OPTS,
    );
    expect(layout.lines.length).toBe(100);
    // Pick paragraphs at start, middle, end — all should resolve to correct line.
    const first = mapPMPosToLayout({
      pmPos: layout.lines[0]!.pmStart + 1,
      layout,
      containerInlineSize: 500,
      storedMarks: null,
    });
    const middle = mapPMPosToLayout({
      pmPos: layout.lines[50]!.pmStart + 1,
      layout,
      containerInlineSize: 500,
      storedMarks: null,
    });
    const last = mapPMPosToLayout({
      pmPos: layout.lines[99]!.pmStart + 1,
      layout,
      containerInlineSize: 500,
      storedMarks: null,
    });
    expect(first.line).toBe(0);
    expect(middle.line).toBe(50);
    expect(last.line).toBe(99);
  });

  it('does not throw for pmPos beyond doc end — clamps to last line', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const last = layout.lines[layout.lines.length - 1]!;
    const caret = mapPMPosToLayout({
      pmPos: 9_999,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    expect(caret.line).toBe(layout.lines.length - 1);
    // Caret rect is non-degenerate.
    expect(caret.blockSize).toBeGreaterThan(0);
    // Doesn't run off the line.
    expect(caret.blockStart).toBe(last.blockStart);
  });

  it('does not throw for Infinity pmPos', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('abc'), NO_WRAP_OPTS);
    expect(() =>
      mapPMPosToLayout({
        pmPos: Number.POSITIVE_INFINITY,
        layout,
        containerInlineSize: 200,
        storedMarks: null,
      }),
    ).not.toThrow();
  });

  it('emoji + ASCII: caret AFTER the emoji is further right than caret BEFORE the emoji', () => {
    // PM positions for "a😀b" run: pmStart=before 'a', pmStart+1=between 'a' and 😀,
    // pmStart+3=after 😀 (surrogate pair = 2 code units), pmStart+4=after 'b'.
    const layout = layoutTextDoc(makeFragmentFromPlainText('a😀b'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    const before = mapPMPosToLayout({
      pmPos: run.pmStart + 1,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    const after = mapPMPosToLayout({
      pmPos: run.pmStart + 3,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    expect(after.inlineStart).toBeGreaterThan(before.inlineStart);
  });

  it('mid-surrogate pmPos snaps to one of the surrogate-pair boundaries', () => {
    // PM position between U+D83D and U+DE00 (the two halves of 😀). The
    // helper indexes by grapheme via `graphemeToSourceCodeUnit`, so a position
    // landing on the second code unit of the pair must snap to either the
    // leading edge (before the emoji) or the trailing edge (after the emoji)
    // — never produce a coordinate that splits the emoji in half.
    const layout = layoutTextDoc(makeFragmentFromPlainText('a😀b'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    const before = mapPMPosToLayout({
      pmPos: run.pmStart + 1,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    const mid = mapPMPosToLayout({
      pmPos: run.pmStart + 2,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    const after = mapPMPosToLayout({
      pmPos: run.pmStart + 3,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    // Mid lands at OR past the leading edge, AT OR before the trailing edge.
    expect(mid.inlineStart).toBeGreaterThanOrEqual(before.inlineStart - 1e-6);
    expect(mid.inlineStart).toBeLessThanOrEqual(after.inlineStart + 1e-6);
  });

  it('multi-paragraph: caret at second paragraph start sits on line 2', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['first', 'second']),
      NO_WRAP_OPTS,
    );
    const secondLine = layout.lines[1]!;
    const caret = mapPMPosToLayout({
      pmPos: secondLine.pmStart,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    expect(caret.line).toBe(1);
    expect(caret.blockStart).toBe(secondLine.blockStart);
  });

  it('paragraph-boundary caret follows the LEADING-position rule (pmStart of next line wins)', () => {
    // Two paragraphs "first" + "second". At `pmPos === line2.pmStart` the
    // position belongs to the leading edge of the NEXT line, not the trailing
    // edge of the previous line. This is the inverse of a "trailing-position"
    // rule and is what `findLineForPos`'s binary search implements: returns
    // the largest index `i` with `lines[i].pmStart <= pmPos`.
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['first', 'second']),
      NO_WRAP_OPTS,
    );
    expect(layout.lines.length).toBe(2);
    const firstLine = layout.lines[0]!;
    const secondLine = layout.lines[1]!;
    // Sanity: paragraphs are distinct PM ranges.
    expect(secondLine.pmStart).toBeGreaterThan(firstLine.pmEnd);

    // At pmStart of the second line: caret is on line 1 (NEXT line).
    const atSecondStart = mapPMPosToLayout({
      pmPos: secondLine.pmStart,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    expect(atSecondStart.line).toBe(1);

    // One position before secondLine.pmStart (just past firstLine.pmEnd, in
    // the close-paragraph structural slot): caret stays on line 0.
    const beforeSecondStart = mapPMPosToLayout({
      pmPos: secondLine.pmStart - 1,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    expect(beforeSecondStart.line).toBe(0);
  });

  it('empty paragraph between two paragraphs places caret at the empty line start', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['first', '', 'third']),
      NO_WRAP_OPTS,
    );
    const empty = layout.lines[1]!;
    expect(empty.runs.length).toBe(0);
    const caret = mapPMPosToLayout({
      pmPos: empty.pmStart,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    expect(caret.line).toBe(1);
    // The inline coord is the line's start (zero with default left align +
    // no list/paragraph indent).
    expect(caret.inlineStart).toBe(0);
    // Caret height is non-zero so the user actually sees it.
    expect(caret.blockSize).toBeGreaterThan(0);
  });

  it('textCase=upper "ß" → "SS": caret at source pmEnd sits at trailing edge of "SS"', () => {
    // Source 'ß' is 1 grapheme; transformed 'SS' is 2 graphemes mapping back
    // to source index 0. Caret at the position AFTER the source's only char
    // must sit at the right edge of the rendered "SS", not at the gap between
    // the two S's.
    const layout = layoutTextDoc(
      makeFragmentWithTextCaseMark('ß', 'upper'),
      NO_WRAP_OPTS,
    );
    const run = layout.lines[0]!.runs[0]!;
    const caret = mapPMPosToLayout({
      pmPos: run.pmEnd,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    expect(caret.inlineStart).toBeCloseTo(run.inlineSize, 0);
  });

  it('caret samples color from the adjacent run (no storedMarks)', () => {
    // No marks → default color sampled from run.color.
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    const caret = mapPMPosToLayout({
      pmPos: run.pmStart + 2,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    expect(caret.color).toBe(run.color);
  });

  it('caret fontSize matches adjacent run (no storedMarks)', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    const caret = mapPMPosToLayout({
      pmPos: run.pmStart + 2,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    expect(caret.fontSize).toBe(run.fontSize);
  });

  it('storedMarks fontSize overrides default when caret is on an empty line', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['', 'second']),
      NO_WRAP_OPTS,
    );
    const empty = layout.lines[0]!;
    const caret = mapPMPosToLayout({
      pmPos: empty.pmStart,
      layout,
      containerInlineSize: 200,
      storedMarks: [
        { type: { name: 'fontSize' }, attrs: { value: 48 } },
      ],
    });
    expect(caret.fontSize).toBe(48);
    expect(caret.blockSize).toBeGreaterThan(48);
  });

  it('storedMarks color overrides default when caret is on an empty line', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['', 'second']),
      NO_WRAP_OPTS,
    );
    const empty = layout.lines[0]!;
    const caret = mapPMPosToLayout({
      pmPos: empty.pmStart,
      layout,
      containerInlineSize: 200,
      storedMarks: [
        { type: { name: 'fills' }, attrs: { value: [solidFill({ r: 171 / 255, g: 205 / 255, b: 239 / 255, a: 1 })] } },
      ],
    });
    expect(caret.color).toBe('rgba(171, 205, 239, 1)');
  });

  it('storedMarks irrelevant marks fall back to defaults on empty doc', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText(''), NO_WRAP_OPTS);
    const caret = mapPMPosToLayout({
      pmPos: 0,
      layout,
      containerInlineSize: 200,
      storedMarks: [
        { type: { name: 'underline' }, attrs: { value: true } },
      ],
    });
    expect(caret.fontSize).toBe(16);
    expect(caret.color).toBe('#000000');
  });
});

describe('mapPMPosToLayout — alignment', () => {
  it('textAlign=right: caret at line start sits AT THE RIGHT minus run width', () => {
    // Line of "hi" in a 200px container aligned right ends at x=200.
    // Caret at the start of that line sits at x = 200 - inlineSize.
    const layout = layoutTextDoc(
      makeFragmentFromPlainText('hi', { textAlign: 'right' }),
      NO_WRAP_OPTS,
    );
    const line = layout.lines[0]!;
    const caret = mapPMPosToLayout({
      pmPos: line.pmStart,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    expect(caret.inlineStart).toBeCloseTo(200 - line.inlineSize, 0);
  });

  it('textAlign=center: caret at line midpoint sits near 100 for a 200-wide container', () => {
    const layout = layoutTextDoc(
      makeFragmentFromPlainText('hello', { textAlign: 'center' }),
      NO_WRAP_OPTS,
    );
    const line = layout.lines[0]!;
    const caret = mapPMPosToLayout({
      pmPos: line.pmEnd,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    // End of centered "hello" sits at (200 + inlineSize) / 2.
    expect(caret.inlineStart).toBeCloseTo((200 + line.inlineSize) / 2, 0);
  });
});

describe('mapPMPosToLayout — wrapped lines', () => {
  it('caret on second wrapped line resets near the left edge', () => {
    // Force wrap with a very narrow box. jsdom's measurement is uniform per
    // run so we just need a string + box that produces ≥ 2 lines.
    const opts: LayoutOptions = { ...NO_WRAP_OPTS, autoResize: 'fixed', boxWidth: 30 };
    const layout = layoutTextDoc(
      makeFragmentFromPlainText('one two three four five six'),
      opts,
    );
    if (layout.lines.length < 2) return; // jsdom didn't wrap, skip
    const secondLine = layout.lines[1]!;
    const caret = mapPMPosToLayout({
      pmPos: secondLine.pmStart,
      layout,
      containerInlineSize: 30,
      storedMarks: null,
    });
    // The second line starts near 0 (left-aligned, no indent).
    expect(caret.inlineStart).toBeLessThanOrEqual(1);
    expect(caret.line).toBe(1);
  });
});

describe('locatePMPosAtInline — edge cases', () => {
  it('negative targetInlineStart clamps to first run start', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const line = layout.lines[0]!;
    const pos = locatePMPosAtInline({
      line,
      targetInlineStart: -100,
      containerInlineSize: 200,
    });
    expect(pos).toBe(line.runs[0]!.pmStart);
  });

  it('targetInlineStart exactly at the line end returns line.pmEnd', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const line = layout.lines[0]!;
    const pos = locatePMPosAtInline({
      line,
      targetInlineStart: line.inlineSize,
      containerInlineSize: 200,
    });
    expect(pos).toBe(line.pmEnd);
  });

  it('round-trips through mapPMPosToLayout for the doc end position', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const line = layout.lines[0]!;
    const caret = mapPMPosToLayout({
      pmPos: line.pmEnd,
      layout,
      containerInlineSize: 200,
      storedMarks: null,
    });
    const recovered = locatePMPosAtInline({
      line,
      targetInlineStart: caret.inlineStart,
      containerInlineSize: 200,
    });
    expect(recovered).toBe(line.pmEnd);
  });
});
