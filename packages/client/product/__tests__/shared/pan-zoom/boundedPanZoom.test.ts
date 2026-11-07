import { describe, expect, it } from 'vitest';
import {
  INITIAL_PAN_ZOOM,
  panBy,
  zoomBy,
  type PanZoomBounds,
} from '@/shared/pan-zoom/boundedPanZoom';

const bounds: PanZoomBounds = {
  minScale: 0.5,
  maxScale: 2,
  maxOffset: { x: 300, y: 200 },
};

describe('bounded pan and zoom', () => {
  it('pans by the given distance inside the bounds', () => {
    expect(panBy(INITIAL_PAN_ZOOM, 40, -30, bounds)).toEqual({
      scale: 1,
      offset: { x: 40, y: -30 },
    });
  });

  it('stops panning at the edge of the allowed travel', () => {
    expect(panBy(INITIAL_PAN_ZOOM, 9_000, -9_000, bounds).offset).toEqual({
      x: 300,
      y: -200,
    });
  });

  it('zooms about the anchor, keeping the point under it still', () => {
    const view = zoomBy(INITIAL_PAN_ZOOM, 2, { x: 100, y: 0 }, bounds);
    expect(view.scale).toBe(2);
    // The content point under the anchor was at 100; it is still at 100.
    expect(view.offset.x + 100 * view.scale).toBe(100);
    expect(view.offset).toEqual({ x: -100, y: 0 });
  });

  it('holds the scale inside its range', () => {
    expect(zoomBy(INITIAL_PAN_ZOOM, 10, { x: 0, y: 0 }, bounds).scale).toBe(2);
    expect(zoomBy(INITIAL_PAN_ZOOM, 0.01, { x: 0, y: 0 }, bounds).scale).toBe(
      0.5,
    );
  });

  it('returns the same view when nothing can move', () => {
    const atEdge = panBy(INITIAL_PAN_ZOOM, 300, 0, bounds);
    expect(panBy(atEdge, 50, 0, bounds)).toBe(atEdge);
    const atMax = zoomBy(INITIAL_PAN_ZOOM, 2, { x: 0, y: 0 }, bounds);
    expect(zoomBy(atMax, 1.5, { x: 0, y: 0 }, bounds)).toBe(atMax);
  });
});
