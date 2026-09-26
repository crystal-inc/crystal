import { canonicalJsonStringify } from '@repo/shared';
import { parentKey } from '../model/document';
import type { CrystalAttrs, CrystalDocument } from '../model/types';
import { diff } from './diff';
import type { CrystalPatch, CrystalPatchOp } from './patch';

export interface MergePolicy { readonly sameAttr: 'ours' | 'theirs' }
export interface MergeConflict {
  readonly kind: 'attr' | 'text' | 'move' | 'reorder' | 'removed' | 'id-collision' | 'token' | 'themes' | 'page' | 'baseFontSize';
  readonly id?: string;
  readonly attr?: string;
  readonly resolvedWith: 'ours' | 'theirs';
}
export interface MergeResult { readonly patch: CrystalPatch; readonly conflicts: readonly MergeConflict[] }

/** The fixed key used when both sides reorder the whole token-set list (no per-set id applies). */
const TOKEN_SET_ORDER_KEY = 'tokenSetOrder';

const same = (a: unknown, b: unknown): boolean => canonicalJsonStringify(a) === canonicalJsonStringify(b);

/** Everything base→theirs touched, indexed for O(1) lookups while walking ours. */
function indexTheirs(base: CrystalDocument, theirs: CrystalDocument, ops: CrystalPatch) {
  const removed = new Set<string>();
  for (const id of base.nodes.keys()) if (!theirs.nodes.has(id)) removed.add(id);
  const setAttrs = new Map<string, Set<string>>();
  const text = new Set<string>();
  const moved = new Set<string>();
  const reordered = new Set<string>();
  const tokens = new Set<string>();
  const tokenSets = new Set<string>();
  const tokenSetsRemoved = new Set<string>();
  const pages = new Set<string>();
  const pagesRemoved = new Set<string>();
  let themes = false;
  let baseFontSize = false;
  for (const op of ops) {
    switch (op.op) {
      case 'set': setAttrs.set(op.id, new Set([...Object.keys(op.attrs), ...op.unset])); break;
      case 'text': text.add(op.id); break;
      case 'move': moved.add(op.id); break;
      case 'reorder': reordered.add(parentKey(op.pageId, op.parentId)); break;
      case 'token': tokens.add(`${op.setId}/${op.action === 'set' ? op.token.path : op.path}`); break;
      case 'tokenSet':
        if (op.action === 'add') tokenSets.add(op.set.id);
        else if (op.action === 'reorder') tokenSets.add(TOKEN_SET_ORDER_KEY);
        else if (op.action === 'remove') tokenSetsRemoved.add(op.id);
        else tokenSets.add(op.id); // update
        break;
      case 'page': (op.action === 'remove' ? pagesRemoved : pages).add(op.id); break;
      case 'themes': themes = true; break;
      case 'baseFontSize': baseFontSize = true; break;
      default: break;
    }
  }
  return { removed, setAttrs, text, moved, reordered, tokens, tokenSets, tokenSetsRemoved, pages, pagesRemoved, themes, baseFontSize };
}

/**
 * The patch that, applied to `theirs`, brings in every change from base→ours that does not
 * lose to base→theirs. Each op from `ours`' patch (base→ours) is checked against what
 * base→theirs already did to the same node/attribute/list and either kept, merged, dropped,
 * or resolved by `policy.sameAttr` — reporting a `MergeConflict` for every case the two sides
 * disagreed on, whichever way it was resolved. A removal never silently destroys the other
 * side's placement work: see `resolveNodeRemoval` / `resolvePageRemoval`.
 */
export function merge3(base: CrystalDocument, ours: CrystalDocument, theirs: CrystalDocument, policy: MergePolicy): MergeResult {
  const oursOps = diff(base, ours);
  const theirsOps = diff(base, theirs);
  const t = indexTheirs(base, theirs, theirsOps);
  const conflicts: MergeConflict[] = [];
  const patch: CrystalPatchOp[] = [];
  const oursWins = policy.sameAttr === 'ours';
  const reportedRemoved = new Set<string>();

  /** At most one `removed` conflict per node id per merge (Minor 5). */
  const pushRemovedConflict = (id: string, resolvedWith: 'ours' | 'theirs'): void => {
    if (reportedRemoved.has(id)) return;
    reportedRemoved.add(id);
    conflicts.push({ kind: 'removed', id, resolvedWith });
  };

  /** Theirs touched anything in this subtree of base? (for our removes) */
  const theirsTouchedSubtree = (id: string): boolean => {
    const stack = [id];
    while (stack.length) {
      const current = stack.pop()!;
      if (t.setAttrs.has(current) || t.text.has(current) || t.moved.has(current)) return true;
      for (const child of base.childOrder.get(`node:${current}`) ?? []) stack.push(child);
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
      for (const child of theirs.childOrder.get(`node:${current}`) ?? []) stack.push(child);
      if (current === topId) continue;
      if (!base.nodes.has(current) || !isUnderBaseSubtree(current, topId)) return true;
    }
    return false;
  };

  // ── Fate pre-scan: settle every page add, re-add group and ours `add` before emitting ──
  //
  // A re-add group — a re-added top's own `remove` + `add`, plus every `add` whose base
  // ancestor chain passes through that top — is all-or-nothing, and whether a member can be
  // placed may depend on the fate of something ours adds elsewhere in the same patch: a new
  // parent, a new page, or another group's re-added node. Deciding each op as it was emitted
  // let a member be dropped after its top's `remove` had already gone through, destroying
  // nodes both sides kept. So every fate is settled here, up front, and the main loop below
  // only consumes these decisions.

  /** Every ours `add`, by node id — the placement it asks for. */
  const oursAddPlacement = new Map<string, { readonly parentId: string | null; readonly pageId: string }>();
  for (const op of oursOps) if (op.op === 'add') oursAddPlacement.set(op.node.id, { parentId: op.node.parentId, pageId: op.node.pageId });

  /**
   * Pages ours adds that the merged document will have from ours' own `page add`: it
   * survives unless theirs has a page with the same id and the policy resolves to theirs —
   * and then theirs' page is there anyway. Mirrors the `page` case of the main loop.
   */
  const survivingOursPages = new Set<string>();
  for (const op of oursOps) {
    if (op.op !== 'page' || op.action !== 'add') continue;
    const collides = t.pages.has(op.id) || theirs.pages.some((p) => p.id === op.id);
    if (!collides || oursWins) survivingOursPages.add(op.id);
  }

  /** Re-added tops (an ours `remove` whose id ours also adds — a type change) → their members, top included. */
  const groups = new Map<string, string[]>();
  for (const op of oursOps) if (op.op === 'remove' && oursAddPlacement.has(op.id)) groups.set(op.id, []);
  /** Group member → its top. Only a base id can be a member; every other ours `add` is a brand-new node. */
  const groupOf = new Map<string, string>();
  for (const id of oursAddPlacement.keys()) {
    if (!base.nodes.has(id)) continue;
    let cursor: string | null = id;
    while (cursor !== null && !groups.has(cursor)) cursor = base.nodes.get(cursor)?.parentId ?? null;
    if (cursor === null) continue;
    groups.get(cursor)!.push(id);
    groupOf.set(id, cursor);
  }

  /** Re-added tops whose group is cancelled — theirs' state of that subtree is kept. */
  const cancelledTops = new Set<string>();
  /** Every ours `add` that is not emitted: each member of a cancelled group, and each dropped new node. */
  const droppedAdds = new Set<string>();

  /**
   * Is `id` itself, or an ancestor of it in base, a cancelled re-added top? Walks
   * `cancelledTops` only (never the general `droppedAdds`) — an id dropped for an unrelated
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
    if (parentId === null) return theirs.pages.some((p) => p.id === pageId) || survivingOursPages.has(pageId);
    if (oursAddPlacement.has(parentId)) return !droppedAdds.has(parentId);
    return theirs.nodes.has(parentId) && !isUnderCancelledTop(parentId);
  };

  const cancelGroup = (topId: string): void => {
    cancelledTops.add(topId);
    for (const member of groups.get(topId)!) droppedAdds.add(member);
  };

  // Seeds: theirs removed the top, or added/moved nodes into its base subtree; a new node
  // whose id theirs created too (an id collision — theirs has it, base does not).
  for (const topId of groups.keys()) if (t.removed.has(topId) || theirsAddedOrMovedInto(topId)) cancelGroup(topId);
  for (const id of oursAddPlacement.keys()) if (!groupOf.has(id) && theirs.nodes.has(id) && !base.nodes.has(id)) droppedAdds.add(id);

  // Fixpoint: a group with any member whose placement is dead is cancelled; a new node whose
  // placement is dead is dropped. Both sets only grow, so this terminates.
  for (let changed = true; changed; ) {
    changed = false;
    for (const [topId, members] of groups) {
      if (cancelledTops.has(topId)) continue;
      const placeable = members.every((id) => {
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
   * Resolve ours' `remove <topId>` (the subtree rooted at `topId` as it existed in `base`)
   * against what base→theirs did to the same ids. Pushes zero or more `removed` conflicts and
   * returns whether the remove op should still be applied on top of `theirs`.
   *
   * A re-added top (type change) only consumes the pre-scan's verdict: a cancelled group
   * drops the remove and reports exactly ONE conflict, for the top, resolved `theirs`; a
   * surviving group keeps it — conflict `ours` when theirs edited inside, since ours'
   * replacement overwrites those edits.
   *
   * A genuine removal:
   * - theirs removed the top already → the remove is dropped (nothing left to remove); any
   *   base descendant theirs kept alive elsewhere (an escapee) gets its own conflict resolved
   *   `theirs` — UNLESS ours also kept that same descendant alive elsewhere (it is ours' own
   *   escapee too, not uniquely theirs').
   * - theirs added or moved a node INTO the subtree → the remove is dropped, one conflict
   *   resolved `theirs`.
   * - theirs only set/text-edited (or moved-within) nodes already in the subtree → the remove
   *   is kept, one conflict resolved `ours`.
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
        for (const child of base.childOrder.get(`node:${current}`) ?? []) stack.push(child);
        if (current !== topId && theirs.nodes.has(current) && !ours.nodes.has(current)) pushRemovedConflict(current, 'theirs');
      }
      return false;
    }
    if (theirsAddedOrMovedInto(topId)) {
      pushRemovedConflict(topId, 'theirs');
      return false;
    }
    if (theirsTouchedSubtree(topId)) pushRemovedConflict(topId, 'ours');
    return true;
  }

  /**
   * Resolve ours' `remove <pageId>` against what base→theirs did to nodes rooted on that page.
   * Same three-outcome shape as `resolveNodeRemoval`: theirs' adds/moves onto the page drop
   * ours' remove (conflict `theirs`); theirs' edits alone keep it (conflict `ours`); theirs
   * removing the page already drops ours' remove silently — UNLESS a base node of that page
   * still exists in theirs (moved to another page), in which case that escapee survives and
   * is reported individually (conflict `theirs`, keyed by the escaped node's own id) — UNLESS
   * ours also kept that same node alive elsewhere, in which case it is ours' own escapee too
   * and gets no conflict (mirrors `resolveNodeRemoval`'s escapee exclusion).
   */
  function resolvePageRemoval(pageId: string): boolean {
    if (t.pagesRemoved.has(pageId)) {
      const stack = [...(base.childOrder.get(`page:${pageId}`) ?? [])];
      while (stack.length) {
        const current = stack.pop()!;
        for (const child of base.childOrder.get(`node:${current}`) ?? []) stack.push(child);
        if (theirs.nodes.has(current) && !ours.nodes.has(current)) conflicts.push({ kind: 'page', id: current, resolvedWith: 'theirs' });
      }
      return false;
    }
    let addedOrMovedIn = false;
    const theirsStack = [...(theirs.childOrder.get(`page:${pageId}`) ?? [])];
    while (theirsStack.length && !addedOrMovedIn) {
      const current = theirsStack.pop()!;
      for (const child of theirs.childOrder.get(`node:${current}`) ?? []) theirsStack.push(child);
      const wasHere = base.nodes.has(current) && base.nodes.get(current)!.pageId === pageId;
      if (!wasHere) addedOrMovedIn = true;
    }
    if (addedOrMovedIn) {
      conflicts.push({ kind: 'page', id: pageId, resolvedWith: 'theirs' });
      return false;
    }
    let touched = false;
    const baseStack = [...(base.childOrder.get(`page:${pageId}`) ?? [])];
    while (baseStack.length) {
      const current = baseStack.pop()!;
      for (const child of base.childOrder.get(`node:${current}`) ?? []) baseStack.push(child);
      if (t.setAttrs.has(current) || t.text.has(current) || t.moved.has(current)) touched = true;
    }
    if (touched) conflicts.push({ kind: 'page', id: pageId, resolvedWith: 'ours' });
    return true;
  }

  for (const op of oursOps) {
    switch (op.op) {
      case 'add': {
        const id = op.node.id;
        if (!droppedAdds.has(id)) { patch.push(op); break; }
        if (groupOf.has(id)) break; // the group's single conflict is reported at its top's `remove`
        if (theirs.nodes.has(id) && !base.nodes.has(id)) { conflicts.push({ kind: 'id-collision', id, resolvedWith: 'theirs' }); break; }
        const parentId = op.node.parentId;
        if (parentId !== null && oursAddPlacement.has(parentId) && droppedAdds.has(parentId)) break; // goes silently with its dropped parent
        pushRemovedConflict(id, 'theirs');
        break;
      }
      case 'remove': {
        if (resolveNodeRemoval(op.id)) patch.push(op);
        break;
      }
      case 'set': {
        if (t.removed.has(op.id)) { pushRemovedConflict(op.id, 'theirs'); break; }
        const theirKeys = t.setAttrs.get(op.id);
        if (!theirKeys) { patch.push(op); break; }
        const theirsNode = theirs.nodes.get(op.id);
        const attrs: Record<string, unknown> = {};
        const unset: string[] = [];
        for (const [key, value] of Object.entries(op.attrs)) {
          if (theirKeys.has(key)) {
            if (theirsNode && same(theirsNode.attrs[key], value)) continue; // Minor 6: identical result
            conflicts.push({ kind: 'attr', id: op.id, attr: key, resolvedWith: oursWins ? 'ours' : 'theirs' });
            if (!oursWins) continue;
          }
          attrs[key] = value;
        }
        for (const key of op.unset) {
          if (theirKeys.has(key)) {
            const stillPresent = theirsNode ? key in theirsNode.attrs : false;
            if (!stillPresent) continue; // Minor 6: theirs already doesn't have it either
            conflicts.push({ kind: 'attr', id: op.id, attr: key, resolvedWith: oursWins ? 'ours' : 'theirs' });
            if (!oursWins) continue;
          }
          unset.push(key);
        }
        if (Object.keys(attrs).length || unset.length) patch.push({ op: 'set', id: op.id, attrs: attrs as CrystalAttrs, unset });
        break;
      }
      case 'text': {
        if (t.removed.has(op.id)) { pushRemovedConflict(op.id, 'theirs'); break; }
        if (t.text.has(op.id)) {
          if (same(theirs.nodes.get(op.id)?.text ?? null, op.doc)) break; // Minor 6
          conflicts.push({ kind: 'text', id: op.id, resolvedWith: oursWins ? 'ours' : 'theirs' });
          if (!oursWins) break;
        }
        patch.push(op);
        break;
      }
      case 'move': {
        if (t.removed.has(op.id)) { pushRemovedConflict(op.id, 'theirs'); break; }
        if (!placementAlive(op.parentId, op.pageId)) { pushRemovedConflict(op.id, 'theirs'); break; }
        if (t.moved.has(op.id)) {
          const theirsNode = theirs.nodes.get(op.id);
          const samePlacement = theirsNode !== undefined && theirsNode.pageId === op.pageId && theirsNode.parentId === op.parentId;
          if (samePlacement) break; // Minor 6
          conflicts.push({ kind: 'move', id: op.id, resolvedWith: oursWins ? 'ours' : 'theirs' });
          if (!oursWins) break;
        }
        patch.push(op);
        break;
      }
      case 'reorder': {
        const key = parentKey(op.pageId, op.parentId);
        // A parent theirs removed, or one whose `add` is dropped (a cancelled group keeps theirs' state).
        if (op.parentId !== null && (t.removed.has(op.parentId) || droppedAdds.has(op.parentId))) break;
        if (t.reordered.has(key)) {
          if (same(theirs.childOrder.get(key) ?? [], op.order)) break; // Minor 6
          conflicts.push({ kind: 'reorder', id: op.parentId ?? op.pageId, resolvedWith: oursWins ? 'ours' : 'theirs' });
          if (!oursWins) break;
        }
        patch.push(op);
        break;
      }
      case 'token': {
        // A set theirs removed takes any per-token op targeting it down with it.
        if (t.tokenSetsRemoved.has(op.setId)) { conflicts.push({ kind: 'token', id: op.setId, resolvedWith: 'theirs' }); break; }
        const key = `${op.setId}/${op.action === 'set' ? op.token.path : op.path}`;
        if (t.tokens.has(key)) {
          const theirsSet = theirs.tokenSets.find((s) => s.id === op.setId);
          if (op.action === 'set') {
            const theirsToken = theirsSet?.tokens.find((tok) => tok.path === op.token.path);
            if (theirsToken && same(theirsToken, op.token)) break; // Minor 6: identical result
          } else {
            const stillPresent = theirsSet?.tokens.some((tok) => tok.path === op.path) ?? false;
            if (!stillPresent) break; // Minor 6: theirs already doesn't have it either
          }
          conflicts.push({ kind: 'token', id: key, resolvedWith: oursWins ? 'ours' : 'theirs' });
          if (!oursWins) break;
        }
        patch.push(op);
        break;
      }
      case 'tokenSet': {
        if (op.action === 'remove') {
          // Theirs set a token inside the set ours removes: ours' removal wins over theirs'
          // edit — the remove is KEPT (pushed), one conflict resolved 'ours'.
          const theirsSetTokenInside = [...t.tokens].some((key) => key.startsWith(`${op.id}/`));
          if (theirsSetTokenInside) { conflicts.push({ kind: 'token', id: op.id, resolvedWith: 'ours' }); patch.push(op); break; }
          if (t.tokenSetsRemoved.has(op.id)) break; // already gone on their side too
          if (t.tokenSets.has(op.id)) { conflicts.push({ kind: 'token', id: op.id, resolvedWith: oursWins ? 'ours' : 'theirs' }); if (!oursWins) break; }
          patch.push(op);
          break;
        }
        const id = op.action === 'add' ? op.set.id : op.action === 'reorder' ? TOKEN_SET_ORDER_KEY : op.id;
        // ours updates/reorders a set theirs removed → drop, conflict token/theirs.
        if (op.action !== 'add' && t.tokenSetsRemoved.has(id)) { conflicts.push({ kind: 'token', id, resolvedWith: 'theirs' }); break; }
        if (t.tokenSets.has(id)) {
          if (op.action === 'update') {
            const theirsSet = theirs.tokenSets.find((s) => s.id === id);
            const nameMatches = op.name === undefined || theirsSet?.name === op.name;
            const statusMatches = op.status === undefined || theirsSet?.status === op.status;
            if (theirsSet && nameMatches && statusMatches) break; // Minor 6: identical result
          }
          conflicts.push({ kind: 'token', id, resolvedWith: oursWins ? 'ours' : 'theirs' });
          if (!oursWins) break;
        }
        patch.push(op);
        break;
      }
      case 'themes': {
        if (t.themes) {
          if (same(theirs.themeGroups, op.groups)) break; // Minor 6
          conflicts.push({ kind: 'themes', resolvedWith: oursWins ? 'ours' : 'theirs' });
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
        if (t.pagesRemoved.has(op.id)) { conflicts.push({ kind: 'page', id: op.id, resolvedWith: 'theirs' }); break; }
        if (t.pages.has(op.id) || (op.action === 'add' && theirs.pages.some((p) => p.id === op.id))) {
          if (op.action === 'rename') {
            const theirsName = theirs.pages.find((p) => p.id === op.id)?.name;
            if (theirsName === op.name) break; // Minor 6: identical result
          }
          conflicts.push({ kind: 'page', id: op.id, resolvedWith: oursWins ? 'ours' : 'theirs' });
          if (!oursWins) break;
        }
        patch.push(op);
        break;
      }
      case 'baseFontSize': {
        if (t.baseFontSize) {
          if (theirs.baseFontSize === op.value) break; // Minor 6
          conflicts.push({ kind: 'baseFontSize', resolvedWith: oursWins ? 'ours' : 'theirs' });
          if (!oursWins) break;
        }
        patch.push(op);
        break;
      }
    }
  }
  return { patch, conflicts };
}
