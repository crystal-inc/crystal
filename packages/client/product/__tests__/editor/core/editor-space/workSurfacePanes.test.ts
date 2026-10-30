import { describe, expect, it } from 'vitest';
import {
  splitDropPreviewPanes,
  canvasChromeInsets,
  splitPaneGeometry,
  workSurfacePanes,
} from '@/features/editor/core/editor-space/workSurfacePanes';

const LAYOUT = { shares: { main: 0.6, side: 0.4 }, maximizedPaneId: null };

describe('splitPaneGeometry', () => {
  it('nests both panes inside the work area with one uniform margin around and between them', () => {
    const geometry = splitPaneGeometry(1018, 700, LAYOUT, 6);

    expect(geometry.contentWidth).toBe(1000);
    expect(geometry.main).toEqual({ left: 6, top: 6, width: 600, height: 688 });
    expect(geometry.gap).toEqual({ left: 606, width: 6 });
    expect(geometry.side).toEqual({
      left: 612,
      top: 6,
      width: 400,
      height: 688,
    });
  });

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

  it('leaves the same margin on the right as on the left', () => {
    const { side } = splitPaneGeometry(1337, 500, LAYOUT, 6);
    expect(1337 - (side.left + side.width)).toBeCloseTo(6, 9);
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
  it('nests a lone canvas in one pane, inset on every side', () => {
    expect(workSurfacePanes(1000, 600, LAYOUT, 'none', 6)).toEqual({
      main: { left: 6, top: 6, width: 988, height: 588 },
      mainVisible: true,
      side: null,
      gap: null,
      contentWidth: 988,
    });
  });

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

  it('keeps the same margins around a lone canvas', () => {
    expect(
      canvasChromeInsets(
        1000,
        600,
        workSurfacePanes(1000, 600, LAYOUT, 'none', 6),
        true,
      ),
    ).toEqual({ top: 6, left: 6, right: 6, bottom: 6 });
  });
});

describe('splitDropPreviewPanes', () => {
  it('shows, while a view is dragged over a side, the split its drop opens', () => {
    const preview = splitDropPreviewPanes(1200, 800, undefined, 8, 'left');
    // The new view takes the left; Main moves aside, narrowed to its share.
    expect(preview.side!.left).toBeLessThan(preview.main.left);
    expect(preview.main.width).toBeLessThan(1200 - 16);
    expect(preview).toEqual(workSurfacePanes(1200, 800, undefined, 'split', 8, 'right'));
  });

  it('mirrors for the right side', () => {
    const preview = splitDropPreviewPanes(1200, 800, undefined, 8, 'right');
    expect(preview.side!.left).toBeGreaterThan(preview.main.left);
    expect(preview).toEqual(workSurfacePanes(1200, 800, undefined, 'split', 8, 'left'));
  });
});
