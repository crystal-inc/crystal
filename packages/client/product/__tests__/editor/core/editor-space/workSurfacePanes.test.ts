import { describe, expect, it } from 'vitest';
import {
  canvasChromeInsets,
  splitPaneGeometry,
  workSurfacePanes,
} from '@/features/editor/core/editor-space/workSurfacePanes';

const LAYOUT = { shares: { main: 0.6, side: 0.4 }, maximizedPaneId: null };

describe('splitPaneGeometry', () => {

  it('mirrors a split with Main on the right, each pane keeping its share', () => {
    const geometry = splitPaneGeometry(1018, 700, LAYOUT, 6, 'right');

    expect(geometry.side).toEqual({ left: 6, top: 6, width: 400, height: 688 });
    expect(geometry.gap).toEqual({ left: 406, width: 6 });
    expect(geometry.main).toEqual({
      left: 412,
      top: 6,
      width: 600,
      height: 688,
    });
  });

  it('partitions the room the panes actually have, so a divider drag moves an edge one-for-one', () => {
    const a = splitPaneGeometry(1018, 700, LAYOUT, 6);
    const b = splitPaneGeometry(
      1018,
      700,
      { shares: { main: 0.5, side: 0.5 }, maximizedPaneId: null },
      6,
    );
    // 10% of the shared 1000px is 100px, moved from Main to the side pane.
    expect(a.main.width - b.main.width).toBeCloseTo(100, 9);
    expect(b.side.left).toBeCloseTo(a.side.left - 100, 9);
  });

  it('never produces negative sizes in a degenerate work area', () => {
    const geometry = splitPaneGeometry(10, 5, LAYOUT, 6);
    expect(geometry.contentWidth).toBe(0);
    expect(geometry.main.width).toBe(0);
    expect(geometry.side.width).toBe(0);
    expect(geometry.main.height).toBe(0);
  });
});

describe('workSurfacePanes', () => {

  it('is the split geometry while both panes are on screen', () => {
    const split = splitPaneGeometry(1018, 700, LAYOUT, 6);
    expect(workSurfacePanes(1018, 700, LAYOUT, 'split', 6)).toEqual({
      main: split.main,
      mainVisible: true,
      side: split.side,
      gap: split.gap,
      contentWidth: split.contentWidth,
    });
  });

  it("gives a maximized side pane the whole room and keeps Main's place hidden", () => {
    const panes = workSurfacePanes(1018, 700, LAYOUT, 'maximized', 6);
    expect(panes.side).toEqual({ left: 6, top: 6, width: 1006, height: 688 });
    expect(panes.mainVisible).toBe(false);
    expect(panes.main.width).toBeGreaterThan(0);
    expect(panes.gap).toBe(null);
  });
});

describe('canvasChromeInsets', () => {
  const split = workSurfacePanes(1018, 700, LAYOUT, 'split', 6);
  it("stops at Main's own pane when the side is not a canvas", () => {
    expect(canvasChromeInsets(1018, 700, split, false)).toEqual({
      top: 6,
      left: 6,
      right: 412,
      bottom: 6,
    });
  });

  it('spans both panes when the side is a canvas too', () => {
    expect(canvasChromeInsets(1018, 700, split, true)).toEqual({
      top: 6,
      left: 6,
      right: 6,
      bottom: 6,
    });
  });

  it("stops at Main's own pane on the right of a mirrored split", () => {
    const mirrored = workSurfacePanes(1018, 700, LAYOUT, 'split', 6, 'right');
    expect(canvasChromeInsets(1018, 700, mirrored, false)).toEqual({
      top: 6,
      left: 412,
      right: 6,
      bottom: 6,
    });
    expect(canvasChromeInsets(1018, 700, mirrored, true)).toEqual({
      top: 6,
      left: 6,
      right: 6,
      bottom: 6,
    });
  });
});
