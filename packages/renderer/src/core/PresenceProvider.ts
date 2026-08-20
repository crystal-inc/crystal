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

import type { NodeComponents } from '@repo/engine/nodes';

export type GestureKind =
  | 'drag' // moving one or more nodes
  | 'creation' // sizing an already-authored node in parent-local space
  | 'local-transform' // property-panel parent-local box edit
  | 'resize' // width/height change via TransformInteraction handle
  | 'rotate' // rotation via TransformInteraction handle
  | 'scale' // scale via TransformInteraction handle
  | 'corner-radius';

/**
 * Per-node override written during a gesture — FULL component values to layer
 * over the committed node. Replace-semantics: a component present here replaces
 * the committed one wholesale (no field-merge), so a producer emits the ENTIRE
 * component value, not a sparse patch.
 *
 * HYBRID TRANSFORM CONTRACT:
 * - `drag`: x/y are true WORLD positions. They stay parent-agnostic across a
 *   preview reparent; body projection re-anchors them under the effective
 *   parent. The remaining transform fields are committed values and inert.
 * - `resize` / `rotate` / `scale`: x/y reversibly encode target parent-local
 *   values as `targetLocal + committedParentOffset` (or committed local x/y
 *   when the raw patch omits that axis). Rotation is
 *   `committedWorld - committedLocal + targetLocal`; its inverse is
 *   `committedLocal + wrap(overrideWorld - committedWorld)`. Width/height/skew/
 *   flipHorizontal are parent-local values. Consumers use the one decoder in
 *   `effectiveTransform` before applying the complete committed parent affine.
 * - `creation` / `local-transform`: every transform field is the target
 *   parent-local value.
 *   This is the property panel's explicit preview/commit contract.
 * - other gesture kinds do not assign transform coordinate semantics.
 *
 * Every other component is verbatim its committed shape.
 */
export type NodeComponentOverride = Partial<NodeComponents>;

export interface GesturePresence {
  /** Stable id for this gesture (for future multiplayer gesture tracking). */
  gestureId: string;
  kind: GestureKind;
  /** Node ids whose transforms are being overridden by this gesture. */
  nodeIds: readonly string[];
  /** Sparse map of overrides. Only nodes in `nodeIds` may appear here. */
  overrides: ReadonlyMap<string, NodeComponentOverride>;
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
   *   - Exact:   `"plugin/status"`     → matches only `"plugin/status"`
   *   - Prefix:  `"plugin/preview/*"`  → matches `"plugin/preview/run-1"`,
   *                                       `"plugin/preview/run-2"`, etc.
   *              `"plugin/*"`          → matches `"plugin/foo"`, `"plugin/bar/baz"`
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

/** Local keyed-presence slot used by the canvas-preference live preview. */
export const CANVAS_BACKGROUND_GESTURE_SLOT = 'gesture/canvasBackground';

/**
 * Read the value stored under `slot` across all users' keyed presences, or
 * `undefined` if unset. Single local user today, so the first match is exact;
 * when multiplayer lands this is where "whose slot wins" gets refined. Takes the
 * minimal `getKeyedPresences` slice so callers (including `DirtyTracker`)
 * don't need the whole provider.
 */
export function readKeyedPresenceSlot(
  presence: Pick<PresenceProvider, 'getKeyedPresences'>,
  slot: string,
): unknown {
  for (const record of presence.getKeyedPresences().values()) {
    if (slot in record) return record[slot];
  }
  return undefined;
}
