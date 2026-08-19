/**
 * The reconciler's vocabulary: plain objects only.
 *
 * Nothing in this folder imports a document, a CRDT, a host API or a socket, and
 * nothing ever will — that is what makes every decision in canvas sync a table
 * test over literals. It reaches for `../properties` (what a property is measured
 * in) and `../capability` (what the registry says can cross), both of which are
 * plain data of the same kind.
 *
 * ## The key space
 *
 * Every node here is named by a **sync key**, which belongs to neither side. The
 * session mints one per node and holds `syncKey ↔ client node id` beside
 * `syncKey ↔ document node id`; the reconciler never sees either. That is what
 * lets a node introduced on ONE side be talked about before the other side has
 * an id for it — the case a shared client-id key space cannot express, and the
 * reason creation could not round-trip before.
 */

import type { SyncPropertyBag } from '../properties';

/** One node, as one side sees it. */
export interface SyncNodeState {
  /** The pairing-owned identity both sides are keyed by. */
  readonly nodeKey: string;
  /** The neutral kind word. The capability boundary reads it; nothing else does. */
  readonly kind: string;
  /** The sync key of this node's parent, or `null` for a direct child of the page. */
  readonly parentKey: string | null;
  /** Position among siblings, back-to-front. Compared as an ORDER, never as a number. */
  readonly index: number;
  /** Every carried property this side can report. Absent means "cannot report". */
  readonly properties: SyncPropertyBag;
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
 * One change to make to a page.
 *
 * A closed vocabulary, and the whole of what sync can do to a document. There is
 * no operation that says "run this" and no operation that says "make it roughly
 * like that": every member names a node and a change to it.
 *
 * `create` names its parent by sync key too, including the key of a node created
 * earlier in the SAME batch, so a subtree arrives as one ordered list rather than
 * as a negotiation.
 */
export type SyncOperation =
  | {
      readonly kind: 'create';
      readonly nodeKey: string;
      readonly nodeKind: string;
      readonly parentKey: string | null;
      readonly index: number;
      readonly properties: SyncPropertyBag;
    }
  | { readonly kind: 'delete'; readonly nodeKey: string }
  | {
      readonly kind: 'place';
      readonly nodeKey: string;
      readonly parentKey: string | null;
      readonly index: number;
    }
  | { readonly kind: 'update'; readonly nodeKey: string; readonly properties: SyncPropertyBag };

export type SyncOperationKind = SyncOperation['kind'];

/** The same closed set as data, so an operation list can be checked against it. */
export const SYNC_OPERATION_KINDS = {
  create: true,
  delete: true,
  place: true,
  update: true,
} as const satisfies Record<SyncOperationKind, true>;

/**
 * Why a node was cut.
 *
 * Both values are derived, never listed: the first is the capability registry
 * refusing the node's kind, the second is that refusal reaching the node's
 * children, which cannot exist on a side where their container does not.
 */
export type SyncRejectionReason = 'UnsupportedNodeKind' | 'UnsupportedAncestor';

/** A cut node, named together with its reason so the product can say both. */
export interface SyncRejection {
  readonly nodeKey: string;
  readonly name: string;
  readonly kind: string;
  readonly reason: SyncRejectionReason;
  /** The registry capability that refused, in the registry's own words. */
  readonly detail: string;
}

/**
 * Which side's content wins when the two pages first meet.
 *
 * The FIRST pairing is the one moment with no shared history to reason from: both
 * pages are full of nodes the other has never heard of, and every automatic way
 * of guessing which is which — matching names, matching positions, matching tree
 * paths — mis-pairs on a real page, where names repeat and two documents are not
 * the same shape. Mis-pairing is worse than not pairing: it silently moves the
 * wrong thing.
 *
 * So the first pairing does not guess. One side is named as authoritative and the
 * other is rebuilt from it, which makes every correspondence one this pairing
 * CREATED rather than one it inferred. Afterwards there is a shared history, and
 * ordinary reconciliation takes over.
 */
export type SyncAdoption = 'client' | 'document';
