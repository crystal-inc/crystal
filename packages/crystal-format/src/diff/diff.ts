import { sameDocumentJson as same } from '../model/canonical';
import {
  childrenOf,
  documentPrograms,
  nodesInDocumentOrder,
  parentKey,
} from '../model/document';
import type { CrystalDocument, CrystalNode } from '../model/types';
import { applyPatchToModel } from './applyToModel';
import type { CrystalPatch, CrystalPatchOp } from './patch';

export function diff(a: CrystalDocument, b: CrystalDocument): CrystalPatch {
  const ops: CrystalPatchOp[] = [];

  if (a.baseFontSize !== b.baseFontSize)
    ops.push({ op: 'baseFontSize', value: b.baseFontSize });

  // ── tokens ──
  const aSets = new Map(a.tokenSets.map((s) => [s.id, s]));
  const bSets = new Map(b.tokenSets.map((s) => [s.id, s]));
  for (const set of a.tokenSets)
    if (!bSets.has(set.id))
      ops.push({ op: 'tokenSet', action: 'remove', id: set.id });
  b.tokenSets.forEach((set, index) => {
    const before = aSets.get(set.id);
    if (!before) {
      ops.push({ op: 'tokenSet', action: 'add', set, index });
      return;
    }
    if (before.name !== set.name || before.status !== set.status) {
      ops.push({
        op: 'tokenSet',
        action: 'update',
        id: set.id,
        ...(before.name !== set.name ? { name: set.name } : {}),
        ...(before.status !== set.status ? { status: set.status } : {}),
      });
    }
  });
  // A set present on both sides keeps its relative order: compare each side's order of the
  // COMMON ids only, so an add/remove elsewhere never looks like a reorder of what's left.
  const aCommonOrder = a.tokenSets
    .map((s) => s.id)
    .filter((id) => bSets.has(id));
  const bCommonOrder = b.tokenSets
    .map((s) => s.id)
    .filter((id) => aSets.has(id));
  if (!same(aCommonOrder, bCommonOrder))
    ops.push({
      op: 'tokenSet',
      action: 'reorder',
      order: b.tokenSets.map((s) => s.id),
    });
  b.tokenSets.forEach((set) => {
    const before = aSets.get(set.id);
    if (!before) return; // a brand-new set's tokens travel wholesale on its `add`
    const beforeTokens = new Map(before.tokens.map((t) => [t.path, t]));
    const afterTokens = new Map(set.tokens.map((t) => [t.path, t]));
    for (const token of before.tokens)
      if (!afterTokens.has(token.path))
        ops.push({
          op: 'token',
          action: 'remove',
          setId: set.id,
          path: token.path,
        });
    for (const token of set.tokens) {
      const previous = beforeTokens.get(token.path);
      if (previous === undefined || !same(previous, token))
        ops.push({ op: 'token', action: 'set', setId: set.id, token });
    }
  });
  if (!same(a.themeGroups, b.themeGroups))
    ops.push({ op: 'themes', groups: b.themeGroups });

  // ── programs (removes, then adds/updates, each in id order) ──
  const aPrograms = documentPrograms(a);
  const bPrograms = documentPrograms(b);
  for (const id of [...aPrograms.keys()].sort())
    if (!bPrograms.has(id)) ops.push({ op: 'program', action: 'remove', id });
  for (const id of [...bPrograms.keys()].sort()) {
    const definition = bPrograms.get(id)!;
    const before = aPrograms.get(id);
    if (!before) ops.push({ op: 'program', action: 'add', id, definition });
    else if (!same(before, definition))
      ops.push({ op: 'program', action: 'update', id, definition });
  }

  // ── pages (adds + renames now, removes last) ──
  const aPages = new Map(a.pages.map((p) => [p.id, p]));
  const bPages = new Map(b.pages.map((p) => [p.id, p]));
  b.pages.forEach((page, index) => {
    const before = aPages.get(page.id);
    if (!before)
      ops.push({
        op: 'page',
        action: 'add',
        id: page.id,
        name: page.name,
        index,
        ...(page.role ? { role: page.role } : {}),
      });
    else if (before.name !== page.name)
      ops.push({ op: 'page', action: 'rename', id: page.id, name: page.name });
  });

  // ── nodes ──
  const typeChanged = (id: string): boolean =>
    a.nodes.has(id) &&
    b.nodes.has(id) &&
    a.nodes.get(id)!.type !== b.nodes.get(id)!.type;
  const aParentOf = (id: string): string | null =>
    a.nodes.get(id)?.parentId ?? null;

  // A "re-added top" is a node whose OWN type changed: remove+add of its whole original
  // subtree. When one re-added top sits inside another (nested type changes), only the
  // OUTERMOST gets an explicit remove: the outer one's cascade, running before anything else,
  // unconditionally destroys the inner one's old copy too.
  const underIdSet = (
    id: string,
    set: ReadonlySet<string>,
    parentOf: (id: string) => string | null,
  ): boolean => {
    let cursor = parentOf(id);
    while (cursor !== null) {
      if (set.has(cursor)) return true;
      cursor = parentOf(cursor);
    }
    return false;
  };
  const reAddedTopIdsRaw = new Set<string>();
  for (const id of a.nodes.keys())
    if (typeChanged(id)) reAddedTopIdsRaw.add(id);
  const reAddedTopIds = new Set<string>();
  for (const id of reAddedTopIdsRaw)
    if (!underIdSet(id, reAddedTopIdsRaw, aParentOf)) reAddedTopIds.add(id);
  // Step 4: removes of re-added tops.
  for (const id of reAddedTopIds) ops.push({ op: 'remove', id });

  // `reAdded(id)`: must `id` be recreated fresh (an `add`) rather than moved? True only when
  // its OWN type changed (it IS a re-added top), or when its ORIGINAL (`a`-side) ancestor
  // chain passes through a re-added top. The second case covers BOTH a descendant that stays
  // under the re-typed node (its `a`-side parent IS that top) and one that escapes it in `b`
  // (its `a`-side parent still was): either way its old copy was unconditionally destroyed
  // by the outer node's step-4 cascade before anything could move it, so it can only be
  // reached by a fresh `add`.
  //
  // This is deliberately NOT "the node's `b`-side parent is re-added": a node from OUTSIDE
  // any re-added subtree in `a` that gets moved to become a child of a re-added node in `b`
  // survives step 4 untouched (its old copy is never destroyed) so it needs a plain `move`,
  // not an `add` racing a stale id that `applyPatchToModel`'s `add` silently no-ops against.
  const reAddedMemo = new Map<string, boolean>();
  const reAdded = (id: string): boolean => {
    const cached = reAddedMemo.get(id);
    if (cached !== undefined) return cached;
    const value =
      reAddedTopIds.has(id) ||
      (a.nodes.has(id) && underIdSet(id, reAddedTopIds, aParentOf));
    reAddedMemo.set(id, value);
    return value;
  };

  // Step 5: placement, in pre-order of `b`. A child's parent already exists (freshly added or
  // already moved) and already sits on its final page by the time the child is placed, and a
  // node escaping a subtree that step 6 is about to remove is relocated here, first.
  const bOrder = nodesInDocumentOrder(b);
  const pushSet = (before: CrystalNode, node: CrystalNode): void => {
    const attrs: Record<string, unknown> = {};
    const unset: string[] = [];
    for (const [key, value] of Object.entries(node.attrs))
      if (!(key in before.attrs) || !same(before.attrs[key], value))
        attrs[key] = value;
    for (const key of Object.keys(before.attrs))
      if (!(key in node.attrs)) unset.push(key);
    if (Object.keys(attrs).length || unset.length)
      ops.push({
        op: 'set',
        id: node.id,
        attrs: attrs as CrystalNode['attrs'],
        unset,
      });
  };
  // An Instance holds no children of its own, so one that becomes a plain frame is
  // rewritten before placement: the children step 5 puts under it need the frame.
  // Every other `set` waits until after placement and removal, so a frame that
  // becomes an Instance has already lost its children.
  for (const node of bOrder) {
    const before = a.nodes.get(node.id);
    if (before && !reAdded(node.id) && shedsInstance(before, node))
      pushSet(before, node);
  }
  for (const node of bOrder) {
    const before = a.nodes.get(node.id);
    if (!before || reAdded(node.id)) {
      ops.push({
        op: 'add',
        node,
        index: childrenOf(b, parentKey(node.pageId, node.parentId)).indexOf(
          node.id,
        ),
      });
      continue;
    }
    const parentChanged = before.parentId !== node.parentId;
    // A non-root node whose parent id is unchanged never needs its own move even when its
    // page differs from `before`. That difference is the parent's own cross-page move, and
    // `applyPatchToModel`'s restamp already carries the whole subtree to the new page.
    const rootPageChanged =
      node.parentId === null && before.pageId !== node.pageId;
    if (parentChanged || rootPageChanged) {
      ops.push({
        op: 'move',
        id: node.id,
        pageId: node.pageId,
        parentId: node.parentId,
        index: childrenOf(b, parentKey(node.pageId, node.parentId)).indexOf(
          node.id,
        ),
      });
    }
  }

  // Step 6: removes of gone tops. A node under a re-added top is already gone (step 4's
  // unconditional cascade). A node under a "gone" ancestor that itself SURVIVES in `b` (moved
  // away in step 5, above) is not covered by that ancestor's cascade: the surviving ancestor
  // severs it, so such a node needs its own entry.
  const goneTopIds = new Set<string>();
  const underGoneTop = (id: string): boolean => {
    let cursor = aParentOf(id);
    while (cursor !== null) {
      if (goneTopIds.has(cursor)) return true;
      if (b.nodes.has(cursor)) return false;
      cursor = aParentOf(cursor);
    }
    return false;
  };
  for (const node of nodesInDocumentOrder(a)) {
    if (underIdSet(node.id, reAddedTopIds, aParentOf)) continue;
    if (b.nodes.has(node.id)) continue;
    if (underGoneTop(node.id)) continue;
    const pageGone = node.parentId === null && !bPages.has(node.pageId);
    goneTopIds.add(node.id); // covers descendants via `underGoneTop`, whether or not an op is pushed below
    if (pageGone) continue; // deferred to the page-remove cascade (last); no separate op
    ops.push({ op: 'remove', id: node.id });
  }

  // Reorders: whatever the structural ops above do not already produce.
  const simulated = applyPatchToModel(a, ops);
  for (const [key, order] of b.childOrder) {
    if (order.length === 0) continue;
    if (!same(childrenOf(simulated, key), order)) {
      const [kind, id] = [
        key.slice(0, key.indexOf(':')),
        key.slice(key.indexOf(':') + 1),
      ];
      const pageId = kind === 'page' ? id : b.nodes.get(id)!.pageId;
      ops.push({
        op: 'reorder',
        pageId,
        parentId: kind === 'page' ? null : id,
        order,
      });
    }
  }
  for (const node of bOrder) {
    const before = a.nodes.get(node.id);
    if (!before || reAdded(node.id)) continue;
    if (!shedsInstance(before, node)) pushSet(before, node);
    if (
      node.type === 'text' &&
      node.text &&
      (before.text === null || !same(before.text, node.text))
    )
      ops.push({ op: 'text', id: node.id, doc: node.text });
  }
  for (const page of a.pages)
    if (!bPages.has(page.id))
      ops.push({ op: 'page', action: 'remove', id: page.id });
  return ops;
}

/** Whether `node` is the Instance `before` stopped being: no `of` / `ofSet` left. */
function shedsInstance(before: CrystalNode, node: CrystalNode): boolean {
  const instance = (n: CrystalNode) =>
    n.attrs.of !== undefined || n.attrs.ofSet !== undefined;
  return instance(before) && !instance(node);
}
