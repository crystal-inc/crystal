import type { TransformComponent } from '../nodes';
import type { AccessibleSceneRole } from '../nodes/typeConfig';
import type { Bounds } from '../geometry';

export interface AccessibilityRuntimeState {
  selected: boolean;
  editing: boolean;
}

/**
 * A contextual, selection-scoped on-canvas CONTROL exposed to the accessibility
 * tree — a selection-box handle, a rotation affordance, or a connector endpoint.
 * Unlike scene-node handles (world-space, riding the scene transform), these are
 * SCREEN-space chrome: fixed pixel size, reprojected on every selection /
 * viewport / geometry change.
 */
export type ContextualControlKind =
  | 'resize-handle'
  | 'rotation-handle'
  | 'path-vertex'
  | 'path-handle'
  | 'connector-endpoint'
  | 'corner-radius-handle';

export interface AccessibleContextualControl {
  /** The scene node this control belongs to. */
  ownerId: string;
  /** Stable, deterministic identity within a reconcile pass (e.g. `${ownerId}:resize:bottom-right`). */
  key: string;
  kind: ContextualControlKind;
  /** Accessible name (e.g. `Card — bottom right resize handle`). */
  name: string;
  role: 'button' | 'slider';
  /** Screen-space (post-viewport) box, in CSS px, centered on the control point. */
  screenBounds: Bounds;
  /** Slider value fields — unused by slice-1 button controls; reserved for a future slider control. */
  valueNow?: number;
  valueMin?: number;
  valueMax?: number;
}

export interface AccessibleSceneNode {
  id: string;
  parentId: string | null;
  name: string;
  role: AccessibleSceneRole;
  hidden: boolean;
  disabled: boolean;
  selected: boolean;
  editing: boolean;
  textEditable: boolean;
  clipsChildren: boolean;
  localTransform: Readonly<TransformComponent>;
}
