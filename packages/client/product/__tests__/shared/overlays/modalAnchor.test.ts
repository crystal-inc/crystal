/**
 * Unit tests for the app-wide trigger-anchored modal geometry.
 *
 * The preferred anchor is `surfaceRight + margin`, aligned to the trigger's
 * top. A pop-out trigger near a panel's right edge can push a modal off-screen
 * from there, and the editor never scrolls — so a modal that positions itself
 * at the RAW point (a draggable Dialog, i.e. the floating Token manager) routes
 * the anchor through `clampAnchorFullyOnScreen`, which keeps the WHOLE modal
 * inside the viewport with a margin. Both are pinned here on the pure
 * functions, no DOM needed.
 */
import { describe, expect, it } from 'vitest';
import {
  anchorBesideSurface,
  clampAnchorFullyOnScreen,
  ANCHOR_MARGIN,
} from '@/shared/overlays/modalAnchor';

const viewport = { width: 1440, height: 900 };
// A representative modal size (the Token manager pop-out is 560×480). The
// helper is size-agnostic, so the test supplies its own dimensions rather than
// importing a feature constant.
const MODAL = { width: 560, height: 480 };

describe('anchorBesideSurface', () => {
  it('anchors just beyond the surface right edge, aligned to the trigger top (default margin)', () => {
    // x from the SURFACE (panel) right edge, y from the TRIGGER top — so the
    // modal sits beside the panel, not over it.
    expect(anchorBesideSurface(240, 40)).toEqual({
      x: 240 + ANCHOR_MARGIN,
      y: 40,
    });
  });

  it('honors a custom margin', () => {
    expect(anchorBesideSurface(240, 40, 20)).toEqual({
      x: 260,
      y: 40,
    });
  });
});

describe('clampAnchorFullyOnScreen', () => {
  it('leaves an already-on-screen anchor untouched', () => {
    const anchor = clampAnchorFullyOnScreen({ x: 100, y: 120 }, viewport, MODAL);
    expect(anchor).toEqual({ x: 100, y: 120 });
  });

  it('pulls a right-edge trigger anchor back so the whole modal fits', () => {
    // A right-edge pop-out: trigger at x≈1400 → preferred x = 1408, which would
    // overflow (1408 + 560 = 1968 > 1440).
    const anchor = clampAnchorFullyOnScreen(
      { x: 1408, y: 120 },
      viewport,
      MODAL,
    );

    expect(anchor.x + MODAL.width).toBeLessThanOrEqual(
      viewport.width - ANCHOR_MARGIN,
    );
    expect(anchor.x).toBe(viewport.width - MODAL.width - ANCHOR_MARGIN);
    // y was already fine.
    expect(anchor.y).toBe(120);
  });

  it('keeps both axes within the viewport for a bottom-right trigger', () => {
    const anchor = clampAnchorFullyOnScreen(
      { x: 1430, y: 880 },
      viewport,
      MODAL,
    );

    expect(anchor.x).toBeGreaterThanOrEqual(ANCHOR_MARGIN);
    expect(anchor.x + MODAL.width).toBeLessThanOrEqual(
      viewport.width - ANCHOR_MARGIN,
    );
    expect(anchor.y).toBeGreaterThanOrEqual(ANCHOR_MARGIN);
    expect(anchor.y + MODAL.height).toBeLessThanOrEqual(
      viewport.height - ANCHOR_MARGIN,
    );
  });

  it('clamps a negative/off-top-left anchor up to the margin', () => {
    const anchor = clampAnchorFullyOnScreen({ x: -50, y: -30 }, viewport, MODAL);
    expect(anchor).toEqual({ x: ANCHOR_MARGIN, y: ANCHOR_MARGIN });
  });

  it('pins the origin to the margin when the modal is larger than the viewport', () => {
    // Tiny viewport where the modal cannot fit — the origin must stay at the
    // top-left margin (never NaN, never a negative max flipping the clamp).
    const anchor = clampAnchorFullyOnScreen(
      { x: 300, y: 300 },
      { width: 400, height: 300 },
      MODAL,
    );

    expect(anchor).toEqual({ x: ANCHOR_MARGIN, y: ANCHOR_MARGIN });
  });
});
