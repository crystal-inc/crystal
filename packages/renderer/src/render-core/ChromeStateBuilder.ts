import type { SnapLine } from '@repo/engine/snapping';
import type { FlatChromeState } from './encodeChrome';

/**
 * Pure builder for the chrome channel's per-frame `FlatChromeState`. The engine
 * gathers the imperatively-pushed chrome inputs each frame the chrome changes,
 * calls this, then `serializeChrome` → `core.setChrome(bytes)`.
 *
 * 7a wires only the TRIVIAL imperatively-pushed chrome: the marquee rectangle
 * and snap guide lines (both world-space, both fed straight from gesture state).
 * Selection boxes, hover outline, container labels, and remote cursors come in
 * 7b — they slot into the (currently empty) arrays below without changing this
 * function's call shape.
 */

/** A marquee drag's start + current world corners (the gesture's raw state). */
export interface MarqueeDragWorld {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

export interface ChromeStateInputs {
  /** Active marquee drag (world corners), or null when not marqueeing. */
  marquee: MarqueeDragWorld | null;
  /** Active snap guides (world-space), from the live transform/drag gesture. */
  snapLines: readonly SnapLine[];
  theme: 'light' | 'dark';
  /** Theme selection accent color, 0xRRGGBBAA straight. */
  selectionColor: number;
  /** Theme primary accent color, 0xRRGGBBAA straight. */
  primaryColor: number;
}

/** Build the per-frame chrome snapshot from the current imperative inputs. */
export function buildChromeState(inputs: ChromeStateInputs): FlatChromeState {
  return {
    // 7b: selection boxes (+ handles), hover outline, labels, cursors.
    selection: [],
    snapLines: inputs.snapLines.map((line) => ({
      axis: line.axis === 'x' ? 0 : 1,
      value: line.value,
    })),
    marquee:
      inputs.marquee !== null
        ? {
            x: Math.min(inputs.marquee.startX, inputs.marquee.currentX),
            y: Math.min(inputs.marquee.startY, inputs.marquee.currentY),
            w: Math.abs(inputs.marquee.currentX - inputs.marquee.startX),
            h: Math.abs(inputs.marquee.currentY - inputs.marquee.startY),
          }
        : null,
    hover: null,
    labels: [],
    cursors: [],
    selectionColor: inputs.selectionColor >>> 0,
    primaryColor: inputs.primaryColor >>> 0,
    theme: inputs.theme,
  };
}
