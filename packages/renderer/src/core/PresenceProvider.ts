/**
 * Ephemeral renderer awareness. Local gestures and explicitly authored scene
 * previews do not mutate the committed graph during pointer movement. Optional
 * typed collaborator/view/text channels connect the renderer to the host's
 * transport without importing networking or product state.
 *
 * Numeric remote gestures remain a compatibility seam for dirty tracking;
 * page-scoped collaborators carry cursors, selections and authored previews.
 */

import type { BaseNode, NodeComponents } from '@repo/engine/nodes';
import type {
  LocalSceneComponentPatch,
  SceneGraphLike,
} from '@repo/engine/scene';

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

/**
 * A group whose committed geometry is carried by one world-space translation.
 * The candidate search can query the committed spatial index backwards and
 * validate the few returned nodes against the live scene. This is a snapshot
 * of one gesture frame, never persisted or retained after the gesture ends.
 */
export interface RigidGestureTranslation {
  /** Identity and revision of the committed scene whose index is queried. */
  readonly sourceGraph: SceneGraphLike;
  readonly sourceVersion: number;
  readonly dx: number;
  readonly dy: number;
  /** Maximum root displacement from dx/dy (e.g. transform write rounding). */
  readonly errorX: number;
  readonly errorY: number;
  /** Carried roots and descendants, captured once when the gesture begins. */
  readonly nodeIds: ReadonlySet<string>;
}

export interface GesturePresence {
  /** Stable id for this gesture (for future multiplayer gesture tracking). */
  gestureId: string;
  kind: GestureKind;
  /** Node ids whose transforms are being overridden by this gesture. */
  nodeIds: readonly string[];
  /** Sparse map of overrides. Only nodes in `nodeIds` may appear here. */
  overrides: ReadonlyMap<string, NodeComponentOverride>;
  /** Present only when every carried node has a bounded rigid translation. */
  rigidTranslation?: RigidGestureTranslation;
}

/** Explicitly authored preview; transform patches here are parent-local. */
export interface AuthoredSceneFrame {
  readonly overrides: ReadonlyMap<string, LocalSceneComponentPatch>;
  readonly ghosts: readonly {
    node: BaseNode;
    parentId: string | null;
    index?: string;
  }[];
  readonly hiddenNodeIds: readonly string[];
  readonly reparents: readonly {
    nodeId: string;
    parentId: string | null;
    index?: string;
  }[];
  readonly reorders: readonly { nodeId: string; index: string }[];
}

export interface AuthoredScenePreview extends AuthoredSceneFrame {
  readonly previewId: string;
}

export interface AuthoredDocumentPreview {
  readonly previewId: string;
  readonly pages: ReadonlyMap<string, AuthoredSceneFrame>;
}

export interface RemoteTextSelection {
  readonly nodeId: string;
  readonly from: number;
  readonly to: number;
}

export interface LocalViewState {
  readonly pageId: string;
  readonly cursor: { readonly x: number; readonly y: number } | null;
  readonly selectedNodeIds: readonly string[];
  readonly tool?: string;
  readonly textSelection?: RemoteTextSelection;
}

/** One connection/view; transport supplies a stable deterministic ordering. */
export interface RemoteCollaborator extends LocalViewState {
  readonly id: string;
  readonly connectionId: string;
  readonly viewId: string;
  readonly userId: string;
  readonly name: string;
  /** Straight packed 0xRRGGBBAA. */
  readonly color: number;
  /** Existing protocol source-frame identity; stable across cursor-only decoding. */
  readonly previewRevision?: string;
  readonly gesture?: GesturePresence;
  readonly scenePreview?: AuthoredScenePreview;
}

/** Geometry can read the local pose without receiving a writable awareness owner. */
export type LocalPresenceReader = Pick<PresenceProvider, 'getLocalPresence'>;

export interface PresenceProvider {
  /** The view owner cancels active authored work on page/connection disposal. */
  subscribeLocalEditInvalidation?(listener: () => void): () => void;
  publishLocalTextSelection?(selection: RemoteTextSelection | null): void;
  beginAuthoredCommit?(gestureId: string): () => void;
  getRemoteCollaborators?(pageId: string): readonly RemoteCollaborator[];
  publishLocalViewState?(state: LocalViewState): void;
  publishLocalAuthoredEdit?(gesture: GesturePresence | null): void;
  publishLocalScenePreview?(preview: AuthoredScenePreview | null): void;
  publishLocalDocumentPreview?(preview: AuthoredDocumentPreview | null): void;
  /** Read the local client's in-flight gesture, if any. */
  getLocalPresence(): GesturePresence | null;
  /** Local evaluated pose and its shareable semantic source may differ. */
  setLocalPresence(
    next: GesturePresence | null,
    authoredSnapshot?: GesturePresence | null,
  ): void;
  /** Numeric remote gesture compatibility snapshot for dirty tracking. */
  getRemotePresences(): ReadonlyMap<number, GesturePresence>;
  /** Subscribe to any local OR remote presence change. */
  subscribe(cb: () => void): () => void;

  // ── Generic keyed awareness ──────────────────────────────────────────────
  // In-process keyed records for draft/plugin/local extension state. Generic
  // keys and opaque values are not network-broadcast; only explicit typed
  // collaborator and authored-preview capabilities cross the host transport.

  /**
   * Write (or clear, if value is null) a per-user key-value pair.
   * Notifies local `subscribeKeyed` listeners but is NOT broadcast to remote
   * peers. Use this for in-process producers (e.g. local draft state) whose
   * output needs to be consumed in the same client without network round-trips.
   */
  setLocalKey<T>(key: string, value: T | null): void;

  /**
   * Write (or clear, if value is null) a per-user key-value pair AND notify
   * matching in-process `subscribeKeyed` subscribers. This legacy shared-key
   * name does not authorize broadcasting arbitrary values over the network.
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

/** Private per-user canvas-preference preview; never authored document awareness. */
export const CANVAS_BACKGROUND_GESTURE_SLOT = 'gesture/canvasBackground';

/**
 * Read the value stored under `slot` across all users' keyed presences, or
 * `undefined` if unset. The registry owner determines which in-process records
 * are visible; this reader returns the first matching slot. Network awareness
 * uses the separate typed collaborator channels.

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
/** Marks temporary transform ancestors that the collaboration encoder may omit
 * when a complete drag pose exceeds the existing transport limits. */
export const DRAG_LIFT_CARRIER = Symbol('drag-lift-carrier');
