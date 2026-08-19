/**
 * The reconciler's vocabulary: plain objects only.
 *
 * Nothing in this folder imports a document, a CRDT, a host API or a socket, and
 * nothing ever will — that is what makes every decision in canvas sync a table
 * test over literals. Later tickets widen these types; they do not add a second
 * seam beside them.
 */

/** One node, as one side sees it. */
export interface SyncNodeState {
  /** The client-owned identity both sides are keyed by. */
  readonly nodeKey: string;
  /** The side's own kind word. The fidelity rule reads it; nothing else does. */
  readonly kind: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
}

/** One page, as one side sees it, at one moment. */
export interface SyncPageState {
  /** That side's clock. Used only to break a simultaneous-edit tie. */
  readonly observedAt: number;
  readonly nodes: readonly SyncNodeState[];
}

/**
 * The last state the two sides agreed on.
 *
 * This is a delta-state baseline, NOT a replay log: it says where things were,
 * never how they got there. A baseline a week old therefore converges in one
 * pass instead of replaying a week of edits.
 */
export interface SyncBaseline {
  readonly nodes: readonly SyncNodeState[];
}

/** The empty baseline — what a brand new pairing starts from. */
export const EMPTY_BASELINE: SyncBaseline = { nodes: [] };

/**
 * The one operation this tracer carries. The union exists so the next property
 * is a member here rather than a redesign.
 */
export type SyncOperation = {
  readonly kind: 'move';
  readonly nodeKey: string;
  readonly x: number;
  readonly y: number;
};

/** Why a node was cut. Mirrors the protocol's closed `RejectionReason`. */
export type SyncRejectionReason = 'UnsupportedNodeKind' | 'UnmappedNode';

/** A cut node, named together with its reason so the product can say both. */
export interface SyncRejection {
  readonly nodeKey: string;
  readonly name: string;
  readonly kind: string;
  readonly reason: SyncRejectionReason;
}

/**
 * The node kinds this tracer carries — one, deliberately.
 *
 * TODO: breadth of coverage is later tickets' work. When it arrives this set is
 * derived from the capability registry rather than listed here, so the two
 * cannot drift (see the fidelity rule in the parent spec).
 */
export const SUPPORTED_NODE_KINDS: ReadonlySet<string> = new Set(['rectangle']);

/**
 * Positions closer than this are the same position.
 *
 * A design tool normalizes geometry through a transform matrix, so a written
 * `100` reads back as `99.99999`. Exact comparison would see a difference,
 * write it back, read a new rounding, and loop forever.
 */
export const DEFAULT_POSITION_TOLERANCE = 0.001;
