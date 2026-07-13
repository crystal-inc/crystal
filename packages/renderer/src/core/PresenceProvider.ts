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
  | 'drag'        // moving one or more nodes
  | 'resize'      // width/height change via TransformInteraction handle
  | 'rotate'      // rotation via TransformInteraction handle
  | 'scale'       // scale via TransformInteraction handle
  | 'corner-radius';

/**
 * Per-node override written during a gesture — FULL component values to layer
 * over the committed node. Replace-semantics: a component present here replaces
 * the committed one wholesale (no field-merge), so a producer emits the ENTIRE
 * component value, not a sparse patch.
 *
 * SPECIAL CASE — a `transform` override's `x`/`y` are WORLD-space (NOT
 * parent-local), the single source of truth for "where the node is during the
 * gesture": chrome reads it verbatim, and each backend body renderer converts it
 * to its own local frame (render-core: a translation delta off the committed
 * parent; PixiJS: local within the reparented container). World-space keeps the
 * override unambiguous across a `drag`'s preview-reparent (the body lives under
 * the preview parent while the graph still says the committed one) AND
 * multiplayer-ready (a remote peer renders the ghost from the world position
 * directly). `width`/`height`/`rotation` are local, as on `TransformComponent`.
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

// ── Gesture docState keyed slots ───────────────────────────────────────────
// A `LiveGesture` docState/variable preview lands on a keyed presence slot
// prefixed `gesture/` (see LiveGesture.preview). These constants are the single
// source of truth for the canvas-background slot, shared by the writer
// (LiveGesture), the readers (DirtyTracker → dirty flag, BackgroundRenderer →
// live preview) and the commit write-back (writeDocStateOverrides), so the slot
// string can never drift between them.

/** Prefix every LiveGesture docState/variable keyed preview lands under. */
export const GESTURE_KEYED_PREFIX = 'gesture/';

/** The docState KEY a canvas-background gesture previews under — the un-prefixed
 *  key a caller passes to `preview({ kind: 'docState', key })`. */
export const CANVAS_BACKGROUND_DOC_STATE_KEY = 'canvasBackground';

/** The keyed-presence SLOT a canvas-background docState preview occupies
 *  (`gesture/canvasBackground`). Read each frame by BackgroundRenderer +
 *  DirtyTracker; written back to the doc by writeDocStateOverrides on commit. */
export const CANVAS_BACKGROUND_GESTURE_SLOT = `${GESTURE_KEYED_PREFIX}${CANVAS_BACKGROUND_DOC_STATE_KEY}`;

/**
 * Read the value stored under `slot` across all users' keyed presences, or
 * `undefined` if unset. Single local user today, so the first match is exact;
 * when multiplayer lands this is where "whose slot wins" gets refined. Takes the
 * minimal `getKeyedPresences` slice so callers (DirtyTracker, BackgroundRenderer)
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
