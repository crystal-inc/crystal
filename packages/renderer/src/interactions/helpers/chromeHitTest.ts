/**
 * Screen-space hit-testing for selection chrome — the resize handles and the
 * off-corner rotation hot-zones. Extracted from `SelectionRenderer.hitTestHandles`
 * so the gesture layer can pick a handle / rotate gesture independently of which
 * renderer (Pixi today, engine-drawn chrome at flip) painted the chrome.
 *
 * All coordinates are screen-space px. The geometry (handle screen points +
 * corner outward vectors) is produced by the selection renderer each frame and
 * handed in — this module is pure, no engine/renderer state.
 */
import type { Point, HandlePosition } from '@repo/engine/geometry';
import { SELECTION_HANDLE_SIZE, SELECTION_ROTATE_ZONE } from '../../config';

export interface HandleHit {
  type: 'handle';
  position: HandlePosition;
}

export interface RotateHit {
  type: 'rotate';
}

export type SelectionHit = HandleHit | RotateHit | null;

/** A handle's screen position + which resize handle it is. */
export interface HandleHitInfo {
  position: HandlePosition;
  screenX: number;
  screenY: number;
}

/** A corner's screen position + its outward unit vector (away from box center). */
export interface CornerHitInfo {
  pos: Point;
  outX: number;
  outY: number;
}

/** The screen geometry needed to hit-test the chrome of one selection. */
export interface SelectionHitGeometry {
  handles: HandleHitInfo[];
  corners: CornerHitInfo[];
}

/**
 * Pick the resize handle or rotation arc under the screen point, or null. A
 * handle hit always wins over the rotate arc (handles sit inside the arc). The
 * rotate arc is the band just OUTSIDE each corner, gated on the point lying in
 * the corner's outward cone (dot-product > 0.3) so the inner box stays free.
 */
export function hitTestHandles(
  screenX: number,
  screenY: number,
  geometry: SelectionHitGeometry,
): SelectionHit {
  const hitRadius = SELECTION_HANDLE_SIZE / 2 + 2;

  for (const handle of geometry.handles) {
    const dx = screenX - handle.screenX;
    const dy = screenY - handle.screenY;
    if (dx * dx + dy * dy <= hitRadius * hitRadius) {
      return { type: 'handle', position: handle.position };
    }
  }

  const rotateRadius = SELECTION_HANDLE_SIZE / 2 + SELECTION_ROTATE_ZONE;
  for (const corner of geometry.corners) {
    const dx = screenX - corner.pos.x;
    const dy = screenY - corner.pos.y;
    const dist = dx * dx + dy * dy;
    if (dist > hitRadius * hitRadius && dist <= rotateRadius * rotateRadius) {
      const len = Math.sqrt(dist);
      const dotProduct = (dx / len) * corner.outX + (dy / len) * corner.outY;
      if (dotProduct > 0.3) {
        return { type: 'rotate' };
      }
    }
  }

  return null;
}
