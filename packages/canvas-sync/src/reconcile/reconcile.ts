/**
 * The reconciler: three states in, two operation lists plus a new baseline out.
 *
 * Pure by construction — no I/O, no host API, no CRDT, no clock of its own. Both
 * sides are symmetric, which is what makes "both sides changed yields exactly one
 * winner" a table test rather than a pair of nearly-identical code paths.
 *
 * A state is a whole FILE: every page, and every node on every page. Pages are
 * reconciled first and by exactly the same rules as nodes — what exists, what it
 * is called, where it sits — because a page here is carried content and not a
 * setting the pairing was configured with. Everything a page cannot do is then a
 * cut the nodes on it inherit, named, in the one list every other cut is in.
 *
 * Five questions are answered here, in this order, and nothing else is:
 *
 * 0. **Which pages there are.** A page one side has and the other does not is a
 *    page to create or a page to delete, decided by the baseline exactly as a
 *    node's existence is. A page that cannot be made on the other side is cut and
 *    named, and every element on it is cut and named with it — see
 *    {@link ReconcileInput.unavailablePages}.
 * 1. **What can cross at all.** The capability boundary — derived from the
 *    capability registry — is asked about every node's kind. A refused node is
 *    cut and named, together with its children, and never appears in an
 *    operation. There is no list of exceptions here to drift from the registry.
 *    A node a side's own READ refused arrives through the same door
 *    ({@link ReconcileInput.unreadable}) and is cut the same way, so "cannot be
 *    represented" and "could not be read" produce the same visible outcome: an
 *    element named with a reason, never a silent difference. The same section
 *    answers the one disagreement the three below cannot: two sides holding one
 *    node as two different KINDS.
 * 2. **What exists.** A node one side has and the other does not is either a
 *    creation to carry or a deletion to carry, decided by whether the two sides
 *    ever agreed it existed.
 * 3. **What it looks like.** Every carried property is compared through the
 *    per-type tolerance table, and a difference is resolved per property, so two
 *    people editing two properties of one node both keep their edit.
 * 4. **Where it sits.** A node's parent and its rank among its carried siblings
 *    are one placement, resolved as one.
 */

import { pickProperties, sameValue, type SyncProperty, type SyncPropertyBag, type SyncToleranceOverrides } from '../properties';
import { describeVerdict, type SyncCapabilityBoundary } from '../capability';
import {
  authoritativeSide,
  SYNC_PAGE_KIND,
  type SyncAdoption,
  type SyncBaseline,
  type SyncFileState,
  type SyncNodeState,
  type SyncOperation,
  type SyncPageOperation,
  type SyncPageState,
  type SyncRejection,
} from './state';

export interface ReconcileInput {
  readonly baseline: SyncBaseline;
  /** The paired client's whole file, in sync-key space. */
  readonly client: SyncFileState;
  /** Crystal's own file, in the same sync-key space. */
  readonly document: SyncFileState;
  /** What the capability registry says can cross between these two hosts. */
  readonly boundary: SyncCapabilityBoundary;
  /**
   * Set ONLY on a pairing's first pass. Says how the two files meet — rebuilt
   * from one side, or merged with neither authoritative — so that they meet by a
   * decision rather than by a guess. See {@link SyncAdoption}.
   *
   * Absent behaves exactly as `'merge'`, and that is not a coincidence to be
   * tidied away: every pass after the first has no authoritative side either, so
   * "merge" is the name of the state ordinary reconciliation is permanently in.
   * It is what makes the promise that a merged pairing needs no special case
   * afterwards a structural fact rather than a claim.
   */
  readonly adopt?: SyncAdoption;
  /**
   * Nodes a side's OWN read could not carry, already named in sync-key space.
   *
   * The one input here that is not a state and not a registry answer. A node
   * whose kind maps but whose fill has no neutral shape cannot be reported as a
   * node at all — reporting it stripped would say "this has no fill", which is
   * false — so it arrives here instead, with the reason its reader gave.
   *
   * It is fed through the SAME cut machinery as a registry refusal, which is the
   * whole point: the node never enters an operation, its subtree is cut behind
   * it, and it comes back in {@link ReconcileResult.rejected} with the element
   * and the reason. Without this door the node would simply be missing from one
   * side's page, and section 2 below would read that as a deletion and remove
   * the other side's copy — destroying content because a gradient could not be
   * read.
   */
  readonly unreadable?: readonly SyncRejection[];
  /**
   * Pages a side could not MAKE, named in sync-key space with its own words.
   *
   * The page count is not symmetric: Figma's Starter plan caps a file in a team
   * project at three pages, Drafts are unlimited, and Crystal has no cap at all.
   * The registry cannot express that — it is a fact about one file's plan, not
   * about a host — so it is only knowable by having tried, and it arrives here
   * afterwards the same way a read's own refusal does.
   *
   * Dropping that page's content is the accepted answer, and this is what makes
   * the drop a CUT instead of a silence: the page is named, everything on it is
   * named, and the reason travels with them. Each entry's `nodeKey` is the PAGE's
   * sync key and its `kind` is {@link SYNC_PAGE_KIND} — one rejection shape, so a
   * designer asking what did not cross has one list to read.
   */
  readonly unavailablePages?: readonly SyncRejection[];
  /**
   * Widen one property TYPE's tolerance. There is deliberately no single number
   * here: what counts as the same reading is a fact about the unit, so a caller
   * that needs looser pixels says so without also loosening a name.
   */
  readonly tolerances?: SyncToleranceOverrides;
}

export interface ReconcileResult {
  /** Apply these to the Crystal document. */
  readonly document: readonly SyncOperation[];
  /** Send these to the client. */
  readonly client: readonly SyncOperation[];
  /**
   * Page changes for the Crystal document, in application order.
   *
   * Creates first and deletes last; a page's rename and its move sit together
   * in between, because they are decided together and neither depends on the
   * other's order. Applied in THREE phases with the node operations in the
   * middle — see `splitPageOperations` in `./state`, which is the one place that
   * rule is written down.
   */
  readonly documentPages: readonly SyncPageOperation[];
  /** The same, for the client. */
  readonly clientPages: readonly SyncPageOperation[];
  /** What both sides now agree on — hand this back on the next pass. */
  readonly baseline: SyncBaseline;
  /** Pages and nodes deliberately not carried, each with the reason. */
  readonly rejected: readonly SyncRejection[];
}

/** A node's placement: which page, which parent, and where among the CARRIED siblings. */
interface Placement {
  /** The page the node sits on — the grouping key for a node with no parent. */
  readonly pageKey: string;
  readonly parentKey: string | null;
  readonly rank: number;
}

/**
 * Which set of siblings a node is ranked within.
 *
 * A node with no parent is a direct child of its PAGE, and a pairing binds two
 * files — so grouping every parentless node together, as a one-page pairing
 * could, would rank the top level of every page as though it were one page's.
 * The two key spaces do not collide: the session mints page keys and node keys
 * from one counter, so no page key is ever also a node key.
 */
const siblingsOf = (node: { readonly parentKey: string | null; readonly pageKey: string }): string =>
  node.parentKey ?? node.pageKey;

function byKey(nodes: readonly SyncNodeState[]): ReadonlyMap<string, SyncNodeState> {
  return new Map(nodes.map((node) => [node.nodeKey, node]));
}

function nameOf(node: SyncNodeState | undefined): string {
  const name = node?.properties.name;
  return typeof name === 'string' ? name : '';
}

/**
 * Rank every node among the siblings that will survive this pass.
 *
 * Restricting to surviving keys is what stops a delete or a create from being
 * answered with a reorder of everything after it: a node only one side has is
 * absent from BOTH rank tables, so the ranks either side computes still line up.
 */
function placements(
  nodes: readonly SyncNodeState[],
  surviving: ReadonlySet<string>,
): ReadonlyMap<string, Placement> {
  const kept = nodes.filter((node) => surviving.has(node.nodeKey));
  const byParent = new Map<string, SyncNodeState[]>();
  for (const node of kept) {
    const parent = siblingsOf(node);
    const siblings = byParent.get(parent);
    if (siblings === undefined) byParent.set(parent, [node]);
    else siblings.push(node);
  }

  const result = new Map<string, Placement>();
  for (const siblings of byParent.values()) {
    const ordered = [...siblings].sort((left, right) => left.index - right.index);
    ordered.forEach((node, rank) =>
      result.set(node.nodeKey, { pageKey: node.pageKey, parentKey: node.parentKey, rank }),
    );
  }
  return result;
}

/** Each parent's carried children, in order — what a neighbour is named from. */
function siblingOrder(placements_: ReadonlyMap<string, Placement>): ReadonlyMap<string, readonly string[]> {
  const byParent = new Map<string, { key: string; rank: number }[]>();
  for (const [key, placement] of placements_) {
    const parent = siblingsOf(placement);
    const siblings = byParent.get(parent);
    if (siblings === undefined) byParent.set(parent, [{ key, rank: placement.rank }]);
    else siblings.push({ key, rank: placement.rank });
  }
  return new Map(
    [...byParent].map(([parent, siblings]) => [
      parent,
      [...siblings].sort((left, right) => left.rank - right.rank).map((entry) => entry.key),
    ]),
  );
}

/** The carried sibling this one should sit immediately after, or `null` for first. */
function neighbourBefore(
  order: ReadonlyMap<string, readonly string[]>,
  placement: Placement,
  key: string,
): string | null {
  const siblings = order.get(siblingsOf(placement)) ?? [];
  const at = siblings.indexOf(key);
  return at <= 0 ? null : (siblings[at - 1] ?? null);
}

function samePlacement(left: Placement | undefined, right: Placement | undefined): boolean {
  if (left === undefined || right === undefined) return left === right;
  // The PAGE is part of a placement now: a node moved to another page has the
  // same parent (none) and can have the same rank, and only its page has moved.
  return left.pageKey === right.pageKey && left.parentKey === right.parentKey && left.rank === right.rank;
}

/** Rank every page among the pages that will survive this pass. */
function pagePlacements(
  pages: readonly SyncPageState[],
  surviving: ReadonlySet<string>,
): ReadonlyMap<string, number> {
  const kept = [...pages].filter((page) => surviving.has(page.pageKey)).sort((left, right) => left.index - right.index);
  return new Map(kept.map((page, rank) => [page.pageKey, rank]));
}

/** The carried page a page should sit immediately after, or `null` for first. */
function pageBefore(ranks: ReadonlyMap<string, number>, pageKey: string): string | null {
  const ordered = [...ranks].sort((left, right) => left[1] - right[1]).map(([key]) => key);
  const at = ordered.indexOf(pageKey);
  return at <= 0 ? null : (ordered[at - 1] ?? null);
}

/**
 * Which side's value stands.
 *
 * A tie goes to the document, so the outcome of two indistinguishable clocks is
 * still deterministic. A side that did not move cannot win, which is what makes
 * one side's edit survive the other side merely reporting where it already was.
 */
function clientWins(clientMoved: boolean, documentMoved: boolean, clientAt: number, documentAt: number): boolean {
  return clientMoved && (!documentMoved || clientAt > documentAt);
}

/** Every ancestor of `key`, nearest first, guarded against a malformed cycle. */
function ancestorsOf(key: string, parentOf: ReadonlyMap<string, string | null>): readonly string[] {
  const chain: string[] = [];
  const seen = new Set<string>([key]);
  let current = parentOf.get(key) ?? null;
  while (current !== null && !seen.has(current)) {
    chain.push(current);
    seen.add(current);
    current = parentOf.get(current) ?? null;
  }
  return chain;
}

export function reconcile(input: ReconcileInput): ReconcileResult {
  const { boundary, tolerances } = input;
  /**
   * Which side, if either, this pass rebuilds the other from.
   *
   * Read ONCE, through the table in `./state`, rather than compared against a
   * literal at each of the four places that ask. Two of those places decide
   * whether content is DELETED, so a mode that fell through them by not matching
   * any literal would delete nothing on one and everything on another.
   */
  const authority = authoritativeSide(input.adopt);
  const baseline = byKey(input.baseline.nodes);
  const clientNodes = byKey(input.client.nodes);
  const documentNodes = byKey(input.document.nodes);

  // ---- 0. Which pages there are -------------------------------------------
  //
  // First, because every later section depends on it: a node on a page that
  // cannot exist over there is cut, and a node on a page that is going is
  // removed by the page rather than by an operation of its own.
  //
  // Nothing here matches a page by NAME. A page's identity is the sync key the
  // pairing minted for it — at adoption, as it built the page — so two files
  // that both hold a `Page 1` are two pages, and reconciling them is deciding
  // which of the two exists on which side, never which is "really" the other.

  const pageRejections = input.unavailablePages ?? [];
  const clientPagesByKey = new Map(input.client.pages.map((page) => [page.pageKey, page]));
  const documentPagesByKey = new Map(input.document.pages.map((page) => [page.pageKey, page]));
  const baselinePagesByKey = new Map(input.baseline.pages.map((page) => [page.pageKey, page]));

  const pageKeys = [
    ...new Set([
      ...clientPagesByKey.keys(),
      ...documentPagesByKey.keys(),
      ...baselinePagesByKey.keys(),
      ...pageRejections.map((refusal) => refusal.nodeKey),
    ]),
  ];

  const carriesPageCreate = boundary.pages('create');
  const carriesPageDelete = boundary.pages('delete').carried;
  const carriesPageRename = boundary.pages('rename').carried;
  const carriesPageMove = boundary.pages('move').carried;

  /** Pages that will not cross, each with the reason a designer reads. */
  const cutPages = new Map<string, SyncRejection>();
  for (const refusal of pageRejections) cutPages.set(refusal.nodeKey, refusal);

  const createPageOnDocument: string[] = [];
  const createPageOnClient: string[] = [];
  const deletePageOnDocument: string[] = [];
  const deletePageOnClient: string[] = [];
  const commonPages: string[] = [];

  for (const key of pageKeys) {
    if (cutPages.has(key)) continue;
    const onClient = clientPagesByKey.get(key);
    const onDocument = documentPagesByKey.get(key);
    const previously = baselinePagesByKey.get(key);

    if (onClient !== undefined && onDocument !== undefined) {
      commonPages.push(key);
      continue;
    }
    // Only one side has it: the baseline is what tells a page somebody MADE
    // from a page somebody DELETED, exactly as it does for a node. A first pass
    // has no baseline, so adoption decides instead.
    // Gone from both sides. Nothing to do but forget it, exactly as a node in
    // the same position is forgotten.
    const wanted = onClient ?? onDocument;
    if (wanted === undefined) continue;
    const removing =
      previously !== undefined ||
      (authority === 'document' && onClient !== undefined) ||
      (authority === 'client' && onDocument !== undefined);

    if (removing) {
      if (onClient !== undefined) deletePageOnClient.push(key);
      else deletePageOnDocument.push(key);
      continue;
    }
    // A page to MAKE on the other side. A pairing that cannot make one cuts it
    // here and now, at the moment it would have been asked for, rather than
    // asking every pass for as long as the page is in the file.
    //
    // This is the only one of the five page changes named PER PAGE, and the
    // asymmetry is the consequence talking. A refused rename or reorder loses
    // one fact about a page that is otherwise carried whole; a refused deletion
    // leaves a page standing. Each is a boundary-level refusal, said once for
    // the pairing in `cutProperties`, exactly as a node's `place` and `delete`
    // are. A page that cannot be MADE loses everything on it, so it is named
    // again, here, against the page it happened to.
    if (!carriesPageCreate.carried) {
      cutPages.set(key, {
        nodeKey: key,
        name: wanted.name,
        kind: SYNC_PAGE_KIND,
        reason: 'UnavailablePage',
        detail: describeVerdict(carriesPageCreate),
      });
      continue;
    }
    if (onClient !== undefined) createPageOnDocument.push(key);
    else createPageOnClient.push(key);
  }

  const unreadable = input.unreadable ?? [];
  // An unreadable node is in no side's page state — that is what unreadable
  // means — so its key has to be named here or the cut below would have nothing
  // to hang on and its children nothing to be orphaned by.
  const keys = [
    ...new Set([
      ...clientNodes.keys(),
      ...documentNodes.keys(),
      ...baseline.keys(),
      ...unreadable.map((refusal) => refusal.nodeKey),
    ]),
  ];
  const stateOf = (key: string): SyncNodeState | undefined =>
    clientNodes.get(key) ?? documentNodes.get(key) ?? baseline.get(key);

  // ---- 1. What can cross at all -------------------------------------------
  //
  // The fidelity rule: what we cannot represent is cut and NAMED, never
  // approximated, and never quietly present in the operations. Every answer here
  // comes from the capability registry.

  const parentOf = new Map<string, string | null>(keys.map((key) => [key, stateOf(key)?.parentKey ?? null]));
  const rejected: SyncRejection[] = [];
  const cutReason = new Map<string, SyncRejection>();

  // Seeded FIRST, so the ancestor sweep below carries the refusal down to the
  // subtree exactly as it does for a registry cut. The reader's own words are
  // kept verbatim — re-deriving a reason here would put "this kind cannot be
  // created" on a rectangle whose gradient simply had no neutral reading.
  for (const refusal of unreadable) cutReason.set(refusal.nodeKey, refusal);

  // Everything on a page that does not cross — the "dropping that page's content
  // is acceptable" case, which is acceptable only because it is said out loud.
  // Applied to EVERY node on it and not only to its roots, because the page is
  // the reason for all of them and "its container does not cross" would send a
  // designer looking at a frame.
  for (const key of keys) {
    if (cutReason.has(key)) continue;
    const node = stateOf(key);
    if (node === undefined) continue;
    const pageCut = cutPages.get(node.pageKey);
    if (pageCut === undefined) continue;
    cutReason.set(key, {
      nodeKey: key,
      name: nameOf(node),
      kind: node.kind,
      reason: 'UnavailablePage',
      detail: `the page "${pageCut.name}" does not cross: ${pageCut.detail}`,
    });
  }

  for (const key of keys) {
    if (cutReason.has(key)) continue;
    const node = stateOf(key);
    if (node === undefined) continue;
    const verdict = boundary.kind(node.kind);
    if (!verdict.carried) {
      cutReason.set(key, {
        nodeKey: key,
        name: nameOf(node),
        kind: node.kind,
        reason: 'UnsupportedNodeKind',
        detail: describeVerdict(verdict),
      });
      continue;
    }

    // A KNOWN kind can still be uncarriable. A mask is a rectangle whose whole
    // purpose is the flag, so carrying the rectangle without it would put a
    // plain shape on the other canvas and say nothing — the document would look
    // right and be wrong. Which properties are like that, and which capability
    // each needs, are both stated in `../capability`; the registry decides.
    //
    // Either side reporting it is enough: the node is the same node, and it is
    // no more carriable in one direction than the other.
    const constitutive = boundary.constitutiveRefusals.find(
      (property) =>
        clientNodes.get(key)?.properties[property] === true || documentNodes.get(key)?.properties[property] === true,
    );
    if (constitutive === undefined) continue;
    const refusal = boundary.property(constitutive);
    cutReason.set(key, {
      nodeKey: key,
      name: nameOf(node),
      kind: node.kind,
      reason: 'UnsupportedProperty',
      detail: refusal.carried ? constitutive : `${constitutive}: ${describeVerdict(refusal)}`,
    });
  }

  // A component that is not inside a component SET has nowhere to exist.
  //
  // This is a structural fact about the model, not a preference: crystal has no
  // component outside a set — `node.create.component`'s own registry note says
  // so — so a lone one has no faithful target there. Cutting it here is what
  // stops the far side being asked to build something it would have to refuse,
  // which would take the whole page write down with it. Its instances follow by
  // the ordinary rule below: the component they are of does not cross.
  for (const key of keys) {
    if (cutReason.has(key)) continue;
    const node = stateOf(key);
    if (node?.kind !== 'component') continue;
    const parent = node.parentKey === null ? undefined : stateOf(node.parentKey);
    if (parent?.kind === 'componentSet') continue;
    cutReason.set(key, {
      nodeKey: key,
      name: nameOf(node),
      kind: node.kind,
      reason: 'UnsupportedNodeKind',
      detail: 'a component exists only inside a component set, and this one is not in one',
    });
  }

  /**
   * Carry every cut down to the subtree beneath it.
   *
   * A function rather than a loop because it is run TWICE: once here, so the
   * instance pass below sees an instance whose component sits inside a cut
   * container, and once at the end, so a cut the later passes make takes its
   * own subtree with it. It is idempotent — a node already cut is skipped — so
   * the second run costs a walk and decides nothing new about anything the
   * first one settled.
   */
  const sweepCutAncestors = (): void => {
    for (const key of keys) {
      if (cutReason.has(key)) continue;
      // A node whose container cannot cross cannot cross either — there would be
      // nothing on the other side to put it in.
      const cutAncestor = ancestorsOf(key, parentOf).find((ancestor) => cutReason.has(ancestor));
      if (cutAncestor === undefined) continue;
      const node = stateOf(key);
      cutReason.set(key, {
        nodeKey: key,
        name: nameOf(node),
        kind: node?.kind ?? '',
        reason: 'UnsupportedAncestor',
        detail: `its container ${cutReason.get(cutAncestor)?.kind ?? ''} does not cross`,
      });
    }
  };
  sweepCutAncestors();

  // An instance is an instance OF something. If that something does not cross —
  // it was cut, or it is gone, or the two sides no longer name the same one —
  // then what would arrive on the far side is a container with the right box and
  // none of the meaning. That is the fidelity rule's exact case: cut it, and say
  // which of the three it was, because a designer acts differently on each.
  //
  // Run AFTER the ancestor pass, so a cut component takes its instances with it
  // in the same sweep it takes its children.
  const componentKeyOf = (key: string, side: ReadonlyMap<string, SyncNodeState>): string | null | undefined =>
    side.get(key)?.componentKey;

  // Stated once. A pairing whose hosts could both rebind would carry the change
  // instead of cutting the node, and this sentence would never be reached.
  const rebind = boundary.structure('bind');
  const rebindDetail = rebind.carried
    ? 'this pairing carries a rebinding'
    : describeVerdict(rebind);

  /**
   * Is this node about to be removed by this very pass?
   *
   * The same question section 2 answers about existence, asked one step early —
   * because an instance whose component is being deleted has nothing to be an
   * instance of the moment the pass lands, and waiting for the next report would
   * mean carrying it once more into a document that cannot hold it.
   */
  const goingAway = (key: string): boolean => {
    const onClient = clientNodes.has(key);
    const onDocument = documentNodes.has(key);
    if (onClient && onDocument) return false;
    // Only one side has it. The baseline is what tells a creation from a
    // deletion; without one, an adoption pass removes it from the losing side.
    if (baseline.has(key)) return true;
    return (authority === 'document' && onClient) || (authority === 'client' && onDocument);
  };

  for (const key of keys) {
    if (cutReason.has(key)) continue;
    const node = stateOf(key);
    if (node?.kind !== 'instance') continue;

    const client = componentKeyOf(key, clientNodes);
    const document = componentKeyOf(key, documentNodes);
    // A side that does not hold the node at all has no opinion; only two sides
    // that BOTH hold it and name different components have disagreed.
    const disagree = client !== undefined && document !== undefined && (client ?? null) !== (document ?? null);
    const componentKey = node.componentKey ?? null;

    const detail = disagree
      ? `the two sides disagree about which component this is an instance of, and ${rebindDetail}`
      : componentKey === null
        ? 'it is an instance of no component'
        : cutReason.has(componentKey)
          ? `the component it is of does not cross: ${cutReason.get(componentKey)?.detail ?? ''}`
          : stateOf(componentKey) === undefined
            ? 'the component it is of is not on this page'
            : goingAway(componentKey)
              ? 'the component it is of is being removed'
              : null;
    if (detail === null) continue;

    cutReason.set(key, {
      nodeKey: key,
      name: nameOf(node),
      kind: node.kind,
      reason: 'UnboundInstance',
      detail,
    });
  }

  // The two sides holding one node as two different kinds.
  //
  // LAST of the cut passes, deliberately. Every reason above says something more
  // specific about the same node — an instance whose component was removed
  // becomes a plain frame on the side that removed it, and "the component it is
  // of is being removed" is the CAUSE where a kind disagreement is only the
  // symptom. So this answers the disagreements nothing else explains.
  //
  // Nothing noticed this before: sections 3 and 4 compare properties and
  // placement, and a node's KIND was simply read off whichever side answered
  // first. So a node that became a frame here and stayed a rectangle there
  // diverged quietly, and went on diverging — every later pass compared the same
  // properties on two nodes that were no longer the same kind of thing.
  //
  // It is cut rather than resolved, and that is deliberate. Last-write-wins on a
  // kind means deleting the node on one side and building a different one in its
  // place, which loses whatever it contains — on a guess between two clocks. The
  // fidelity rule's answer to "we cannot carry this faithfully" is to cut it and
  // say so, and this is that case exactly.
  for (const key of keys) {
    if (cutReason.has(key)) continue;
    const client = clientNodes.get(key);
    const document = documentNodes.get(key);
    // Only two sides that BOTH hold it can disagree. One side alone is a
    // creation or a deletion, which section 2 answers.
    if (client === undefined || document === undefined || client.kind === document.kind) continue;
    cutReason.set(key, {
      nodeKey: key,
      name: nameOf(document),
      kind: document.kind,
      reason: 'KindDisagreement',
      detail: `the paired file holds this as a ${client.kind} and this document holds it as a ${document.kind}; changing a node's kind does not cross, so the two are left as they are`,
    });
  }

  // The two sides holding one element on two different PAGES.
  //
  // Only asked when the pairing cannot carry a relocation, which today is every
  // pairing: Crystal's scene graphs are per page and nothing can move a node
  // between them, so there is no operation to send. What there IS, without this
  // pass, is a silent difference — the element sits on one page here and another
  // there, every comparison below goes on comparing it, and nobody is told.
  //
  // Cut rather than resolved, for the reason a kind disagreement is: resolving
  // it would mean deleting the element on one side and rebuilding it on the
  // other, losing whatever the rebuild cannot carry, on a guess between two
  // clocks.
  const relocate = boundary.pages('relocate');
  if (!relocate.carried) {
    for (const key of keys) {
      if (cutReason.has(key)) continue;
      const client = clientNodes.get(key);
      const document = documentNodes.get(key);
      if (client === undefined || document === undefined || client.pageKey === document.pageKey) continue;
      cutReason.set(key, {
        nodeKey: key,
        name: nameOf(document),
        kind: document.kind,
        reason: 'PageDisagreement',
        detail: `the two sides hold this element on different pages, and ${describeVerdict(relocate)}`,
      });
    }
  }

  // A cut this pass made takes its subtree with it, like every other.
  sweepCutAncestors();

  // Pages first in the list, then elements. A designer reading "these four
  // things did not cross" is best served by learning that a whole page is one
  // of them before reading the elements that were on it.
  for (const key of pageKeys) {
    const rejection = cutPages.get(key);
    if (rejection !== undefined) rejected.push(rejection);
  }
  for (const key of keys) {
    const rejection = cutReason.get(key);
    if (rejection !== undefined) rejected.push(rejection);
  }

  const carried = keys.filter((key) => !cutReason.has(key));

  // ---- 2. What exists ------------------------------------------------------

  const documentOperations: SyncOperation[] = [];
  const clientOperations: SyncOperation[] = [];
  const createOnDocument: string[] = [];
  const createOnClient: string[] = [];
  const deleteOnDocument: string[] = [];
  const deleteOnClient: string[] = [];
  const common: string[] = [];

  for (const key of carried) {
    const client = clientNodes.get(key);
    const document = documentNodes.get(key);
    const previous = baseline.get(key);

    if (client !== undefined && document !== undefined) {
      common.push(key);
      continue;
    }
    if (client !== undefined) {
      // Only the client has it. Either it is new there, or the document removed
      // it — the baseline is what tells the two apart.
      if (previous !== undefined) deleteOnClient.push(key);
      else if (authority === 'document') deleteOnClient.push(key);
      else createOnDocument.push(key);
      continue;
    }
    if (document !== undefined) {
      if (previous !== undefined) deleteOnDocument.push(key);
      else if (authority === 'client') deleteOnDocument.push(key);
      else createOnClient.push(key);
      continue;
    }
    // Gone from both sides. Nothing to do but forget it.
  }

  // Two rankings, for two different questions.
  //
  // A CREATE is ranked among everything that will exist after this pass, because
  // that is where the new node actually goes. A PLACEMENT DECISION is ranked
  // among the nodes both sides already have, because a node only one side holds
  // shifts every rank behind it on that side alone — and answering that with a
  // reorder of the whole page is exactly the storm this split avoids.
  const surviving = new Set([...common, ...createOnDocument, ...createOnClient]);
  const commonSet = new Set(common);
  const clientArrivals = placements(input.client.nodes, surviving);
  const documentArrivals = placements(input.document.nodes, surviving);
  const clientPlacements = placements(input.client.nodes, commonSet);
  const documentPlacements = placements(input.document.nodes, commonSet);
  const baselinePlacements = placements(input.baseline.nodes, commonSet);

  /** Only what BOTH the boundary carries and this side actually reported. */
  const carriedProperties = new Set<SyncProperty>(boundary.properties);
  const carriedBag = (bag: SyncPropertyBag): SyncPropertyBag =>
    pickProperties(bag, (property) => carriedProperties.has(property));

  const clientArrivalOrder = siblingOrder(clientArrivals);
  const documentArrivalOrder = siblingOrder(documentArrivals);

  const createOperation = (
    key: string,
    node: SyncNodeState,
    placement: Placement | undefined,
    order: ReadonlyMap<string, readonly string[]>,
  ): SyncOperation => ({
    kind: 'create',
    nodeKey: key,
    nodeKind: node.kind,
    // The page in the pairing's OWN key space, which may be a page this same
    // frame is about to create — the applier resolves it against what the page
    // phase built, exactly as it resolves a parent created in the same batch.
    pageKey: placement?.pageKey ?? node.pageKey,
    parentKey: placement?.parentKey ?? node.parentKey,
    after: placement === undefined ? null : neighbourBefore(order, placement, key),
    componentKey: node.componentKey ?? null,
    properties: carriedBag(node.properties),
  });

  /**
   * Parents before children — and a component before anything that is an
   * instance of it.
   *
   * Depth alone is not enough: an instance may sit at the top of the page while
   * the component it is of lives three frames deep, and a side asked to make the
   * instance first has nothing to make it FROM. Counting the component as one
   * more step of depth puts them in the only order that can be applied.
   */
  const depthOf = (key: string, seen: ReadonlySet<string> = new Set()): number => {
    if (seen.has(key)) return 0;
    const node = stateOf(key);
    const componentKey = node?.componentKey ?? null;
    const own = ancestorsOf(key, parentOf).length;
    if (componentKey === null) return own;
    return Math.max(own, depthOf(componentKey, new Set([...seen, key])) + 1);
  };

  const creationOrder = (keys_: readonly string[]): readonly string[] =>
    [...keys_].sort((left, right) => depthOf(left) - depthOf(right));

  for (const key of creationOrder(createOnDocument)) {
    const node = clientNodes.get(key);
    if (node !== undefined) documentOperations.push(createOperation(key, node, clientArrivals.get(key), clientArrivalOrder));
  }
  for (const key of creationOrder(createOnClient)) {
    const node = documentNodes.get(key);
    if (node !== undefined) clientOperations.push(createOperation(key, node, documentArrivals.get(key), documentArrivalOrder));
  }

  // ---- 3. What it looks like ----------------------------------------------

  const agreedProperties = new Map<string, SyncPropertyBag>();

  for (const key of common) {
    const client = clientNodes.get(key)!;
    const document = documentNodes.get(key)!;
    const previous = baseline.get(key);

    const toDocument: { [K in SyncProperty]?: SyncPropertyBag[K] } = {};
    const toClient: { [K in SyncProperty]?: SyncPropertyBag[K] } = {};
    const agreed: { [K in SyncProperty]?: SyncPropertyBag[K] } = {};

    for (const property of boundary.properties) {
      const clientValue = client.properties[property];
      const documentValue = document.properties[property];
      // A property only ONE side reports is not a boundary the registry drew —
      // it is a node that does not have it (a rectangle has no characters).
      // Carrying it would be inventing content on the side that cannot hold it.
      if (clientValue === undefined || documentValue === undefined) continue;

      if (sameValue(property, clientValue, documentValue, tolerances)) {
        agreed[property] = documentValue;
        continue;
      }

      const previousValue = previous?.properties[property];
      const clientMoved = previous === undefined || !sameValue(property, clientValue, previousValue, tolerances);
      const documentMoved = previous === undefined || !sameValue(property, documentValue, previousValue, tolerances);

      if (clientWins(clientMoved, documentMoved, input.client.observedAt, input.document.observedAt)) {
        toDocument[property] = clientValue;
        agreed[property] = clientValue;
      } else {
        toClient[property] = documentValue;
        agreed[property] = documentValue;
      }
    }

    if (Object.keys(toDocument).length > 0) {
      documentOperations.push({ kind: 'update', nodeKey: key, properties: toDocument });
    }
    if (Object.keys(toClient).length > 0) {
      clientOperations.push({ kind: 'update', nodeKey: key, properties: toClient });
    }
    agreedProperties.set(key, agreed);
  }

  // ---- 4. Where it sits ----------------------------------------------------
  //
  // Placement rides on the registry too. A pairing whose hosts cannot both
  // reparent does not get to move nodes around: the placement is simply not
  // carried, exactly as an unavailable property is not carried, rather than
  // attempted and half-applied.

  const agreedPlacement = new Map<string, Placement>();
  const carriesPlacement = boundary.structure('place').carried;
  const clientOrder = siblingOrder(clientPlacements);
  const documentOrder = siblingOrder(documentPlacements);
  const placements_: {
    key: string;
    rank: number;
    operation: SyncOperation;
    into: SyncOperation[];
  }[] = [];

  for (const key of carriesPlacement ? common : []) {
    const client = clientPlacements.get(key);
    const document = documentPlacements.get(key);
    if (client === undefined || document === undefined) continue;

    if (samePlacement(client, document)) {
      agreedPlacement.set(key, document);
      continue;
    }

    const previous = baselinePlacements.get(key);
    const clientMoved = previous === undefined || !samePlacement(client, previous);
    const documentMoved = previous === undefined || !samePlacement(document, previous);

    const clientDecides = clientWins(clientMoved, documentMoved, input.client.observedAt, input.document.observedAt);
    const winner = clientDecides ? client : document;
    // Front to back, each node anchored to the neighbour already put right, so
    // a batch of moves applies in one pass without any of them fighting.
    placements_.push({
      key,
      rank: winner.rank,
      operation: {
        kind: 'place',
        nodeKey: key,
        // A node moved to another PAGE is an ordinary placement. Without the
        // page on the operation it would read as "same parent, same rank" and
        // never cross — a designer dragging a frame from one page to another
        // would watch it stay where it was on the other side.
        pageKey: winner.pageKey,
        parentKey: winner.parentKey,
        after: neighbourBefore(clientDecides ? clientOrder : documentOrder, winner, key),
      },
      into: clientDecides ? documentOperations : clientOperations,
    });
    agreedPlacement.set(key, winner);
  }

  for (const entry of [...placements_].sort((left, right) => left.rank - right.rank)) {
    entry.into.push(entry.operation);
  }

  // ---- Deletions, children before parents ---------------------------------
  //
  // A node whose container is going too does not need its own operation: every
  // host removes a subtree with its root. Sending both would ask a side to
  // delete something that no longer exists.

  const carriesDeletion = boundary.structure('delete').carried;
  const deleteOperations = (
    keys_: readonly string[],
    into: SyncOperation[],
    side: ReadonlyMap<string, SyncNodeState>,
    goingPages: ReadonlySet<string>,
  ): void => {
    if (!carriesDeletion) return;
    const going = new Set(keys_);
    for (const key of keys_) {
      if (ancestorsOf(key, parentOf).some((ancestor) => going.has(ancestor))) continue;
      // A node whose PAGE is going does not need its own operation either, for
      // the same reason a node inside a going subtree does not: every host
      // removes a page's content with the page, and asking for both would ask a
      // side to delete something that no longer exists.
      const pageKey = side.get(key)?.pageKey;
      if (pageKey !== undefined && goingPages.has(pageKey)) continue;
      into.push({ kind: 'delete', nodeKey: key });
    }
  };
  const goingPagesOnDocument = new Set(carriesPageDelete ? deletePageOnDocument : []);
  const goingPagesOnClient = new Set(carriesPageDelete ? deletePageOnClient : []);
  deleteOperations(deleteOnDocument, documentOperations, documentNodes, goingPagesOnDocument);
  deleteOperations(deleteOnClient, clientOperations, clientNodes, goingPagesOnClient);

  // ---- The new baseline ----------------------------------------------------
  //
  // What the two sides now agree on. A node that is only about to be created
  // does NOT appear: the sides have not agreed it exists until the side that has
  // to build it says it did.

  const nextBaseline: SyncNodeState[] = [];
  for (const key of common) {
    const node = documentNodes.get(key)!;
    const placement = agreedPlacement.get(key) ?? documentPlacements.get(key);
    nextBaseline.push({
      nodeKey: key,
      pageKey: placement?.pageKey ?? node.pageKey,
      kind: node.kind,
      parentKey: placement?.parentKey ?? node.parentKey,
      index: placement?.rank ?? node.index,
      componentKey: node.componentKey ?? null,
      properties: agreedProperties.get(key) ?? {},
    });
  }

  // ---- The pages, decided the same way and emitted in application order ----
  //
  // Deliberately AFTER the node sections, though it is section 0 in intent: the
  // decisions above are what say which pages survive, and a page's rank is
  // taken among the survivors for the same reason a node's is — a page only one
  // side has shifts every rank behind it on that side alone.

  const documentPages: SyncPageOperation[] = [];
  const clientPages: SyncPageOperation[] = [];

  const survivingPages = new Set([...commonPages, ...createPageOnDocument, ...createPageOnClient]);
  const clientPageRanks = pagePlacements(input.client.pages, survivingPages);
  const documentPageRanks = pagePlacements(input.document.pages, survivingPages);
  const baselinePageRanks = pagePlacements(input.baseline.pages, new Set(commonPages));

  const createdPage = (
    page: SyncPageState,
    ranks: ReadonlyMap<string, number>,
  ): SyncPageOperation => ({
    kind: 'create-page',
    pageKey: page.pageKey,
    name: page.name,
    after: pageBefore(ranks, page.pageKey),
  });

  for (const key of createPageOnDocument) {
    const page = clientPagesByKey.get(key);
    if (page !== undefined) documentPages.push(createdPage(page, clientPageRanks));
  }
  for (const key of createPageOnClient) {
    const page = documentPagesByKey.get(key);
    if (page !== undefined) clientPages.push(createdPage(page, documentPageRanks));
  }

  // A page's NAME, resolved exactly like a carried property: the side that
  // changed it wins, a tie goes to the document, and a side that did not move
  // cannot win. There is no tolerance — a name is not measured.
  const agreedPageName = new Map<string, string>();
  const agreedPageRank = new Map<string, number>();
  for (const key of commonPages) {
    const client = clientPagesByKey.get(key)!;
    const document = documentPagesByKey.get(key)!;
    const previous = baselinePagesByKey.get(key);

    if (client.name === document.name || !carriesPageRename) {
      agreedPageName.set(key, document.name);
    } else {
      const clientMoved = previous === undefined || client.name !== previous.name;
      const documentMoved = previous === undefined || document.name !== previous.name;
      if (clientWins(clientMoved, documentMoved, input.client.observedAt, input.document.observedAt)) {
        documentPages.push({ kind: 'rename-page', pageKey: key, name: client.name });
        agreedPageName.set(key, client.name);
      } else {
        clientPages.push({ kind: 'rename-page', pageKey: key, name: document.name });
        agreedPageName.set(key, document.name);
      }
    }

    const clientRank = clientPageRanks.get(key);
    const documentRank = documentPageRanks.get(key);
    if (clientRank === undefined || documentRank === undefined) continue;
    if (clientRank === documentRank || !carriesPageMove) {
      agreedPageRank.set(key, documentRank);
      continue;
    }
    const previousRank = baselinePageRanks.get(key);
    const clientMoved = previousRank === undefined || clientRank !== previousRank;
    const documentMoved = previousRank === undefined || documentRank !== previousRank;
    const clientDecides = clientWins(clientMoved, documentMoved, input.client.observedAt, input.document.observedAt);
    const ranks = clientDecides ? clientPageRanks : documentPageRanks;
    (clientDecides ? documentPages : clientPages).push({
      kind: 'move-page',
      pageKey: key,
      after: pageBefore(ranks, key),
    });
    agreedPageRank.set(key, ranks.get(key)!);
  }

  // Deletions last in each list — see `splitPageOperations` for the whole of
  // why, and for the one place the phases are written down.
  if (carriesPageDelete) {
    for (const key of deletePageOnDocument) documentPages.push({ kind: 'delete-page', pageKey: key });
    for (const key of deletePageOnClient) clientPages.push({ kind: 'delete-page', pageKey: key });
  }

  const nextBaselinePages: SyncPageState[] = commonPages.map((key) => {
    const page = documentPagesByKey.get(key)!;
    return {
      pageKey: key,
      name: agreedPageName.get(key) ?? page.name,
      index: agreedPageRank.get(key) ?? documentPageRanks.get(key) ?? page.index,
    };
  });

  return {
    document: documentOperations,
    client: clientOperations,
    documentPages,
    clientPages,
    baseline: { pages: nextBaselinePages, nodes: nextBaseline },
    rejected,
  };
}
