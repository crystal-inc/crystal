/**
 * Unit tests for the app-wide trigger-anchored modal geometry.
 *
 * The preferred anchor is `surfaceRight + margin`, aligned to the trigger's
 * top — pinned here on the pure function, no DOM needed. Keeping the modal
 * inside the viewport is the overlay's job, not this module's.
 */
import { describe, expect, it } from 'vitest';
import {
  anchorBesideSurface,
  ANCHOR_MARGIN,
} from '@/shared/overlays/modalAnchor';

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
