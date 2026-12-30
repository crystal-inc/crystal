import { differingKeys } from '@repo/shared';
import { sameDocumentJson as same } from '../model/canonical';
import { documentPrograms, parentKey } from '../model/document';
import type { CrystalAttrs, CrystalDocument } from '../model/types';
import { diff } from './diff';
import type { CrystalPatch, CrystalPatchOp } from './patch';
import { unmovedIds } from './reorder';

export interface MergePolicy {
  readonly sameAttr: 'ours' | 'theirs';
}
export interface MergeConflict {
  readonly kind:
    | 'attr'
    | 'text'
    | 'move'
    | 'cycle'
    | 'reorder'
    | 'removed'
    | 'id-collision'
    | 'token'
    | 'themes'
    | 'program'
    | 'page'
    | 'baseFontSize';
  readonly id?: string;
  readonly attr?: string;
  readonly resolvedWith: 'ours' | 'theirs';
}
export interface MergeResult {
  readonly patch: CrystalPatch;
  readonly conflicts: readonly MergeConflict[];
}

/** The fixed key used when both sides reorder the whole token-set list (no per-set id applies). */
const TOKEN_SET_ORDER_KEY = 'tokenSetOrder';

type MoveOp = Extract<CrystalPatchOp, { readonly op: 'move' }>;

/** Everything base→theirs touched, indexed for O(1) lookups while walking ours. */
function indexTheirs(
  base: CrystalDocument,
  theirs: CrystalDocument,
  ops: CrystalPatch,
) {
  const removed = new Set<string>();
  for (const id of differingKeys(theirs.nodes, base.nodes))
    if (!theirs.nodes.has(id)) removed.add(id);
  const setAttrs = new Map<string, Set<string>>();
  const text = new Set<string>();
  const moved = new Set<string>();
  const reordered = new Set<string>();
  const tokens = new Set<string>();
  const tokenSets = new Set<string>();
  const tokenSetsRemoved = new Set<string>();
  const pages = new Set<string>();
  const pagesRemoved = new Set<string>();
  const programs = new Set<string>();
  let themes = false;
  let baseFontSize = false;
  for (const op of ops) {
    switch (op.op) {
      case 'set':
        setAttrs.set(op.id, new Set([...Object.keys(op.attrs), ...op.unset]));
        break;
      case 'text':
        text.add(op.id);
        break;
      case 'move':
        moved.add(op.id);
        break;
      case 'reorder':
        reordered.add(parentKey(op.pageId, op.parentId));
        break;
      case 'token':
        tokens.add(
          `${op.setId}/${op.action === 'set' ? op.token.path : op.path}`,
        );
        break;
      case 'tokenSet':
        if (op.action === 'add') tokenSets.add(op.set.id);
        else if (op.action === 'reorder') tokenSets.add(TOKEN_SET_ORDER_KEY);
        else if (op.action === 'remove') tokenSetsRemoved.add(op.id);
        else tokenSets.add(op.id); // update
        break;
      case 'page':
        (op.action === 'remove' ? pagesRemoved : pages).add(op.id);
        break;
      case 'themes':
        themes = true;
        break;
      case 'program':
        programs.add(op.id);
        break;
      case 'baseFontSize':
        baseFontSize = true;
        break;
      default:
        break;
    }
  }
  return {
    removed,
    setAttrs,
    text,
    moved,
    reordered,
    tokens,
    tokenSets,
    tokenSetsRemoved,
    pages,
    pagesRemoved,
    programs,
    themes,
    baseFontSize,
  };
}

/** The attribute holding a node's bindings, keyed by binding target. */
const BIND = 'bind';

const bindings = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/**
 * Three-way merge of two `bind` values: each binding target is its own value, so a binding only
 * one side changed takes that side's change, and one both sides changed differently resolves by
 * policy (`conflict`). `undefined` means no binding is left.
 */
function mergeBindings(
  base: unknown,
  ours: unknown,
  theirs: unknown,
  oursWins: boolean,
): { value: Record<string, unknown> | undefined; conflict: boolean } {
  const b = bindings(base);
  const o = bindings(ours);
  const out = { ...bindings(theirs) };
  let conflict = false;
  for (const key of new Set([...Object.keys(b), ...Object.keys(o)])) {
    if (same(b[key], o[key])) continue;
    if (!same(b[key], out[key]) && !same(o[key], out[key])) {
      conflict = true;
      if (!oursWins) continue;
    }
    if (o[key] === undefined) delete out[key];
    else out[key] = o[key];
  }
  return {
    value: Object.keys(out).length ? out : undefined,
    conflict,
  };
}

/**
 * The patch that, applied to `theirs`, brings in every change from base→ours that does not
 * lose to base→theirs. Each op from `ours`' patch (base→ours) is checked against what
 * base→theirs already did to the same node/attribute/list and either kept, merged, dropped,
 * or resolved by `policy.sameAttr`, reporting a `MergeConflict` for every case the two sides
 * disagreed on, whichever way it was resolved. A removal never silently destroys the other
 * side's placement work: see `resolveNodeRemoval` / `resolvePageRemoval`.
 */
export function merge3(
  base: CrystalDocument,
  ours: CrystalDocument,
  theirs: CrystalDocument,
  policy: MergePolicy,
  /** `diff(base, ours)`, for a caller that already has it. */
  oursOps: CrystalPatch = diff(base, ours),
): MergeResult {
  // Additions consult live parent and id membership directly below. A field
  // edit against the same immutable node cannot conflict with a changed field.
  // For a move, destination existence and cycles are checked on the live tree.
  // A leaf whose identity, kind, value and location agree cannot be a
  // concurrent subtree edit. Check both child lists so a newly added or
  // moved-in child can never disappear on remove or retype.
  const unchanged = (id: string) => {
    const before = base.nodes.get(id);
    return (
      !!before &&
      (before === theirs.nodes.get(id) || same(before, theirs.nodes.get(id)))
    );
  };
  const sameLeaf = (id: string) =>
    !base.childOrder.get(`node:${id}`)?.length &&
    !theirs.childOrder.get(`node:${id}`)?.length &&
    unchanged(id);
  const needsIndex = oursOps.some((op) => {
    switch (op.op) {
      case 'add':
        return base.nodes.has(op.node.id) && !sameLeaf(op.node.id);
      case 'remove':
        return !sameLeaf(op.id);
      case 'set':
      case 'text':
      case 'move':
        return !unchanged(op.id);
      default:
        return true;
    }
  });
  const theirsOps = needsIndex ? diff(base, theirs) : [];
  const t = indexTheirs(base, theirs, theirsOps);
  const conflicts: MergeConflict[] = [];
  const patch: CrystalPatchOp[] = [];
  const oursWins = policy.sameAttr === 'ours';
  const reportedRemoved = new Set<string>();

  /** At most one `removed` conflict per node id per merge (Minor 5). */
  const pushRemovedConflict = (
    id: string,
    resolvedWith: 'ours' | 'theirs',
  ): void => {
    if (reportedRemoved.has(id)) return;
    reportedRemoved.add(id);
    conflicts.push({ kind: 'removed', id, resolvedWith });
  };

  /** Theirs touched anything in this subtree of base? (for our removes) */
  const theirsTouchedSubtree = (id: string): boolean => {
    const stack = [id];
    while (stack.length) {
      const current = stack.pop()!;
      if (
        t.setAttrs.has(current) ||
        t.text.has(current) ||
        t.moved.has(current)
      )
        return true;
      for (const child of base.childOrder.get(`node:${current}`) ?? [])
        stack.push(child);
    }
    return false;
  };

  /** Is `id`'s base ancestor chain (self included) rooted at `topId`? */
  const isUnderBaseSubtree = (id: string, topId: string): boolean => {
    if (id === topId) return true;
    let cursor = base.nodes.get(id)?.parentId ?? null;
    while (cursor !== null) {
      if (cursor === topId) return true;
      cursor = base.nodes.get(cursor)?.parentId ?? null;
    }
    return false;
  };

  /**
   * Did theirs add a node into, or move a node into, `topId`'s subtree (walked as theirs
   * currently has it)? A node counts when it is new, or when its base ancestor chain does not
   * pass through `topId`.
   */
  const theirsAddedOrMovedInto = (topId: string): boolean => {
    const stack = [topId];
    while (stack.length) {
      const current = stack.pop()!;
      for (const child of theirs.childOrder.get(`node:${current}`) ?? [])
        stack.push(child);
      if (current === topId) continue;
      if (!base.nodes.has(current) || !isUnderBaseSubtree(current, topId))
        return true;
    }
    return false;
  };

  // ── Fate pre-scan: settle every page add, re-add group and ours `add` before emitting ──
  //
  // A re-add group (a re-added top's own `remove` + `add`, plus every `add` whose base
  // ancestor chain passes through that top) is all-or-nothing, and whether a member can be
  // placed may depend on the fate of something ours adds elsewhere in the same patch: a new
  // parent, a new page, or another group's re-added node. Deciding each op as it was emitted
  // let a member be dropped after its top's `remove` had already gone through, destroying
  // nodes both sides kept. So every fate is settled here, up front, and the main loop below
  // only consumes these decisions.

  /** Every ours `add`, by node id: the placement it asks for. */
  const oursAddPlacement = new Map<
    string,
    { readonly parentId: string | null; readonly pageId: string }
  >();
  for (const op of oursOps)
    if (op.op === 'add')
      oursAddPlacement.set(op.node.id, {
        parentId: op.node.parentId,
        pageId: op.node.pageId,
      });

  /**
   * Pages ours adds that the merged document will have from ours' own `page add`: it
   * survives unless theirs has a page with the same id and the policy resolves to theirs,
   * and then theirs' page is there anyway. Mirrors the `page` case of the main loop.
   */
  const survivingOursPages = new Set<string>();
  for (const op of oursOps) {
    if (op.op !== 'page' || op.action !== 'add') continue;
    const collides =
      t.pages.has(op.id) || theirs.pages.some((p) => p.id === op.id);
    if (!collides || oursWins) survivingOursPages.add(op.id);
  }

  /** Re-added tops (an ours `remove` whose id ours also adds: a type change) → their members, top included. */
  const groups = new Map<string, string[]>();
  for (const op of oursOps)
    if (op.op === 'remove' && oursAddPlacement.has(op.id))
      groups.set(op.id, []);
  /** Group member → its top. Only a base id can be a member; every other ours `add` is a brand-new node. */
  const groupOf = new Map<string, string>();
  for (const id of oursAddPlacement.keys()) {
    if (!base.nodes.has(id)) continue;
    let cursor: string | null = id;
    while (cursor !== null && !groups.has(cursor))
      cursor = base.nodes.get(cursor)?.parentId ?? null;
    if (cursor === null) continue;
    groups.get(cursor)!.push(id);
    groupOf.set(id, cursor);
  }

  /**
   * Group members (never a top) theirs removed: theirs' remove beats ours' re-add at member
   * granularity, so each is left out of its group's re-add while the rest of the group lands.
   * A member ours placed UNDER an excluded one but theirs kept is not excluded: its placement
   * is dead, which cancels the whole group rather than let the top's `remove` destroy it.
   */
  const excludedMembers = new Set<string>();
  for (const [id, topId] of groupOf)
    if (id !== topId && t.removed.has(id)) excludedMembers.add(id);

  /** Re-added tops whose group is cancelled: theirs' state of that subtree is kept. */
  const cancelledTops = new Set<string>();
  /** Every ours `add` that is not emitted: excluded members, every member of a cancelled group, and each dropped new node. */
  const droppedAdds = new Set<string>(excludedMembers);

  /**
   * Is `id` itself, or an ancestor of it in base, a cancelled re-added top? Walks
   * `cancelledTops` only (never the general `droppedAdds`): an id dropped for an unrelated
   * reason must not reach a node whose base ancestor chain merely passes through it.
   */
  const isUnderCancelledTop = (id: string): boolean => {
    let cursor: string | null = id;
    while (cursor !== null) {
      if (cancelledTops.has(cursor)) return true;
      cursor = base.nodes.get(cursor)?.parentId ?? null;
    }
    return false;
  };

  /**
   * Will the merged document have a place for a node placed under `parentId` (or at the root
   * of `pageId`)? A parent ours adds is alive iff its own `add` is not dropped; any other
   * parent must exist in theirs and not sit in a cancelled group's subtree (a placement into
   * a cancelled subtree is dropped with it). A page root is alive iff theirs has the page or
   * ours' own `page add` for it survives.
   */
  const placementAlive = (parentId: string | null, pageId: string): boolean => {
    if (parentId === null)
      return (
        theirs.pages.some((p) => p.id === pageId) ||
        survivingOursPages.has(pageId)
      );
    if (oursAddPlacement.has(parentId)) return !droppedAdds.has(parentId);
    return theirs.nodes.has(parentId) && !isUnderCancelledTop(parentId);
  };

  const cancelGroup = (topId: string): void => {
    cancelledTops.add(topId);
    for (const member of groups.get(topId)!) droppedAdds.add(member);
  };

  // Seeds: theirs removed the top, or added/moved nodes into its base subtree; a new node
  // whose id theirs created too (an id collision: theirs has it, base does not).
  for (const topId of groups.keys())
    if (t.removed.has(topId) || theirsAddedOrMovedInto(topId))
      cancelGroup(topId);
  for (const id of oursAddPlacement.keys())
    if (!groupOf.has(id) && theirs.nodes.has(id) && !base.nodes.has(id))
      droppedAdds.add(id);

  // Fixpoint: a group with any (non-excluded) member whose placement is dead is cancelled; a
  // new node whose placement is dead is dropped. Both sets only grow, so this terminates.
  for (let changed = true; changed;) {
    changed = false;
    for (const [topId, members] of groups) {
      if (cancelledTops.has(topId)) continue;
      const placeable = members.every((id) => {
        if (excludedMembers.has(id)) return true;
        const { parentId, pageId } = oursAddPlacement.get(id)!;
        return placementAlive(parentId, pageId);
      });
      if (!placeable) {
        cancelGroup(topId);
        changed = true;
      }
    }
    for (const [id, { parentId, pageId }] of oursAddPlacement) {
      if (groupOf.has(id) || droppedAdds.has(id)) continue;
      if (!placementAlive(parentId, pageId)) {
        droppedAdds.add(id);
        changed = true;
      }
    }
  }

  /**
   * A re-add group member's `add` actually replaces the node only when its old copy is
   * destroyed by its top's `remove` first, i.e. the top is `id` itself or its ancestor in
   * theirs; otherwise the `add` meets an existing id and does nothing.
   */
  const reAddReplaces = (id: string): boolean => {
    const topId = groupOf.get(id);
    if (topId === undefined) return false;
    for (
      let cursor: string | null = id;
      cursor !== null;
      cursor = theirs.nodes.get(cursor)?.parentId ?? null
    )
      if (cursor === topId) return true;
    return false;
  };

  /**
   * Each node's parent at the moment the next ours placement op is applied on top of theirs:
   * the placement ours emitted for it so far, else theirs' own. Filled in patch order by the
   * verdict pass below, so a move's cycle check walks exactly the tree the patch meets.
   */
  const placedParent = new Map<string, string | null>();
  const parentWhenApplied = (id: string): string | null =>
    placedParent.has(id)
      ? placedParent.get(id)!
      : (theirs.nodes.get(id)?.parentId ?? null);
  /** Every node either side can place: a bound on any acyclic ancestor walk. */
  const maxDepth = theirs.nodes.size + oursAddPlacement.size;

  /**
   * Would placing `id` under `parentId` put it inside its own subtree? `applyPatchToModel`
   * refuses such a move silently, so it is not an escape. A walk that outruns every node is
   * itself a cycle and is refused the same way rather than looping.
   */
  const wouldCycle = (id: string, parentId: string | null): boolean => {
    let steps = 0;
    for (
      let cursor = parentId;
      cursor !== null;
      cursor = parentWhenApplied(cursor)
    ) {
      if (cursor === id || ++steps > maxDepth) return true;
    }
    return false;
  };

  type MoveVerdict = {
    readonly keep: boolean;
    readonly report: 'removed' | 'move' | 'cycle' | null;
  };
  /**
   * The verdict on one ours `move`, from the settled pre-scan: kept, or dropped with the
   * conflict to report; `removed` when the node or its destination is gone, `cycle` when the
   * destination sits under the moved node by the time the move applies, `move` when both sides
   * moved it differently and the policy picks theirs (also reported, as `move`/`ours`, when ours
   * wins).
   */
  const judgeMove = (op: MoveOp): MoveVerdict => {
    if (t.removed.has(op.id) || !placementAlive(op.parentId, op.pageId))
      return { keep: false, report: 'removed' };
    // Not an escape but a cycle: the move is dropped and reported, and nothing downstream may
    // count on the node having left.
    if (wouldCycle(op.id, op.parentId)) return { keep: false, report: 'cycle' };
    if (!t.moved.has(op.id)) return { keep: true, report: null };
    const theirsNode = theirs.nodes.get(op.id);
    if (
      theirsNode !== undefined &&
      theirsNode.pageId === op.pageId &&
      theirsNode.parentId === op.parentId
    )
      return { keep: false, report: null }; // Minor 6: already there
    return { keep: oursWins, report: 'move' };
  };

  /**
   * Every ours `move`'s verdict, settled in patch order so each cycle check sees the placements
   * ours emits before it. Settled once, so the escape check below and the main loop cannot
   * disagree.
   */
  const moveVerdicts = new Map<string, MoveVerdict>();
  for (const op of oursOps) {
    if (op.op === 'add') {
      const id = op.node.id;
      if (!droppedAdds.has(id) && (!theirs.nodes.has(id) || reAddReplaces(id)))
        placedParent.set(id, op.node.parentId);
    } else if (op.op === 'move') {
      const verdict = judgeMove(op);
      moveVerdicts.set(op.id, verdict);
      if (verdict.keep) placedParent.set(op.id, op.parentId);
    }
  }

  /**
   * Does ours' surviving placement take `id` out of whatever ours removes around it? A `move`
   * does unless it is dropped or lost (a Minor-6 "theirs already put it there" counts as out;
   * a `cycle` does not: the node never left). A group member's `add` does when it is emitted
   * AND actually replaces the old copy (`reAddReplaces`).
   */
  const oursPlacesOut = (id: string): boolean => {
    const verdict = moveVerdicts.get(id);
    if (verdict) return verdict.keep || verdict.report === null; // not kept and nothing to report = theirs already put it there
    return !droppedAdds.has(id) && reAddReplaces(id);
  };

  /**
   * Would removing the nodes under `roots` (as theirs has them) destroy a node ours kept?
   * Each such node must be one ours deleted (in base, gone from ours) or one ours' surviving
   * placement takes out first (its subtree goes with it). Anything else (theirs' own adds
   * and moves-in, and ours-kept nodes whose escape was dropped or lost) would be destroyed.
   */
  const removalDestroysKeptNode = (roots: readonly string[]): boolean => {
    const stack = [...roots];
    while (stack.length) {
      const current = stack.pop()!;
      if (oursPlacesOut(current)) continue;
      if (!base.nodes.has(current) || ours.nodes.has(current)) return true;
      for (const child of theirs.childOrder.get(`node:${current}`) ?? [])
        stack.push(child);
    }
    return false;
  };

  /**
   * Resolve ours' `remove <topId>` (the subtree rooted at `topId` as it existed in `base`)
   * against what base→theirs did to the same ids. Pushes zero or more `removed` conflicts and
   * returns whether the remove op should still be applied on top of `theirs`.
   *
   * A re-added top (type change) only consumes the pre-scan's verdict: a cancelled group
   * drops the remove and reports exactly ONE conflict, for the top, resolved `theirs`; a
   * surviving group keeps it: conflict `ours` when theirs edited inside, since ours'
   * replacement overwrites those edits.
   *
   * A genuine removal:
   * - theirs removed the top already → the remove is dropped (nothing left to remove); any
   *   base descendant theirs kept alive elsewhere (an escapee) gets its own conflict resolved
   *   `theirs`: UNLESS ours also kept that same descendant alive elsewhere (it is ours' own
   *   escapee too, not uniquely theirs').
   * - removing the subtree as theirs has it would destroy a node ours kept: theirs added or
   *   moved a node in, or ours' escape placement for a node was dropped or lost to theirs
   *   (`removalDestroysKeptNode`) → the remove is dropped, one conflict resolved `theirs`.
   * - theirs only set/text-edited (or moved-within) nodes already in the subtree → the remove
   *   is kept, one conflict resolved `ours`.
   *
   * Nothing the pre-scan decides depends on this verdict: ours never places anything under a
   * node ours deleted, and every ours-kept node under the top either escapes first or keeps
   * the top alive, so a placement target is never destroyed by a kept remove.
   */
  function resolveNodeRemoval(topId: string): boolean {
    if (groups.has(topId)) {
      if (cancelledTops.has(topId)) {
        pushRemovedConflict(topId, 'theirs');
        return false;
      }
      if (theirsTouchedSubtree(topId)) pushRemovedConflict(topId, 'ours');
      return true;
    }
    if (t.removed.has(topId)) {
      const stack = [topId];
      while (stack.length) {
        const current = stack.pop()!;
        for (const child of base.childOrder.get(`node:${current}`) ?? [])
          stack.push(child);
        if (
          current !== topId &&
          theirs.nodes.has(current) &&
          !ours.nodes.has(current)
        )
          pushRemovedConflict(current, 'theirs');
      }
      return false;
    }
    if (removalDestroysKeptNode(theirs.childOrder.get(`node:${topId}`) ?? [])) {
      pushRemovedConflict(topId, 'theirs');
      return false;
    }
    if (theirsTouchedSubtree(topId)) pushRemovedConflict(topId, 'ours');
    reportTheirsEscapees(topId);
    return true;
  }

  /**
   * The removal of `topId` lands, but a base descendant ours removed with it survives because
   * theirs moved it out of the subtree first: report each such escapee (`removed`, resolved
   * `theirs`), as when theirs removed the top itself, so ours learns its removal of that node
   * did not happen. A descendant ours kept is ours' own escapee and is not reported.
   */
  function reportTheirsEscapees(topId: string): void {
    const outside = (id: string): boolean => {
      const seen = new Set<string>();
      for (
        let cursor = theirs.nodes.get(id)?.parentId ?? null;
        cursor !== null && !seen.has(cursor);
        cursor = theirs.nodes.get(cursor)?.parentId ?? null
      ) {
        if (cursor === topId) return false;
        seen.add(cursor);
      }
      return true;
    };
    const stack = [...(base.childOrder.get(`node:${topId}`) ?? [])];
    while (stack.length) {
      const current = stack.pop()!;
      for (const child of base.childOrder.get(`node:${current}`) ?? [])
        stack.push(child);
      if (
        theirs.nodes.has(current) &&
        !ours.nodes.has(current) &&
        outside(current)
      )
        pushRemovedConflict(current, 'theirs');
    }
  }

  /**
   * Resolve ours' `remove <pageId>` against what base→theirs did to nodes rooted on that page.
   * Same three-outcome shape as `resolveNodeRemoval`: removing the page as theirs has it
   * destroying a node ours kept (theirs' adds/moves onto the page, or ours' lost escape off
   * it) drops ours' remove (conflict `theirs`); theirs' edits alone keep it (conflict `ours`); theirs
   * removing the page already drops ours' remove silently: UNLESS a base node of that page
   * still exists in theirs (moved to another page), in which case that escapee survives and
   * is reported individually (conflict `theirs`, keyed by the escaped node's own id): UNLESS
   * ours also kept that same node alive elsewhere, in which case it is ours' own escapee too
   * and gets no conflict (mirrors `resolveNodeRemoval`'s escapee exclusion).
   */
  function resolvePageRemoval(pageId: string): boolean {
    if (t.pagesRemoved.has(pageId)) {
      const stack = [...(base.childOrder.get(`page:${pageId}`) ?? [])];
      while (stack.length) {
        const current = stack.pop()!;
        for (const child of base.childOrder.get(`node:${current}`) ?? [])
          stack.push(child);
        if (theirs.nodes.has(current) && !ours.nodes.has(current))
          conflicts.push({ kind: 'page', id: current, resolvedWith: 'theirs' });
      }
      return false;
    }
    if (
      removalDestroysKeptNode(theirs.childOrder.get(`page:${pageId}`) ?? [])
    ) {
      conflicts.push({ kind: 'page', id: pageId, resolvedWith: 'theirs' });
      return false;
    }
    let touched = false;
    const baseStack = [...(base.childOrder.get(`page:${pageId}`) ?? [])];
    while (baseStack.length) {
      const current = baseStack.pop()!;
      for (const child of base.childOrder.get(`node:${current}`) ?? [])
        baseStack.push(child);
      if (
        t.setAttrs.has(current) ||
        t.text.has(current) ||
        t.moved.has(current)
      )
        touched = true;
    }
    if (touched)
      conflicts.push({ kind: 'page', id: pageId, resolvedWith: 'ours' });
    return true;
  }

  /**
   * A node ours moved among the siblings under `key` that theirs took out of that list (moved
   * elsewhere or removed) stays where theirs put it: the reorder cannot place what is no longer
   * there, so report it rather than let the move ours asked for vanish.
   */
  function reportReorderedAway(key: string, order: readonly string[]): void {
    const before = (base.childOrder.get(key) ?? []).filter((id) =>
      order.includes(id),
    );
    const kept = unmovedIds(
      before,
      order.filter((id) => before.includes(id)),
    );
    const now = new Set(theirs.childOrder.get(key) ?? []);
    for (const id of before) {
      if (kept.has(id) || now.has(id)) continue;
      if (!theirs.nodes.has(id)) pushRemovedConflict(id, 'theirs');
      else conflicts.push({ kind: 'move', id, resolvedWith: 'theirs' });
    }
  }

  for (const op of oursOps) {
    switch (op.op) {
      case 'add': {
        const id = op.node.id;
        if (!droppedAdds.has(id)) {
          patch.push(op);
          break;
        }
        const parentId = op.node.parentId;
        const topId = groupOf.get(id);
        if (topId !== undefined) {
          // A cancelled group's single conflict is reported at its top's `remove`. An excluded
          // member (theirs removed it) reports once per excluded subtree, at its topmost node.
          if (
            !cancelledTops.has(topId) &&
            excludedMembers.has(id) &&
            (parentId === null || !excludedMembers.has(parentId))
          )
            pushRemovedConflict(id, 'theirs');
          break;
        }
        if (theirs.nodes.has(id) && !base.nodes.has(id)) {
          conflicts.push({ kind: 'id-collision', id, resolvedWith: 'theirs' });
          break;
        }
        // Goes silently with a dropped parent, but a parent theirs removed is reported as any removed parent is.
        if (
          parentId !== null &&
          oursAddPlacement.has(parentId) &&
          droppedAdds.has(parentId) &&
          !excludedMembers.has(parentId)
        )
          break;
        pushRemovedConflict(id, 'theirs');
        break;
      }
      case 'remove': {
        if (resolveNodeRemoval(op.id)) patch.push(op);
        break;
      }
      case 'set': {
        if (t.removed.has(op.id)) {
          pushRemovedConflict(op.id, 'theirs');
          break;
        }
        const theirKeys = t.setAttrs.get(op.id);
        if (!theirKeys) {
          patch.push(op);
          break;
        }
        const theirsNode = theirs.nodes.get(op.id);
        const attrs: Record<string, unknown> = {};
        const unset: string[] = [];
        // `bind` holds one binding per target: both sides changing it merge binding by binding.
        if (
          theirKeys.has(BIND) &&
          (BIND in op.attrs || op.unset.includes(BIND))
        ) {
          const merged = mergeBindings(
            base.nodes.get(op.id)?.attrs[BIND],
            op.attrs[BIND],
            theirsNode?.attrs[BIND],
            oursWins,
          );
          if (merged.conflict)
            conflicts.push({
              kind: 'attr',
              id: op.id,
              attr: BIND,
              resolvedWith: oursWins ? 'ours' : 'theirs',
            });
          if (merged.value === undefined) {
            if (theirsNode && BIND in theirsNode.attrs) unset.push(BIND);
          } else if (!same(merged.value, theirsNode?.attrs[BIND]))
            attrs[BIND] = merged.value;
        }
        for (const [key, value] of Object.entries(op.attrs)) {
          if (key === BIND && theirKeys.has(BIND)) continue;
          if (theirKeys.has(key)) {
            if (theirsNode && same(theirsNode.attrs[key], value)) continue; // Minor 6: identical result
            conflicts.push({
              kind: 'attr',
              id: op.id,
              attr: key,
              resolvedWith: oursWins ? 'ours' : 'theirs',
            });
            if (!oursWins) continue;
          }
          attrs[key] = value;
        }
        for (const key of op.unset) {
          if (key === BIND && theirKeys.has(BIND)) continue;
          if (theirKeys.has(key)) {
            const stillPresent = theirsNode ? key in theirsNode.attrs : false;
            if (!stillPresent) continue; // Minor 6: theirs already doesn't have it either
            conflicts.push({
              kind: 'attr',
              id: op.id,
              attr: key,
              resolvedWith: oursWins ? 'ours' : 'theirs',
            });
            if (!oursWins) continue;
          }
          unset.push(key);
        }
        if (Object.keys(attrs).length || unset.length)
          patch.push({
            op: 'set',
            id: op.id,
            attrs: attrs as CrystalAttrs,
            unset,
          });
        break;
      }
      case 'text': {
        if (t.removed.has(op.id)) {
          pushRemovedConflict(op.id, 'theirs');
          break;
        }
        if (t.text.has(op.id)) {
          if (same(theirs.nodes.get(op.id)?.text ?? null, op.doc)) break; // Minor 6
          conflicts.push({
            kind: 'text',
            id: op.id,
            resolvedWith: oursWins ? 'ours' : 'theirs',
          });
          if (!oursWins) break;
        }
        patch.push(op);
        break;
      }
      case 'move': {
        const { keep, report } = moveVerdicts.get(op.id)!;
        if (report === 'removed') pushRemovedConflict(op.id, 'theirs');
        else if (report === 'cycle')
          conflicts.push({ kind: 'cycle', id: op.id, resolvedWith: 'theirs' });
        else if (report === 'move')
          conflicts.push({
            kind: 'move',
            id: op.id,
            resolvedWith: oursWins ? 'ours' : 'theirs',
          });
        if (keep) patch.push(op);
        break;
      }
      case 'reorder': {
        const key = parentKey(op.pageId, op.parentId);
        // A parent theirs removed, or one whose `add` is dropped (a cancelled group keeps theirs' state).
        if (
          op.parentId !== null &&
          (t.removed.has(op.parentId) || droppedAdds.has(op.parentId))
        )
          break;
        reportReorderedAway(key, op.order);
        if (t.reordered.has(key)) {
          if (same(theirs.childOrder.get(key) ?? [], op.order)) break; // Minor 6
          conflicts.push({
            kind: 'reorder',
            id: op.parentId ?? op.pageId,
            resolvedWith: oursWins ? 'ours' : 'theirs',
          });
          if (!oursWins) break;
        }
        patch.push(op);
        break;
      }
      case 'token': {
        // A set theirs removed takes any per-token op targeting it down with it.
        if (t.tokenSetsRemoved.has(op.setId)) {
          conflicts.push({
            kind: 'token',
            id: op.setId,
            resolvedWith: 'theirs',
          });
          break;
        }
        const key = `${op.setId}/${op.action === 'set' ? op.token.path : op.path}`;
        if (t.tokens.has(key)) {
          const theirsSet = theirs.tokenSets.find((s) => s.id === op.setId);
          if (op.action === 'set') {
            const theirsToken = theirsSet?.tokens.find(
              (tok) => tok.path === op.token.path,
            );
            if (theirsToken && same(theirsToken, op.token)) break; // Minor 6: identical result
          } else {
            const stillPresent =
              theirsSet?.tokens.some((tok) => tok.path === op.path) ?? false;
            if (!stillPresent) break; // Minor 6: theirs already doesn't have it either
          }
          conflicts.push({
            kind: 'token',
            id: key,
            resolvedWith: oursWins ? 'ours' : 'theirs',
          });
          if (!oursWins) break;
        }
        patch.push(op);
        break;
      }
      case 'tokenSet': {
        if (op.action === 'remove') {
          // Theirs set a token inside the set ours removes: ours' removal wins over theirs'
          // edit; the remove is KEPT (pushed), one conflict resolved 'ours'.
          const theirsSetTokenInside = [...t.tokens].some((key) =>
            key.startsWith(`${op.id}/`),
          );
          if (theirsSetTokenInside) {
            conflicts.push({ kind: 'token', id: op.id, resolvedWith: 'ours' });
            patch.push(op);
            break;
          }
          if (t.tokenSetsRemoved.has(op.id)) break; // already gone on their side too
          if (t.tokenSets.has(op.id)) {
            conflicts.push({
              kind: 'token',
              id: op.id,
              resolvedWith: oursWins ? 'ours' : 'theirs',
            });
            if (!oursWins) break;
          }
          patch.push(op);
          break;
        }
        const id =
          op.action === 'add'
            ? op.set.id
            : op.action === 'reorder'
              ? TOKEN_SET_ORDER_KEY
              : op.id;
        // ours updates/reorders a set theirs removed → drop, conflict token/theirs.
        if (op.action !== 'add' && t.tokenSetsRemoved.has(id)) {
          conflicts.push({ kind: 'token', id, resolvedWith: 'theirs' });
          break;
        }
        if (t.tokenSets.has(id)) {
          if (op.action === 'update') {
            const theirsSet = theirs.tokenSets.find((s) => s.id === id);
            const nameMatches =
              op.name === undefined || theirsSet?.name === op.name;
            const statusMatches =
              op.status === undefined || theirsSet?.status === op.status;
            if (theirsSet && nameMatches && statusMatches) break; // Minor 6: identical result
          }
          conflicts.push({
            kind: 'token',
            id,
            resolvedWith: oursWins ? 'ours' : 'theirs',
          });
          if (!oursWins) break;
        }
        patch.push(op);
        break;
      }
      case 'themes': {
        if (t.themes) {
          if (same(theirs.themeGroups, op.groups)) break; // Minor 6
          conflicts.push({
            kind: 'themes',
            resolvedWith: oursWins ? 'ours' : 'theirs',
          });
          if (!oursWins) break;
        }
        patch.push(op);
        break;
      }
      case 'program': {
        // A definition is one value: both sides changing the same program is a same-attribute edit.
        if (t.programs.has(op.id)) {
          const theirsDefinition = documentPrograms(theirs).get(op.id);
          const identical =
            op.action === 'remove'
              ? theirsDefinition === undefined
              : same(theirsDefinition, op.definition);
          if (identical) break; // Minor 6
          conflicts.push({
            kind: 'program',
            id: op.id,
            resolvedWith: oursWins ? 'ours' : 'theirs',
          });
          if (!oursWins) break;
        }
        patch.push(op);
        break;
      }
      case 'page': {
        if (op.action === 'remove') {
          if (resolvePageRemoval(op.id)) patch.push(op);
          break;
        }
        if (t.pagesRemoved.has(op.id)) {
          conflicts.push({ kind: 'page', id: op.id, resolvedWith: 'theirs' });
          break;
        }
        if (
          t.pages.has(op.id) ||
          (op.action === 'add' && theirs.pages.some((p) => p.id === op.id))
        ) {
          if (op.action === 'rename') {
            const theirsName = theirs.pages.find((p) => p.id === op.id)?.name;
            if (theirsName === op.name) break; // Minor 6: identical result
          }
          conflicts.push({
            kind: 'page',
            id: op.id,
            resolvedWith: oursWins ? 'ours' : 'theirs',
          });
          if (!oursWins) break;
        }
        patch.push(op);
        break;
      }
      case 'baseFontSize': {
        if (t.baseFontSize) {
          if (theirs.baseFontSize === op.value) break; // Minor 6
          conflicts.push({
            kind: 'baseFontSize',
            resolvedWith: oursWins ? 'ours' : 'theirs',
          });
          if (!oursWins) break;
        }
        patch.push(op);
        break;
      }
    }
  }
  return { patch, conflicts };
}
