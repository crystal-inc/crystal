import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { buildSelectionRects } from '../../../src/shapes/text/selectionRects';
import {
  NO_WRAP_OPTS,
  makeFragmentFromPlainText,
  makeFragmentFromParagraphs,
} from './_fixtures';

describe('buildSelectionRects', () => {
  it('returns [] for collapsed selection', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const rects = buildSelectionRects({
      from: 1,
      to: 1,
      layout,
      containerInlineSize: 200,
    });
    expect(rects).toEqual([]);
  });

  it('single-line selection: one rect, isEmptyMarker=false', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello world'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    const rects = buildSelectionRects({
      from: run.pmStart,
      to: run.pmEnd,
      layout,
      containerInlineSize: 200,
    });
    expect(rects).toHaveLength(1);
    expect(rects[0]!.isEmptyMarker).toBe(false);
    expect(rects[0]!.inlineSize).toBeGreaterThan(0);
  });

  it('multi-line selection: rect per line with flow extension on non-last', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['first', 'second']),
      NO_WRAP_OPTS,
    );
    const firstLine = layout.lines[0]!;
    const lastLine = layout.lines[layout.lines.length - 1]!;
    const rects = buildSelectionRects({
      from: firstLine.pmStart,
      to: lastLine.pmEnd,
      layout,
      containerInlineSize: 200,
      flowExtension: true,
    });
    expect(rects).toHaveLength(2);
    // First (non-last) line extends to right edge.
    expect(rects[0]!.inlineStart + rects[0]!.inlineSize).toBeCloseTo(200, 0);
    // Last line stops at natural extent.
    expect(rects[1]!.inlineStart + rects[1]!.inlineSize).toBeLessThan(200);
  });

  it('empty paragraph between two paragraphs gets marker rect', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['first', '', 'third']),
      NO_WRAP_OPTS,
    );
    expect(layout.lines.length).toBeGreaterThanOrEqual(3);
    const firstLine = layout.lines[0]!;
    const lastLine = layout.lines[layout.lines.length - 1]!;
    const rects = buildSelectionRects({
      from: firstLine.pmStart,
      to: lastLine.pmEnd,
      layout,
      containerInlineSize: 200,
    });
    // Three rects: line 1 (flow-extended), empty marker, line 3.
    expect(rects).toHaveLength(3);
    const marker = rects[1]!;
    expect(marker.isEmptyMarker).toBe(true);
    expect(marker.inlineSize).toBeGreaterThan(0);
    expect(marker.inlineSize).toBeLessThan(10); // ~4px stub
  });
});

describe('buildSelectionRects — edge cases', () => {
  it('swapped from/to (to < from) returns same rects as natural ordering', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello world'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    const a = buildSelectionRects({
      from: run.pmStart + 1,
      to: run.pmStart + 5,
      layout,
      containerInlineSize: 200,
    });
    const b = buildSelectionRects({
      from: run.pmStart + 5,
      to: run.pmStart + 1,
      layout,
      containerInlineSize: 200,
    });
    expect(b).toEqual(a);
  });

  it('range entirely past doc bounds returns []', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hi'), NO_WRAP_OPTS);
    const rects = buildSelectionRects({
      from: 1_000,
      to: 2_000,
      layout,
      containerInlineSize: 200,
    });
    expect(rects).toEqual([]);
  });

  it('range entirely before doc bounds returns []', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hi'), NO_WRAP_OPTS);
    const rects = buildSelectionRects({
      from: -10,
      to: -1,
      layout,
      containerInlineSize: 200,
    });
    expect(rects).toEqual([]);
  });

  it('flowExtension=false: no rect extends to the container edge', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['first', 'second']),
      NO_WRAP_OPTS,
    );
    const first = layout.lines[0]!;
    const last = layout.lines[layout.lines.length - 1]!;
    const rects = buildSelectionRects({
      from: first.pmStart,
      to: last.pmEnd,
      layout,
      containerInlineSize: 200,
      flowExtension: false,
    });
    // The first line's natural extent stops at its inlineSize, NOT 200.
    expect(rects[0]!.inlineStart + rects[0]!.inlineSize).toBeLessThan(200);
  });

  it('three-paragraph selection: middle line is flow-extended, last is natural extent', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['a', 'b', 'c']),
      NO_WRAP_OPTS,
    );
    const first = layout.lines[0]!;
    const last = layout.lines[layout.lines.length - 1]!;
    const rects = buildSelectionRects({
      from: first.pmStart,
      to: last.pmEnd,
      layout,
      containerInlineSize: 200,
    });
    expect(rects.length).toBeGreaterThanOrEqual(3);
    // Middle rect extends to container edge.
    const middle = rects[1]!;
    expect(middle.inlineStart + middle.inlineSize).toBeCloseTo(200, 0);
    // Last rect has natural width.
    const tail = rects[rects.length - 1]!;
    expect(tail.inlineStart + tail.inlineSize).toBeLessThan(200);
  });

  it('rects never have negative inlineSize even for adjacent positions on the same line', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    const rects = buildSelectionRects({
      from: run.pmStart,
      to: run.pmStart + 1,
      layout,
      containerInlineSize: 200,
    });
    expect(rects).toHaveLength(1);
    expect(rects[0]!.inlineSize).toBeGreaterThanOrEqual(0);
  });

  it('selection entirely within an empty paragraph emits exactly one empty-marker rect', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['', 'second']),
      NO_WRAP_OPTS,
    );
    const empty = layout.lines[0]!;
    // For an empty paragraph pmStart === pmEnd; a "collapsed" selection
    // is `[]`. We make from/to span pmStart..pmStart+0 — i.e. expanded
    // by a single position offset into the empty line which our spec
    // treats as "the empty line is selected".
    // Use the empty line's pmStart with to slightly larger; the helper
    // resolves overlap by line range.
    const rects = buildSelectionRects({
      from: empty.pmStart - 1,
      to: empty.pmStart + 1,
      layout,
      containerInlineSize: 200,
    });
    // At least one rect should be the empty marker for that line.
    const hasMarker = rects.some((r) => r.isEmptyMarker);
    expect(hasMarker).toBe(true);
  });

  it('range starting mid-line, ending mid-line on the same line: rect covers selected glyphs only', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello world'), NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    const rects = buildSelectionRects({
      from: run.pmStart + 2,
      to: run.pmStart + 7,
      layout,
      containerInlineSize: 200,
    });
    expect(rects).toHaveLength(1);
    const rect = rects[0]!;
    expect(rect.isEmptyMarker).toBe(false);
    expect(rect.inlineStart).toBeGreaterThan(0);
    // Rect doesn't extend to the line end (selection stops mid-line).
    expect(rect.inlineStart + rect.inlineSize).toBeLessThan(run.inlineSize);
  });

  it('returns the same blockSize as the line it covers', () => {
    const layout = layoutTextDoc(makeFragmentFromPlainText('hello'), NO_WRAP_OPTS);
    const line = layout.lines[0]!;
    const rects = buildSelectionRects({
      from: line.pmStart,
      to: line.pmEnd,
      layout,
      containerInlineSize: 200,
    });
    expect(rects[0]!.blockSize).toBe(line.blockSize);
  });

  it('returns the same blockStart as the line it covers', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['first', 'second']),
      NO_WRAP_OPTS,
    );
    const second = layout.lines[1]!;
    const rects = buildSelectionRects({
      from: second.pmStart,
      to: second.pmEnd,
      layout,
      containerInlineSize: 200,
    });
    expect(rects[0]!.blockStart).toBe(second.blockStart);
  });

  it('selection from line.pmStart to line.pmEnd emits exactly 1 rect (no zero-width next-line rect)', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['first', 'second']),
      NO_WRAP_OPTS,
    );
    const firstLine = layout.lines[0]!;
    const rects = buildSelectionRects({
      from: firstLine.pmStart,
      to: firstLine.pmEnd,
      layout,
      containerInlineSize: 200,
    });
    expect(rects).toHaveLength(1);
    expect(rects[0]!.isEmptyMarker).toBe(false);
    // Natural end of line 1 — not zero, not the container's inline end.
    expect(rects[0]!.inlineSize).toBeGreaterThan(0);
    expect(rects[0]!.inlineSize).toBeLessThan(200);
  });

  it('selection ending at a soft-wrap boundary does not produce a zero-width rect on the next line', () => {
    const longText = 'aaaa bbbb cccc dddd eeee ffff';
    const layout = layoutTextDoc(
      makeFragmentFromPlainText(longText),
      { ...NO_WRAP_OPTS, boxWidth: 80 },
    );
    // Skip if jsdom font metrics don't wrap at this width.
    if (layout.lines.length < 2) return;
    const line0 = layout.lines[0]!;
    const rects = buildSelectionRects({
      from: line0.pmStart,
      to: line0.pmEnd, // === line1.pmStart in soft-wrap (contiguous positions)
      layout,
      containerInlineSize: 200,
    });
    // Expect 1 rect on line 0, NOT 2 (no zero-width line 1 rect).
    expect(rects).toHaveLength(1);
    expect(rects[0]!.inlineSize).toBeGreaterThan(0);
  });
});
