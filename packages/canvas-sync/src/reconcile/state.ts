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
 *
 * **A page is named the same way, and that is the whole of page identity.** At a
 * first pairing there is no correspondence between two files' pages any more than
 * between their nodes, and the trap is worse: `Page 1` exists in every file, so
 * matching on names LOOKS like identity and is not — and where a mis-paired node
 * moves one element, a mis-paired page moves everything on it. So a page earns a
 * sync key by the same route a node does: adoption BUILDS the counterpart and the
 * key is minted as it is built, or a page created later is carried across and the
 * far side reports back what it called the page it made. Nothing is ever inferred
 * from a name, a position, or a count. See {@link SyncAdoption}.
 */

import type { SyncPropertyBag } from '../properties';

/**
 * One page, as one side sees it.
 *
 * A page is CONTENT here, not a container the pairing was configured with: it is
 * created, deleted, renamed and reordered like anything else, and it carries a
 * sync key of its own so that a page existing on only one side can still be
 * talked about. Its two carried facts are its name and its order; everything else
 * about a page is the nodes on it.
 */
export interface SyncPageState {
  /** The pairing-owned identity both sides are keyed by. */
  readonly pageKey: string;
  readonly name: string;
  /** Position among ALL the file's pages. Compared as an ORDER, never as a number. */
  readonly index: number;
}

/** One node, as one side sees it. */
export interface SyncNodeState {
  /** The pairing-owned identity both sides are keyed by. */
  readonly nodeKey: string;
  /**
   * The sync key of the page this node is on.
   *
   * Required, on every node, because `parentKey: null` no longer says where a
   * node is: a pairing binds two FILES, so "a direct child of the page" has to
   * name WHICH page or every file's top level would read as one page's.
   */
  readonly pageKey: string;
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

/** One FILE, as one side sees it, at one moment — every page and everything on them. */
export interface SyncFileState {
  /** That side's clock. Used only to break a simultaneous-edit tie. */
  readonly observedAt: number;
  readonly pages: readonly SyncPageState[];
  /** Every node on every page, each naming the page it is on. */
  readonly nodes: readonly SyncNodeState[];
}

/**
 * The last state the two sides agreed on.
 *
 * This is a delta-state baseline, NOT a replay log: it says where things were,
 * never how they got there. A baseline a week old therefore converges in one
 * pass instead of replaying a week of edits.
 *
 * Pages are in it for the same reason nodes are: without them, a page one side
 * deleted would be indistinguishable from a page the other side just created,
 * and the pairing would either resurrect the deletion or delete the creation.
 */
export interface SyncBaseline {
  readonly pages: readonly SyncPageState[];
  readonly nodes: readonly SyncNodeState[];
}

/** The empty baseline — what a brand new pairing starts from. */
export const EMPTY_BASELINE: SyncBaseline = { pages: [], nodes: [] };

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
      /**
       * The page this node is created on — a page sync key, resolvable to a page
       * created earlier in the SAME batch, exactly like {@link parentKey}.
       *
       * Named on the operation rather than inferred from the parent because a
       * top-level node has no parent to infer it from, and a pairing that binds
       * two files has more than one place such a node could land.
       */
      readonly pageKey: string;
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
      /** The page this node ends up on — moving between pages is an ordinary place. */
      readonly pageKey: string;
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
 * One change to make to a file's PAGES.
 *
 * Its own closed vocabulary beside {@link SyncOperation}, rather than four more
 * members of it, because the two are applied against different things and in a
 * fixed order: a node cannot be created on a page that does not exist yet, and a
 * page cannot be removed while operations still name nodes on it. Keeping them
 * apart makes that order a fact about the result's SHAPE — pages, then nodes —
 * instead of a rule a reader has to know.
 *
 * A page deletion carries its content with it: every host removes a page's nodes
 * with the page, so the reconciler emits no per-node deletion for them, exactly
 * as it emits none for a node inside a subtree that is going.
 */
export type SyncPageOperation =
  | {
      readonly kind: 'create-page';
      readonly pageKey: string;
      readonly name: string;
      /** The carried page to sit immediately after, or `null` for first. */
      readonly after: string | null;
    }
  | { readonly kind: 'delete-page'; readonly pageKey: string }
  | { readonly kind: 'rename-page'; readonly pageKey: string; readonly name: string }
  | {
      readonly kind: 'move-page';
      readonly pageKey: string;
      /** The carried page to sit immediately after, or `null` for first. */
      readonly after: string | null;
    };

export type SyncPageOperationKind = SyncPageOperation['kind'];

/** The same closed set as data, so a page-operation list can be checked against it. */
export const SYNC_PAGE_OPERATION_KINDS = {
  'create-page': true,
  'delete-page': true,
  'rename-page': true,
  'move-page': true,
} as const satisfies Record<SyncPageOperationKind, true>;

/**
 * Page operations split around the node operations they bracket.
 *
 * A page has to EXIST before a node can be created on it, and it must not be
 * REMOVED until every node that is leaving it has been moved off — a node that
 * moved from a deleted page to a surviving one exists on both sides and would
 * otherwise end up on neither, destroyed by a page deletion that ran before the
 * move. So the order is: make and rename and reorder pages, then apply every
 * node operation, then remove the pages that are going.
 *
 * Written once, here, and used by EVERY applier: the Crystal document port, the
 * figma client, and any local client that arrives later. Two implementations of
 * an ordering rule is two chances to get it wrong in a way no test on either
 * side would notice.
 *
 * Generic over the operation shape because the two spaces spell the same
 * vocabulary with different keys — the wire's `create-page` names a `ref`, the
 * reconciler's names a sync key — and the ORDER is the only thing that is the
 * same fact in both. Narrowing it to one of them would mean the other side
 * writing the rule out again.
 *
 * It lives in the reconciler's vocabulary rather than in the protocol so that a
 * client can import it without pulling in the capability boundary it has no use
 * for.
 */
export function splitPageOperations<TOperation extends { readonly kind: string }>(
  operations: readonly TOperation[],
): { readonly before: readonly TOperation[]; readonly after: readonly TOperation[] } {
  return {
    before: operations.filter((operation) => operation.kind !== 'delete-page'),
    after: operations.filter((operation) => operation.kind === 'delete-page'),
  };
}

/**
 * Where something anchored to a NEIGHBOUR actually sits, as an index.
 *
 * An operation names the sibling to sit immediately after, never a number,
 * because the two files do not hold the same content — a number counted on one
 * lands somewhere else on the other. Turning the neighbour back into an index is
 * the last step every applier takes, and it has one trap, which is why this
 * exists rather than a spelling of it per applier:
 *
 * **The moving element must not be counted.** A host that removes it from its
 * position before putting it back is reading an index against the SHORTER list,
 * so an index counted while the element is still in the longer one is one seat
 * too far right whenever the element currently sits BEFORE its anchor. The bug
 * is invisible in the two easy cases — `after: null`, and a backward move —
 * which is exactly the shape of thing several hand-written copies get wrong and
 * no test on any one of them notices.
 *
 * So `moving` is excluded here rather than by the caller, and a caller that has
 * nothing to exclude yet (an element about to be CREATED) passes its key anyway
 * and gets the same answer.
 *
 * An anchor that does not resolve means "first": the neighbour we meant is not
 * in this list, so there is nothing to sit after.
 *
 * **This is the REMOVE-THEN-INSERT convention, and there is a second one.** It
 * is what figma's `insertChild` and `placeNode` mean, what `reorderPages` means
 * on both hosts, and therefore what the wire's `after` is turned into by every
 * applier that splices. Crystal's `SceneGraph.moveNode` means the other thing:
 * it resolves its fractional index against the sibling list WITH the moving node
 * still in it, so `indexOf(after) + 1` is already right there and excluding the
 * node would move it one seat too far left. The two conventions are a fact about
 * two hosts rather than a disagreement to settle, so they are named here
 * together — a caller that reaches for the wrong one gets a bug that only shows
 * on a forward move.
 *
 * Pages and nodes both come through here. A page and a node are the same
 * question asked of different lists, and the answer drifted while there were two
 * of it: the page half was corrected and the node half was left one seat too far
 * right for another ticket to find.
 *
 * `moving` is load-bearing on PAGES today and is a guard on nodes, which is
 * stated rather than left for somebody to discover by deleting it. The
 * reconciler emits a reorder's placements in TARGET order, so by the time a
 * node's own placement is reached its anchor is already in front of it and the
 * exclusion changes nothing — but that is a property of one producer, not of the
 * wire, and the wire permits a single anchored placement whose node is still
 * behind its anchor. The rule is therefore the same rule in both spaces, and the
 * table test beside it is what holds it.
 */
export function seatAfter(
  order: readonly string[],
  moving: string | null,
  after: string | null,
): number {
  if (after === null) return 0;
  const rest = moving === null ? order : order.filter((key) => key !== moving);
  const at = rest.indexOf(after);
  return at < 0 ? 0 : at + 1;
}

/**
 * Why a node was cut.
 *
 * Most are DERIVED, never listed: the registry refusing the node's kind, the
 * registry refusing a property the node cannot be itself without, either refusal
 * reaching the node's children — which cannot exist on a side where their
 * container does not — an instance whose component did not cross, and the two
 * disagreements nothing else explains (a node held as two kinds, an element held
 * on two pages).
 *
 * Two are TOLD to the reconciler rather than decided by it, and each arrives
 * through its own door: `UnreadableProperty` from a side's own read
 * ({@link ReconcileInput.unreadable}) and `UnavailablePage` from a side having
 * tried and failed ({@link ReconcileInput.unavailablePages}).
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
  | 'KindDisagreement'
  /**
   * The PAGE this element is on does not exist on the other side and cannot be
   * made there — or, on the page itself, the page is the thing that cannot be
   * made.
   *
   * The page count is not symmetric between the two tools. Figma's Starter plan
   * caps a file in a team project at three pages (Drafts are unlimited) and
   * Crystal has no cap at all, so a fourth page can be perfectly ordinary on one
   * side and impossible on the other. Dropping that page's content is the
   * accepted answer — but it is a CUT like any other, so the page is named, its
   * elements are named, and the reason travels with them. Never a silent skip.
   *
   * Its own reason and not `UnsupportedAncestor`, because a designer acts on it
   * completely differently: nothing about the element is unsupported and nothing
   * failed to read. The answer is a plan, or one fewer page — not a capability.
   */
  | 'UnavailablePage'
  /**
   * The two sides hold this element on two different PAGES, and this pairing
   * cannot move an element between pages.
   *
   * The page-level twin of `KindDisagreement`, and it is cut for the same
   * reason: resolving it would mean deleting the element on one side and
   * rebuilding it on the other, losing whatever the rebuild cannot carry, on a
   * guess between two clocks. Both documents are left exactly as their owners
   * made them, and somebody is told the two have parted company.
   */
  | 'PageDisagreement';

/**
 * The kind word a PAGE is cut under.
 *
 * A page cut travels through the same channel an element cut does — one list,
 * one sentence, one surface — because a designer asking "what did not cross"
 * should not have two places to look. This is what tells the two apart when the
 * list is read back.
 */
export const SYNC_PAGE_KIND = 'page';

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
 * How the two FILES meet when they first meet.
 *
 * The FIRST pairing is the one moment with no shared history to reason from: both
 * files are full of pages and nodes the other has never heard of, and every
 * automatic way of guessing which is which — matching names, matching positions,
 * matching tree paths — mis-pairs on a real document, where names repeat and two
 * files are not the same shape. Mis-pairing is worse than not pairing: it
 * silently moves the wrong thing.
 *
 * So the first pairing does not guess. What it does instead is one of three
 * things, and every one of them ends with the same property: **every
 * correspondence is one this pairing CREATED, never one it inferred.**
 *
 * - `merge` — the DEFAULT, and the only one that deletes nothing. Neither side is
 *   authoritative: everything the client holds is created on the document and
 *   everything the document holds is created on the client, each at its own
 *   coordinates. See below, because the consequence is the whole of why this is
 *   safe rather than merely gentle.
 * - `client` — the client's file is authoritative and the document is rebuilt
 *   from it. Everything this document held is REMOVED.
 * - `document` — the mirror image; the client's file is rebuilt.
 *
 * **This is exactly how page identity is settled, and it is why nothing here
 * matches pages by name.** Two files both holding a `Page 1` and a `Page 2` is the
 * ordinary case, not the exotic one — the names say nothing about whether the two
 * hold the same work. Under a REBUILD the losing side's pages are removed and the
 * winning side's are rebuilt in their place, so each surviving page's key is one
 * this pairing minted while it built the page, and no `Page 1` was ever laid over
 * another. Where a mis-paired node moves one element, a mis-paired page moves
 * everything on it, so this is the one place the rule is strictest.
 *
 * ## Why a merge does not need an identity it does not have
 *
 * A merge is a union, and a union of two files with no correspondence between
 * them duplicates whatever both of them hold. That is stated rather than hidden,
 * because the alternative — deciding that two elements are "the same" from their
 * names, their coordinates or their tree paths — is the guess this whole feature
 * refuses. Two rectangles at the same spot in two documents are not known to be
 * the same rectangle.
 *
 * What makes the duplication liveable is that **a page is carried content**. A
 * page one side holds does not exist on the other, so it is CREATED there, and
 * every element on it is created on that new page. Arriving content therefore
 * lands on its own pages, at its own coordinates, with nothing already under it —
 * the separation the person needs comes out of the page rules rather than out of
 * an offset somebody invented. Nothing is moved and nothing is renamed, so a
 * merge is reversible by deleting a page.
 *
 * The person then merges by hand, on the canvas, where they can see both. After
 * that there is a shared history and ordinary reconciliation takes over with no
 * special case at all: `merge` is simply the mode in which neither side is
 * authoritative, which is the state EVERY pass after the first is already in.
 */
export type SyncAdoption = 'client' | 'document' | 'merge';

/**
 * The same closed set as data, so a mode arriving from outside can be checked
 * against it — with {@link Object.hasOwn}, never with `in`, which would accept
 * `constructor` and every other name on the prototype chain.
 */
export const SYNC_ADOPTIONS = {
  client: true,
  document: true,
  merge: true,
} as const satisfies Record<SyncAdoption, true>;

/**
 * What a first pairing does when nobody has said otherwise.
 *
 * The mode that cannot destroy anything is the one a person gets by default, and
 * the two that can are reached only by choosing them and — where the choice
 * would remove content — by confirming them on the side that loses it.
 */
export const DEFAULT_SYNC_ADOPTION: SyncAdoption = 'merge';

/**
 * Which side, if either, is authoritative in each mode.
 *
 * A table rather than two comparisons, and exhaustive over {@link SyncAdoption},
 * so that a fourth mode cannot be added without SAYING which side it rebuilds.
 * The alternative — `adopt === 'document'` scattered through the reconciler —
 * makes a new mode mean "merge" by silence, which is the one kind of default
 * this feature must never acquire by accident.
 */
export const ADOPTION_AUTHORITY = {
  client: 'client',
  document: 'document',
  merge: null,
} as const satisfies Record<SyncAdoption, 'client' | 'document' | null>;

/**
 * The authoritative side of a mode, or `null` when neither is.
 *
 * Reads the table above by own-property lookup, so a value that reached here
 * without passing a parser — the reconciler is a library and its callers are not
 * all in this package — cannot pick a member off `Object.prototype`.
 */
export function authoritativeSide(adopt: SyncAdoption | undefined): 'client' | 'document' | null {
  if (adopt === undefined || !Object.hasOwn(ADOPTION_AUTHORITY, adopt)) return null;
  return ADOPTION_AUTHORITY[adopt];
}

/**
 * What one adoption mode would do to ONE side, before anything is written.
 *
 * Counts rather than lists, deliberately. A first pairing between two real files
 * moves hundreds of elements, and a surface that named them would be a wall of
 * text nobody reads at the exact moment somebody has to decide something. What a
 * person needs is the shape of the consequence — how much is arriving, how much
 * is going, and whether any of it lands on top of what is already there.
 *
 * Every number is measured from the operations the reconciler ACTUALLY produces
 * for that mode, never from a second reading of the rules, so a plan cannot
 * describe something other than what will happen.
 */
export interface AdoptionSideOutcome {
  /** Elements this side holds right now. */
  readonly holds: number;
  /** Pages this side holds right now. */
  readonly holdsPages: number;
  /** Elements that will be created here. */
  readonly arriving: number;
  /** Pages that will be created here. */
  readonly arrivingPages: number;
  /**
   * What those pages are called, in the order they arrive.
   *
   * Named rather than counted because this is the one place a name genuinely
   * helps: a page is the container arriving content lands in, there are a few of
   * them rather than hundreds, and `Page 1` arriving into a file that already
   * has a `Page 1` is the thing a person most needs to be told. Nothing is
   * renamed to avoid it — a rename is an edit, it would carry back across the
   * pairing, and it would change the name of a page in somebody's other file.
   */
  readonly arrivingPageNames: readonly string[];
  /** Elements that will be REMOVED from here. Zero in a merge, by construction. */
  readonly removed: number;
  /** Pages that will be REMOVED from here. Zero in a merge, by construction. */
  readonly removedPages: number;
  /**
   * Of the arriving top-level elements, how many land where something this side
   * KEEPS is already drawn.
   *
   * The number that decides whether a merge is comfortable or a mess, and the
   * reason it can be stated honestly is that a merge carries pages too: content
   * arriving from the other file lands on pages created for it, where nothing is
   * already drawn, so this is normally zero. Stating it as a measurement rather
   * than as a promise is what keeps it true if the page rules ever change.
   *
   * Measured between TOP-LEVEL elements only, in page coordinates, on the same
   * page — a child's coordinates are its parent's frame and a child always
   * overlaps its own parent, so counting them would measure the file's own
   * nesting rather than the collision a person would see. Rotation is ignored:
   * this is boxes, not geometry, and it errs toward reporting an overlap.
   */
  readonly overlapping: number;
  /**
   * Arriving top-level elements whose box could not be read, so
   * {@link overlapping} is a floor rather than an exact count.
   *
   * Said rather than folded in either direction. Counting an unmeasurable
   * element as overlapping would invent a collision; counting it as clear would
   * promise one is absent. Neither is known, so it is its own number.
   */
  readonly unmeasured: number;
  /**
   * Elements this side holds that its OWN read could not describe, so they are
   * in NONE of the numbers above — not in {@link holds}, and not in
   * {@link removed}.
   *
   * The number whose absence let a file full of work report itself empty. A
   * `GROUP` has no neutral kind, so figma's read reports it, and everything
   * under it, as dropped rather than as a node — and a real page is mostly
   * groups. Every count derived from the reported nodes therefore agreed that
   * an ordinary figma page held nothing, and a surface said so out loud to a
   * person deciding whether to destroy it.
   *
   * Its own number rather than folded into {@link holds} or {@link removed},
   * following {@link unmeasured} beside it and for the same reason. Folding it
   * into `holds` would claim the pairing can talk about these elements, which
   * is the one thing it cannot do. Folding it into `removed` would need to know
   * which page each one sits on, and a dropped element does not carry one — its
   * reader could not describe it, which is exactly why it is here. What IS
   * known, exactly, is {@link removedPages}: a page going takes everything on
   * it, described or not, which is why the consent gate turns on that rather
   * than on a guess at these.
   */
  readonly unreported: number;
}

/**
 * What one adoption mode would do to BOTH sides.
 *
 * Both, always, because the two are not symmetrical and the asymmetry is the
 * point: a person pressing a button in one tool is deciding what happens in the
 * other one, which they cannot see.
 */
export interface AdoptionPlan {
  readonly mode: SyncAdoption;
  /** What this mode does to the Crystal document. */
  readonly document: AdoptionSideOutcome;
  /** What this mode does to the paired client's file. */
  readonly client: AdoptionSideOutcome;
}
