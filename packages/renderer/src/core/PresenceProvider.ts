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

  // ── Generic keyed awareness ──────────────────────────────────────────────
  // An orthogonal channel for non-gesture awareness (AI status, preview
  // payloads, etc.). Keys are arbitrary strings; values are opaque. Two
  // visibility levels let callers control broadcast scope:
  //   • setLocalKey  — in-memory + notifies LOCAL subscribeKeyed listeners;
  //                    NOT broadcast to remote peers (AI preview, local draft)
  //   • setSharedKey — in-memory + notifies subscribeKeyed listeners; future
  //                    tasks will also broadcast via Yjs awareness (multiplayer)

  /**
   * Write (or clear, if value is null) a per-user key-value pair.
   * Notifies local `subscribeKeyed` listeners but is NOT broadcast to remote
   * peers. Use this for in-process producers (e.g. AI preview bridge) whose
   * output needs to be consumed in the same client without network round-trips.
   */
  setLocalKey<T>(key: string, value: T | null): void;

  /**
   * Write (or clear, if value is null) a per-user key-value pair AND notify
   * any matching `subscribeKeyed` subscribers. When multiplayer is wired this
   * will also broadcast via Yjs awareness; for now it is in-memory only.
   */
  setSharedKey<T>(key: string, value: T | null): void;

  /**
   * Snapshot of all users' keyed presence records.
   * Returns a fresh ReadonlyMap — do not hold a reference across frames.
   */
  getKeyedPresences(): ReadonlyMap<string, KeyedPresence>;

  /**
   * Subscribe to keyed-presence changes whose key matches `pattern`.
   *
   * Pattern syntax (simple prefix-wildcard — no glob library required):
   *   - Exact:   `"ai/status"`         → matches only `"ai/status"`
   *   - Prefix:  `"ai/preview/*"`      → matches `"ai/preview/run-1"`,
   *                                       `"ai/preview/run-2"`, etc.
   *              `"ai/*"`              → matches `"ai/foo"`, `"ai/bar/baz"`
   *
   * The trailing `*` is the only supported wildcard. Any other `*` inside
   * the pattern is treated as a literal character.
   *
   * Returns an unsubscribe function.
   */
  subscribeKeyed(
    pattern: string,
    cb: (userId: string, key: string, value: unknown) => void,
  ): () => void;
}

/** Generic per-user key-value awareness record. Used by AI bridge etc. */
export interface KeyedPresence {
  [key: string]: unknown;
}
