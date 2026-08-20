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
  /**
   * The sync key of the component this node is an INSTANCE of, or `null`.
   *
   * A reference, which is why it sits beside `parentKey` rather than among the
   * properties: properties are opaque values the reconciler moves and compares,
   * and this is a name in the pairing's own key space that each side resolves
   * against its own document. It is also not optional in meaning — an instance
   * without it is not an instance, it is a detached copy.
   */
  readonly componentKey?: string | null;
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
 *
 * ## Why placement names a NEIGHBOUR and not a number
 *
 * A position is stated as "immediately after this sibling" rather than "at index
 * N", because the two sides do not have the same siblings. Content the boundary
 * cut exists on one side only, so an index counted on one side lands somewhere
 * else on the other — and inserting at an absolute index shoves everything
 * behind it along, which means a node nobody touched moves because a node
 * nobody can carry happens to sit in front of it.
 *
 * Naming a neighbour has no such arithmetic. The order of carried content is
 * reproduced exactly, cut content keeps its own order, and nothing moves that
 * was not moved by a person. What is NOT preserved is the interleaving of the
 * two — where a carried node sits relative to a cut one — and that is
 * unpreservable by definition, because one side has no such node at all.
 */
export type SyncOperation =
  | {
      readonly kind: 'create';
      readonly nodeKey: string;
      readonly nodeKind: string;
      readonly parentKey: string | null;
      /** The carried sibling to sit immediately after, or `null` for first. */
      readonly after: string | null;
      /**
       * The component to make this an instance OF — a sync key, resolvable to a
       * node created earlier in the SAME batch, exactly like `parentKey`.
       *
       * `null` on every other kind. It rides on the create and nowhere else
       * because no host can repoint an existing instance: see
       * `SYNC_STRUCTURE_CAPABILITY.bind`.
       */
      readonly componentKey: string | null;
      readonly properties: SyncPropertyBag;
    }
  | { readonly kind: 'delete'; readonly nodeKey: string }
  | {
      readonly kind: 'place';
      readonly nodeKey: string;
      readonly parentKey: string | null;
      /** The carried sibling to sit immediately after, or `null` for first. */
      readonly after: string | null;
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
 * Four of the five are derived, never listed: the registry refusing the node's
 * kind, the registry refusing a property the node cannot be itself without,
 * either refusal reaching the node's children — which cannot exist on a side
 * where their container does not — and an instance whose component did not
 * cross. The fifth, `UnreadableProperty`, comes from a side's own read saying it
 * could not carry the node; the reconciler is told, it does not decide.
 */
export type SyncRejectionReason =
  /** The capability registry has no available way to create this kind. */
  | 'UnsupportedNodeKind'
  /**
   * The node carries a property whose absence would misrepresent it — a mask —
   * and the registry does not carry that property.
   */
  | 'UnsupportedProperty'
  /**
   * The side that holds it could not READ it into the neutral model: its kind
   * maps, but one of its own values has no neutral shape.
   *
   * The one reason here that is not derived from the registry — it is derived
   * from a read that refused, and it arrives with the refusal's own words. See
   * {@link ReconcileInput.unreadable}.
   */
  | 'UnreadableProperty'
  /** Its container could not cross, so there is nothing to put it in. */
  | 'UnsupportedAncestor'
  /**
   * It is an instance of a component that does not cross — or the two sides
   * have come to disagree about which component that is.
   *
   * Its own reason, and not `UnsupportedAncestor`, because a component is not
   * an instance's container: the instance may sit anywhere on the page. What is
   * missing is the thing it is an instance OF, and a designer reading the
   * message has to be told that rather than sent looking at its parent.
   */
  | 'UnboundInstance'
  /**
   * The two sides hold this node as DIFFERENT kinds.
   *
   * The one disagreement nothing used to notice. Every comparison below is
   * about a node's properties or its placement; its KIND was read off whichever
   * side happened to be asked and never compared, so a node that became a frame
   * here and stayed a rectangle there simply diverged, in silence, for as long
   * as the pairing lived.
   *
   * It cannot be resolved the way a property difference is. Last-write-wins on a
   * kind would mean deleting a node on one side and building a different one in
   * its place — losing whatever it contains, and doing so on a guess between two
   * clocks. So it is cut and NAMED, which leaves both documents as their owners
   * made them and tells somebody the two have parted company.
   */
  | 'KindDisagreement';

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
