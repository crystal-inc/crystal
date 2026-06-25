/**
 * Unit tests for the pop-out modal anchor clamp (Variables 2.0 — C2).
 *
 * The pop-out trigger lives at the panel's right edge, so the preferred
 * anchor (`rect.right + margin`) would push the 560×480 modal off-screen.
 * `clampAnchorToViewport` must keep the WHOLE modal inside the viewport with a
 * margin regardless of trigger position — these tests pin that contract on a
 * pure function (no DOM needed).
 */
import { describe, expect, it } from 'vitest';
import {
  anchorFromTriggerRect,
  clampAnchorToViewport,
  MANAGER_MODAL_W,
  MANAGER_MODAL_H,
  ANCHOR_MARGIN,
} from '@/features/variables/shared/modalAnchor';

const viewport = { width: 1440, height: 900 };

/** Minimal DOMRect-shaped stub (only the fields `anchorFromTriggerRect` reads). */
function rect(partial: { right: number; top: number }): DOMRect {
  return { right: partial.right, top: partial.top } as DOMRect;
}

describe('anchorFromTriggerRect', () => {
  it('anchors just to the right of the trigger top edge (default margin)', () => {
    expect(anchorFromTriggerRect(rect({ right: 100, top: 40 }))).toEqual({
      x: 100 + ANCHOR_MARGIN,
      y: 40,
    });
  });

  it('honors a custom margin', () => {
    expect(anchorFromTriggerRect(rect({ right: 100, top: 40 }), 20)).toEqual({
      x: 120,
      y: 40,
    });
  });
});

describe('manager modal dimension constants', () => {
  // Drift guard: these MUST match the literal `w-[560px] h-[480px]` Tailwind
  // classes on the expanded Dialog in VariableManager.tsx. Tailwind can only
  // read literal arbitrary-value classes, so the className can't import these
  // constants — this assertion is what keeps the clamp math and the rendered
  // size in lockstep.
  it('match the Dialog className (560 × 480)', () => {
    expect(MANAGER_MODAL_W).toBe(560);
    expect(MANAGER_MODAL_H).toBe(480);
  });
});

describe('clampAnchorToViewport', () => {
  it('leaves an already-on-screen anchor untouched', () => {
    const anchor = clampAnchorToViewport({ x: 100, y: 120 }, viewport);
    expect(anchor).toEqual({ x: 100, y: 120 });
  });

  it('pulls a right-edge trigger anchor back so the whole modal fits', () => {
    // A right-edge pop-out: trigger at x≈1400 → preferred x = 1408, which would
    // overflow (1408 + 560 = 1968 > 1440).
    const anchor = clampAnchorToViewport({ x: 1408, y: 120 }, viewport);

    expect(anchor.x + MANAGER_MODAL_W).toBeLessThanOrEqual(
      viewport.width - ANCHOR_MARGIN,
    );
    expect(anchor.x).toBe(viewport.width - MANAGER_MODAL_W - ANCHOR_MARGIN);
    // y was already fine.
    expect(anchor.y).toBe(120);
  });

  it('keeps both axes within the viewport for a bottom-right trigger', () => {
    const anchor = clampAnchorToViewport(
      { x: 1430, y: 880 },
      viewport,
    );

    expect(anchor.x).toBeGreaterThanOrEqual(ANCHOR_MARGIN);
    expect(anchor.x + MANAGER_MODAL_W).toBeLessThanOrEqual(
      viewport.width - ANCHOR_MARGIN,
    );
    expect(anchor.y).toBeGreaterThanOrEqual(ANCHOR_MARGIN);
    expect(anchor.y + MANAGER_MODAL_H).toBeLessThanOrEqual(
      viewport.height - ANCHOR_MARGIN,
    );
  });

  it('clamps a negative/off-top-left anchor up to the margin', () => {
    const anchor = clampAnchorToViewport({ x: -50, y: -30 }, viewport);
    expect(anchor).toEqual({ x: ANCHOR_MARGIN, y: ANCHOR_MARGIN });
  });

  it('pins the origin to the margin when the modal is larger than the viewport', () => {
    // Tiny viewport where modal cannot fit — origin must stay at the top-left
    // margin (never NaN, never a negative max flipping the clamp).
    const tiny = { width: 300, height: 200 };
    const anchor = clampAnchorToViewport({ x: 250, y: 180 }, tiny);
    expect(anchor).toEqual({ x: ANCHOR_MARGIN, y: ANCHOR_MARGIN });
  });
});
