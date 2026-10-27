import type { Affine2D } from '@repo/engine/geometry';
import type { PathVertex } from '@repo/engine/nodes';

/**
 * Pen-creation chrome vocabulary — the live preview STATE the pen-creation handler
 * (`PenCreationHandler`, the `'pen-creation'` plugin) exposes, plus the tunable
 * proximity thresholds its affordances key off. Under render-core this state is
 * PULLED each frame by `collectPenCreationChrome` (via `ChromeProducer`) and
 * projected onto the chrome channel — there is no per-gesture renderer.
 */

/** Screen-pixel radius at which the pen shows a vertex-proximity hint ring. */
export const HINT_DIST = 12;
/** Screen-pixel radius at which the pen shows the connect × (a click will close the path). */
export const CONNECT_DIST = 5;

/** A single placed sub-path within an in-progress pen gesture. */
export interface PenPreviewSubPath {
  vertices: PathVertex[];
  closed: boolean;
}

/** The live state of an in-progress pen-creation gesture, projected into chrome each frame. */
export interface PenPreviewState {
  vertices: PathVertex[];
  completedSubPaths: PenPreviewSubPath[];
  cursorWorld: { x: number; y: number } | null;
  parentWorldAffine: Affine2D;
}
