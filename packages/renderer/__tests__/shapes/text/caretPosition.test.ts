import { describe, it, expect } from 'vitest';
import { solidFill } from '@repo/paint';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import {
  mapPMPosToLayout,
  locatePMPosAtInline,
  type CaretMarkLike,
} from '../../../src/shapes/text/caretPosition';
import type {
  LayoutOptions,
  LayoutResult,
} from '../../../src/shapes/text/types';
import {
  NO_WRAP_OPTS,
  makeFragmentFromPlainText,
  makeFragmentFromParagraphs,
  makeFragmentWithTextCaseMark,
} from './_fixtures';

function caretAt(
  layout: LayoutResult,
  pmPos: number,
  storedMarks: readonly CaretMarkLike[] | null = null,
) {
  return mapPMPosToLayout({
    pmPos,
    layout,
    containerInlineSize: 200,
    storedMarks,
  });
}

describe('mapping text positions and caret geometry', () => {
  it('clamps a single line at both edges and samples its adjacent run', () => {
    const layout = layoutTextDoc(
      makeFragmentFromPlainText('hello'),
      NO_WRAP_OPTS,
    );
    const line = layout.lines[0]!;
    const run = line.runs[0]!;
    for (const pmPos of [1, 0, -10]) {
      const caret = caretAt(layout, pmPos);
      expect(caret.line).toBe(0);
      expect(caret.inlineStart).toBeCloseTo(0, 0);
    }
    const end = caretAt(layout, run.pmEnd);
    expect(end.inlineStart).toBeCloseTo(run.inlineSize, 0);
    const beyond = caretAt(layout, 9_999);
    expect(beyond.line).toBe(layout.lines.length - 1);
    expect(beyond.blockStart).toBe(line.blockStart);
    expect(beyond.blockSize).toBeGreaterThan(0);
    expect(caretAt(layout, run.pmStart + 2)).toMatchObject({
      color: run.color,
      fontSize: run.fontSize,
    });
    for (const targetInlineStart of [0, -100]) {
      expect(
        locatePMPosAtInline({
          line,
          targetInlineStart,
          containerInlineSize: 200,
        }),
      ).toBe(line.pmStart);
    }
    for (const targetInlineStart of [999, line.inlineSize, end.inlineStart]) {
      expect(
        locatePMPosAtInline({
          line,
          targetInlineStart,
          containerInlineSize: 200,
        }),
      ).toBe(line.pmEnd);
    }
  });

  it('uses default and stored caret styles on an empty document', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText(''), NO_WRAP_OPTS);
    const plain = caretAt(layout, 0);
    expect(plain).toMatchObject({ inlineStart: 0, blockStart: 0, line: 0 });
    expect(plain.blockSize).toBeGreaterThan(0);
    const sized = caretAt(layout, 0, [
      { type: { name: 'fontSize' }, attrs: { value: 32 } },
    ]);
    expect(sized.fontSize).toBe(32);
    expect(sized.blockSize).toBeGreaterThan(32);
    const filled = caretAt(layout, 0, [
      {
        type: { name: 'fills' },
        attrs: { value: [solidFill({ r: 1, g: 0, b: 0, a: 1 })] },
      },
    ]);
    expect(filled.color).toBe('rgba(255, 0, 0, 1)');
    expect(
      caretAt(layout, 0, [
        { type: { name: 'underline' }, attrs: { value: true } },
      ]),
    ).toMatchObject({
      fontSize: 16,
      color: '#000000',
    });
  });

  it('positions an empty line and uses stored style even beside another paragraph', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['', 'second']),
      NO_WRAP_OPTS,
    );
    const line = layout.lines[0]!;
    expect(line.runs).toHaveLength(0);
    expect(
      locatePMPosAtInline({
        line,
        targetInlineStart: 50,
        containerInlineSize: 200,
      }),
    ).toBe(line.pmStart);
    const sized = caretAt(layout, line.pmStart, [
      { type: { name: 'fontSize' }, attrs: { value: 48 } },
    ]);
    expect(sized.fontSize).toBe(48);
    expect(sized.blockSize).toBeGreaterThan(48);
    const filled = caretAt(layout, line.pmStart, [
      {
        type: { name: 'fills' },
        attrs: {
          value: [
            solidFill({ r: 171 / 255, g: 205 / 255, b: 239 / 255, a: 1 }),
          ],
        },
      },
    ]);
    expect(filled.color).toBe('rgba(171, 205, 239, 1)');
  });

  it('takes the next paragraph leading position and clamps an unbounded position', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['first', 'second']),
      NO_WRAP_OPTS,
    );
    expect(layout.lines).toHaveLength(2);
    const [first, second] = layout.lines;
    expect(second!.pmStart).toBeGreaterThan(first!.pmEnd);
    expect(caretAt(layout, second!.pmStart)).toMatchObject({
      line: 1,
      blockStart: second!.blockStart,
    });
    expect(caretAt(layout, second!.pmStart - 1).line).toBe(0);
    expect(caretAt(layout, Infinity).line).toBe(1);
  });

  it('measures a complete emoji and places a surrogate-interior caret between its edges', () => {
    const layout = layoutTextDoc(
      makeFragmentFromPlainText('a😀b'),
      NO_WRAP_OPTS,
    );
    const run = layout.lines[0]!.runs[0]!;
    const before = caretAt(layout, run.pmStart + 1).inlineStart;
    const mid = caretAt(layout, run.pmStart + 2).inlineStart;
    const after = caretAt(layout, run.pmStart + 3).inlineStart;
    expect(after).toBeGreaterThan(before);
    expect(mid).toBeGreaterThanOrEqual(before - 1e-6);
    expect(mid).toBeLessThanOrEqual(after + 1e-6);
  });

  it('per-glyph indexing: monotonically increasing positions across glyphs', () => {
    const layout = layoutTextDoc(
      makeFragmentFromPlainText('iWi'),
      NO_WRAP_OPTS,
    );
    const run = layout.lines[0]!.runs[0]!;
    const positions = [
      run.pmStart,
      run.pmStart + 1,
      run.pmStart + 2,
      run.pmStart + 3,
    ];
    const xs = positions.map(
      (p) =>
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

  it('round-trips through mapPMPosToLayout for mid-line positions', () => {
    const layout = layoutTextDoc(
      makeFragmentFromPlainText('hello world'),
      NO_WRAP_OPTS,
    );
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

  it('caret on second wrapped line resets near the left edge', () => {
    // Force wrap with a very narrow box. jsdom's measurement is uniform per
    // run so we just need a string + box that produces ≥ 2 lines.
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 30,
    };
    const layout = layoutTextDoc(
      makeFragmentFromPlainText('one two three four five six'),
      opts,
    );
    expect(layout.lines.length).toBeGreaterThan(1);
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
    const layout = layoutTextDoc(
      makeFragmentFromPlainText('iWi'),
      NO_WRAP_OPTS,
    );
    const run = layout.lines[0]!.runs[0]!;
    const positions = [
      run.pmStart,
      run.pmStart + 1,
      run.pmStart + 2,
      run.pmStart + 3,
    ];
    const xs = positions.map(
      (p) =>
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
});
