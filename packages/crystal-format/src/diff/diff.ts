import { canonicalJsonStringify } from '@repo/shared';
import { childrenOf, parentKey } from '../model/document';
import type { CrystalDocument, CrystalNode } from '../model/types';
import { applyPatchToModel } from './applyToModel';
import type { CrystalPatch, CrystalPatchOp } from './patch';

const same = (a: unknown, b: unknown): boolean => canonicalJsonStringify(a) === canonicalJsonStringify(b);

function preorder(doc: CrystalDocument): CrystalNode[] {
  const out: CrystalNode[] = [];
  const visit = (key: string): void => {
    for (const id of childrenOf(doc, key)) {
      const node = doc.nodes.get(id);
      if (!node) continue;
      out.push(node);
      visit(parentKey(node.pageId, node.id));
    }
  };
  for (const page of doc.pages) visit(parentKey(page.id, null));
  return out;
}

export function diff(a: CrystalDocument, b: CrystalDocument): CrystalPatch {
  const ops: CrystalPatchOp[] = [];

  if (a.baseFontSize !== b.baseFontSize) ops.push({ op: 'baseFontSize', value: b.baseFontSize });

  // ── tokens ──
  const aSets = new Map(a.tokenSets.map((s) => [s.id, s]));
  const bSets = new Map(b.tokenSets.map((s) => [s.id, s]));
  for (const set of a.tokenSets) if (!bSets.has(set.id)) ops.push({ op: 'tokenSet', action: 'remove', id: set.id });
  b.tokenSets.forEach((set, index) => {
    const before = aSets.get(set.id);
    if (!before) {
      ops.push({ op: 'tokenSet', action: 'add', set, index });
      return;
    }
    if (before.name !== set.name || before.status !== set.status) {
      ops.push({ op: 'tokenSet', action: 'update', id: set.id, ...(before.name !== set.name ? { name: set.name } : {}), ...(before.status !== set.status ? { status: set.status } : {}) });
    }
    const beforeTokens = new Map(before.tokens.map((t) => [t.path, t]));
    const afterTokens = new Map(set.tokens.map((t) => [t.path, t]));
    for (const token of before.tokens) if (!afterTokens.has(token.path)) ops.push({ op: 'token', action: 'remove', setId: set.id, path: token.path });
    for (const token of set.tokens) {
      const previous = beforeTokens.get(token.path);
      if (previous === undefined || !same(previous, token)) ops.push({ op: 'token', action: 'set', setId: set.id, token });
    }
  });
  if (!same(a.themeGroups, b.themeGroups)) ops.push({ op: 'themes', groups: b.themeGroups });

  // ── pages (adds + renames now, removes last) ──
  const aPages = new Map(a.pages.map((p) => [p.id, p]));
  const bPages = new Map(b.pages.map((p) => [p.id, p]));
  b.pages.forEach((page, index) => {
    const before = aPages.get(page.id);
    if (!before) ops.push({ op: 'page', action: 'add', id: page.id, name: page.name, index });
    else if (before.name !== page.name) ops.push({ op: 'page', action: 'rename', id: page.id, name: page.name });
  });

  // ── nodes ──
  const typeChanged = (id: string): boolean => a.nodes.has(id) && b.nodes.has(id) && a.nodes.get(id)!.type !== b.nodes.get(id)!.type;
  // A type change is remove + add of the WHOLE subtree, so every descendant (in b) is re-added too.
  const reAddedMemo = new Map<string, boolean>();
  const reAdded = (id: string): boolean => {
    const cached = reAddedMemo.get(id);
    if (cached !== undefined) return cached;
    const node = b.nodes.get(id);
    const value = node !== undefined && (typeChanged(id) || (node.parentId !== null && reAdded(node.parentId)));
    reAddedMemo.set(id, value);
    return value;
  };
  const gone = (id: string): boolean => !b.nodes.has(id) || reAdded(id) || !bPages.has(b.nodes.get(id)!.pageId);
  // Pass 1: the exact ids that get an explicit `remove` op — the top of each subtree that
  // naturally disappears (its own or an ancestor's absence in `b`), skipping ids already
  // covered by an ancestor's remove or by their whole page vanishing (the page-remove op
  // cascades over them instead).
  const removedIds = new Set<string>();
  for (const node of a.nodes.values()) {
    if (!gone(node.id)) continue;
    const parentGone = node.parentId !== null && a.nodes.has(node.parentId) && gone(node.parentId);
    const pageGone = node.parentId === null && !bPages.has(node.pageId);
    if (!parentGone && !pageGone) removedIds.add(node.id);
  }
  // Not memoized: pass 2 below grows `removedIds` while this is in use, so every call must
  // see the CURRENT membership rather than a cached one.
  const underRemovedAncestor = (id: string): boolean => {
    let cursor = a.nodes.get(id)?.parentId ?? null;
    while (cursor !== null) {
      if (removedIds.has(cursor)) return true;
      cursor = a.nodes.get(cursor)?.parentId ?? null;
    }
    return false;
  };
  // A node whose id must be re-added (type change, or escaping/being carried out from under a
  // removed ancestor) needs its OLD copy actually gone before the `add` step runs. `move` can't
  // reach it either — same reason.
  const mustReAdd = (id: string): boolean => reAdded(id) || (a.nodes.has(id) && underRemovedAncestor(id));
  // Pass 2: `applyPatchToModel` runs node removes before adds, but page removes LAST — so a
  // node whose only removal path pass 1 found was its own page vanishing (not covered by any
  // node-level remove) is still occupying its id when the matching `add` runs, and the add
  // silently no-ops against the stale copy. Walk `a` top-down (preorder) so that once an
  // ancestor is added here, `underRemovedAncestor` already reports its descendants as covered
  // by the time they are visited, and only a genuinely uncovered id gets its own entry.
  for (const node of preorder(a)) {
    if (mustReAdd(node.id) && !removedIds.has(node.id) && !underRemovedAncestor(node.id)) removedIds.add(node.id);
  }
  for (const id of removedIds) ops.push({ op: 'remove', id });
  const bOrder = preorder(b);
  for (const node of bOrder) {
    if (a.nodes.has(node.id) && !mustReAdd(node.id)) continue;
    ops.push({ op: 'add', node, index: childrenOf(b, parentKey(node.pageId, node.parentId)).indexOf(node.id) });
  }
  for (const node of bOrder) {
    const before = a.nodes.get(node.id);
    if (!before || mustReAdd(node.id)) continue;
    if (before.parentId !== node.parentId || before.pageId !== node.pageId) {
      ops.push({ op: 'move', id: node.id, pageId: node.pageId, parentId: node.parentId, index: childrenOf(b, parentKey(node.pageId, node.parentId)).indexOf(node.id) });
    }
  }
  // Reorders: whatever the structural ops above do not already produce.
  const simulated = applyPatchToModel(a, ops);
  for (const [key, order] of b.childOrder) {
    if (order.length === 0) continue;
    if (!same(childrenOf(simulated, key), order)) {
      const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
      const pageId = kind === 'page' ? id : b.nodes.get(id)!.pageId;
      ops.push({ op: 'reorder', pageId, parentId: kind === 'page' ? null : id, order });
    }
  }
  for (const node of bOrder) {
    const before = a.nodes.get(node.id);
    if (!before || mustReAdd(node.id)) continue;
    const attrs: Record<string, unknown> = {};
    const unset: string[] = [];
    for (const [key, value] of Object.entries(node.attrs)) if (!(key in before.attrs) || !same(before.attrs[key], value)) attrs[key] = value;
    for (const key of Object.keys(before.attrs)) if (!(key in node.attrs)) unset.push(key);
    if (Object.keys(attrs).length || unset.length) ops.push({ op: 'set', id: node.id, attrs: attrs as CrystalNode['attrs'], unset });
    if (node.type === 'text' && node.text && (before.text === null || !same(before.text, node.text))) ops.push({ op: 'text', id: node.id, doc: node.text });
  }
  for (const page of a.pages) if (!bPages.has(page.id)) ops.push({ op: 'page', action: 'remove', id: page.id });
  return ops;
}
