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
