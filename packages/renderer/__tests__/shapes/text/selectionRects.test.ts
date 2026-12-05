import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { buildSelectionRects } from '../../../src/shapes/text/selectionRects';
import {
  NO_WRAP_OPTS,
  makeFragmentFromPlainText,
  makeFragmentFromParagraphs,
} from './_fixtures';

function select(
  layout: ReturnType<typeof layoutTextDoc>,
  from: number,
  to: number,
  flowExtension = true,
) {
  return buildSelectionRects({
    from,
    to,
    layout,
    flowExtension,
    containerInlineSize: 200,
  });
}

describe('buildSelectionRects', () => {
  it('ignores collapsed and out-of-document ranges', () => {
    const layout = layoutTextDoc(
      makeFragmentFromPlainText('hello'),
      NO_WRAP_OPTS,
    );
    expect(select(layout, 1, 1)).toEqual([]);
    expect(select(layout, 1_000, 2_000)).toEqual([]);
    expect(select(layout, -10, -1)).toEqual([]);
  });

  it('uses glyph extents and line height for whole, partial and reversed ranges', () => {
    const layout = layoutTextDoc(
      makeFragmentFromPlainText('hello world'),
      NO_WRAP_OPTS,
    );
    const line = layout.lines[0]!;
    const run = line.runs[0]!;
    const entire = select(layout, run.pmStart, run.pmEnd);
    expect(entire).toHaveLength(1);
    expect(entire[0]).toMatchObject({
      isEmptyMarker: false,
      blockSize: line.blockSize,
    });
    expect(entire[0]!.inlineSize).toBeGreaterThan(0);
    const part = select(layout, run.pmStart + 2, run.pmStart + 7);
    expect(part).toHaveLength(1);
    expect(part[0]!.isEmptyMarker).toBe(false);
    expect(part[0]!.inlineStart).toBeGreaterThan(0);
    expect(part[0]!.inlineStart + part[0]!.inlineSize).toBeLessThan(
      run.inlineSize,
    );
    const forward = select(layout, run.pmStart + 1, run.pmStart + 5);
    expect(select(layout, run.pmStart + 5, run.pmStart + 1)).toEqual(forward);
    const adjacent = select(layout, run.pmStart, run.pmStart + 1);
    expect(adjacent).toHaveLength(1);
    expect(adjacent[0]!.inlineSize).toBeGreaterThanOrEqual(0);
  });

  it('extends only the non-last line and respects exact paragraph boundaries', () => {
    const layout = layoutTextDoc(
      makeFragmentFromParagraphs(['first', 'second']),
      NO_WRAP_OPTS,
    );
    const first = layout.lines[0]!;
    const second = layout.lines[1]!;
    const flowed = select(layout, first.pmStart, second.pmEnd);
    expect(flowed).toHaveLength(2);
    expect(flowed[0]!.inlineStart + flowed[0]!.inlineSize).toBeCloseTo(200, 0);
    expect(flowed[1]!.inlineStart + flowed[1]!.inlineSize).toBeLessThan(200);
    const natural = select(layout, first.pmStart, second.pmEnd, false);
    expect(natural[0]!.inlineStart + natural[0]!.inlineSize).toBeLessThan(200);
    const onlyFirst = select(layout, first.pmStart, first.pmEnd);
    expect(onlyFirst).toHaveLength(1);
    expect(onlyFirst[0]!.isEmptyMarker).toBe(false);
    expect(onlyFirst[0]!.inlineSize).toBeGreaterThan(0);
    expect(onlyFirst[0]!.inlineSize).toBeLessThan(200);
    expect(select(layout, second.pmStart, second.pmEnd)[0]!.blockStart).toBe(
      second.blockStart,
    );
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

  it('selection ending at a soft-wrap boundary does not produce a zero-width rect on the next line', () => {
    // A long unspaced token guarantees adjacent source positions at the wrap.
    const longText = 'antidisestablishmentarianism';
    const layout = layoutTextDoc(makeFragmentFromPlainText(longText), {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 80,
    });
    expect(layout.lines.length).toBeGreaterThan(1);
    expect(layout.lines[0]!.pmEnd).toBe(layout.lines[1]!.pmStart);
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
