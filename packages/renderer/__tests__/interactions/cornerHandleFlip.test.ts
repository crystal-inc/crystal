import { describe, it, expect } from 'vitest';
import { toVisualCornerOrder } from '../../src/selection/cornerGeometry';
import { cornerHandleScreenPositions } from '../../src/interactions/helpers/chromeHitTest';

/**
 * BUG#4 — flipped corner handles must hug the VISUALLY-rounded corner.
 *
 * The fill silhouette paints in LOCAL space under a flip matrix, so a horizontal
 * flip mirrors WHICH stored radius shows at each box corner WITHOUT moving the box
 * corners. The handle for box-corner i must therefore inset by the radius actually
 * painted there — the stored radius at `visualToStoredCorner(i)` — which is exactly
 * what `toVisualCornerOrder` produces before the radii are handed to
 * `cornerHandleScreenPositions`.
 */
describe('toVisualCornerOrder (BUG#4 corner-handle flip mapping)', () => {
  it('is the identity when not flipped', () => {
    expect(toVisualCornerOrder([1, 2, 3, 4], false)).toEqual([1, 2, 3, 4]);
  });

  it('swaps horizontal neighbours when flipped so each box corner shows its painted radius', () => {
    // Stored [TL=1, TR=2, BR=3, BL=4]. After a horizontal flip the radius painted
    // at the visual TL is the stored TR (2), at visual TR is stored TL (1), etc.
    expect(toVisualCornerOrder([1, 2, 3, 4], true)).toEqual([2, 1, 4, 3]);
  });
});

describe('cornerHandleScreenPositions box corners are flip-invariant', () => {
  // The box corners do NOT move under a flip — only which stored radius paints
  // there does. So handle screen POSITIONS (with equal radii) are identical
  // whether or not the node is flipped; only the per-handle radius order changes.
  const base = {
    x: 0,
    y: 0,
    width: 200,
    height: 100,
    rotation: 0,
    viewport: { x: 0, y: 0, scale: 1 },
  };

  it('places the four handles at the four box corners regardless of flip', () => {
    const handles = cornerHandleScreenPositions({
      ...base,
      radii: [0, 0, 0, 0],
    });
    expect(handles).toHaveLength(4);
    // handle 0 = box TL (left half), handle 1 = box TR (right half).
    const tl = handles.find((h) => h.cornerIndex === 0)!;
    const tr = handles.find((h) => h.cornerIndex === 1)!;
    expect(tl.screenX).toBeLessThan(100);
    expect(tr.screenX).toBeGreaterThan(100);
  });
});
