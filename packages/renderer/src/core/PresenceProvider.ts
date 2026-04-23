/**
 * Ephemeral per-user gesture state — drag previews, active resize handles,
 * marquee selection rects. NOT persisted to the SceneGraph; NOT captured
 * in undo. Remote peers subscribe to `getRemotePresences()` to render
 * live ghosts during collaborative sessions.
 *
 * Local writes come from the interaction layer (NodeDragInteraction etc.)
 * during pointer events. On gesture end the interaction commits the final
 * state into the SceneGraph via a single transact() and clears presence.
 */

export type GestureKind =
  | 'drag'        // moving one or more nodes
  | 'resize'      // width/height change via TransformInteraction handle
  | 'rotate'      // rotation via TransformInteraction handle
  | 'scale'       // scale via TransformInteraction handle
  | 'corner-radius';

/** Per-node override written during a gesture. */
export interface NodeTransformOverride {
  /**
   * Local (parent-relative) position. Replaces node.components.transform.(x,y)
   * when rendering — the node's parent in the SceneGraph is the reference
   * frame. Used by `resize`/`rotate`/`corner-radius` gestures which never
   * reparent; `drag` mutates the graph live with an ephemeral origin and
   * does NOT write to presence.
   */
  x?: number;
  y?: number;
  /** Local dimensions. Overrides node.components.transform.(width,height). */
  width?: number;
  height?: number;
  /** Rotation in degrees (matches TransformComponent). Overrides transform.rotation. */
  rotation?: number;
  /** Corner radius override — number or 4-tuple, same shape as CornerRadiusComponent. */
  cornerRadius?: number | [number, number, number, number];
}

export interface GesturePresence {
  /** Stable id for this gesture (for future multiplayer gesture tracking). */
  gestureId: string;
  kind: GestureKind;
  /** Node ids whose transforms are being overridden by this gesture. */
  nodeIds: readonly string[];
  /** Sparse map of overrides. Only nodes in `nodeIds` may appear here. */
  overrides: ReadonlyMap<string, NodeTransformOverride>;
}

export interface PresenceProvider {
  /** Read the local client's in-flight gesture, if any. */
  getLocalPresence(): GesturePresence | null;
  /** Write or clear the local client's in-flight gesture. */
  setLocalPresence(next: GesturePresence | null): void;
  /** Snapshot of remote peers' gestures (empty until multiplayer ships). */
  getRemotePresences(): ReadonlyMap<number, GesturePresence>;
  /** Subscribe to any local OR remote presence change. */
  subscribe(cb: () => void): () => void;
}
