import { describe, expect, it } from 'vitest';
import { resolveSplitDropZone } from '@/features/editor/core/editor-space/splitDropZone';
import { splitPaneGeometry } from '@/features/editor/core/editor-space/workSurfacePanes';

const AREA = { x: 100, y: 50, width: 1000, height: 600 };
const LAYOUT = { shares: { main: 2 / 3, side: 1 / 3 }, maximizedPaneId: null };

describe('resolveSplitDropZone', () => {
  it('answers the right half over the trailing half, in window coordinates', () => {
    const zone = resolveSplitDropZone({ x: 900, y: 300 }, AREA, LAYOUT, 6);
    const { side } = splitPaneGeometry(1000, 600, LAYOUT, 6);
    expect(zone).toEqual({
      side: 'right',
      rect: {
        x: 100 + side.left,
        y: 50 + side.top,
        width: side.width,
        height: side.height,
      },
    });
  });

  it('answers the left half over the leading half', () => {
    const zone = resolveSplitDropZone({ x: 300, y: 300 }, AREA, LAYOUT, 6);
    const { main } = splitPaneGeometry(1000, 600, LAYOUT, 6);
    expect(zone).toEqual({
      side: 'left',
      rect: {
        x: 100 + main.left,
        y: 50 + main.top,
        width: main.width,
        height: main.height,
      },
    });
  });

  it('reads each half from the mirrored split when Main sits on the right', () => {
    const geometry = splitPaneGeometry(1000, 600, LAYOUT, 6, 'right');
    const left = resolveSplitDropZone({ x: 300, y: 300 }, AREA, LAYOUT, 6, 'right');
    const right = resolveSplitDropZone({ x: 900, y: 300 }, AREA, LAYOUT, 6, 'right');
    expect(left?.side).toBe('left');
    expect(left?.rect.x).toBe(100 + geometry.side.left);
    expect(left?.rect.width).toBe(geometry.side.width);
    expect(right?.side).toBe('right');
    expect(right?.rect.width).toBe(geometry.main.width);
  });

  it('offers nothing outside the work area', () => {
    expect(resolveSplitDropZone({ x: 900, y: 20 }, AREA, LAYOUT, 6)).toBe(null);
    expect(resolveSplitDropZone({ x: 1200, y: 300 }, AREA, LAYOUT, 6)).toBe(
      null,
    );
  });

  it('previews the restored split even while a pane is maximized', () => {
    const maximized = { ...LAYOUT, maximizedPaneId: 'side' };
    expect(
      resolveSplitDropZone({ x: 900, y: 300 }, AREA, maximized, 6),
    ).toEqual(resolveSplitDropZone({ x: 900, y: 300 }, AREA, LAYOUT, 6));
  });

  it('offers nothing before the work area has been measured', () => {
    expect(
      resolveSplitDropZone(
        { x: 0, y: 0 },
        { x: 0, y: 0, width: 0, height: 0 },
        LAYOUT,
        6,
      ),
    ).toBe(null);
  });
});
