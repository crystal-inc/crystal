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
        else tokenSets.add(op.id);
        break;
      case 'page': (op.action === 'remove' ? pagesRemoved : pages).add(op.id); break;
      case 'themes': themes = true; break;
      case 'baseFontSize': baseFontSize = true; break;
      default: break;
    }
  }
  return { removed, setAttrs, text, moved, reordered, tokens, tokenSets, pages, pagesRemoved, themes, baseFontSize };
}

/**
 * The patch that, applied to `theirs`, brings in every change from base→ours that does not
 * lose to base→theirs. Each op from `ours`' patch (base→ours) is checked against what
 * base→theirs already did to the same node/attribute/list and either kept, merged, dropped,
 * or resolved by `policy.sameAttr` — reporting a `MergeConflict` for every case the two sides
 * disagreed on, whichever way it was resolved.
 */
export function merge3(base: CrystalDocument, ours: CrystalDocument, theirs: CrystalDocument, policy: MergePolicy): MergeResult {
  const oursOps = diff(base, ours);
  const theirsOps = diff(base, theirs);
  const t = indexTheirs(base, theirs, theirsOps);
  const conflicts: MergeConflict[] = [];
  const patch: CrystalPatchOp[] = [];
  const oursWins = policy.sameAttr === 'ours';
  const droppedAdds = new Set<string>();
  const oursAdded = new Set<string>(oursOps.flatMap((op) => (op.op === 'add' ? [op.node.id] : [])));

  /** Does theirs still have a place for a node whose parent is `parentId`? */
  const parentAlive = (parentId: string | null, pageId: string): boolean =>
    parentId === null ? theirs.pages.some((p) => p.id === pageId) || ours.pages.some((p) => p.id === pageId) : theirs.nodes.has(parentId) || (oursAdded.has(parentId) && !droppedAdds.has(parentId));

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

  for (const op of oursOps) {
    switch (op.op) {
      case 'add': {
        if (theirs.nodes.has(op.node.id)) { conflicts.push({ kind: 'id-collision', id: op.node.id, resolvedWith: 'theirs' }); droppedAdds.add(op.node.id); break; }
        if (op.node.parentId !== null && droppedAdds.has(op.node.parentId)) { droppedAdds.add(op.node.id); break; }
        if (!parentAlive(op.node.parentId, op.node.pageId)) { conflicts.push({ kind: 'removed', id: op.node.id, resolvedWith: 'theirs' }); droppedAdds.add(op.node.id); break; }
        patch.push(op);
        break;
      }
      case 'remove': {
        if (t.removed.has(op.id)) break; // already gone on their side
        if (theirsTouchedSubtree(op.id)) conflicts.push({ kind: 'removed', id: op.id, resolvedWith: 'ours' });
        patch.push(op);
        break;
      }
      case 'set': {
        if (t.removed.has(op.id)) { conflicts.push({ kind: 'removed', id: op.id, resolvedWith: 'theirs' }); break; }
        const theirKeys = t.setAttrs.get(op.id);
        if (!theirKeys) { patch.push(op); break; }
        const attrs: Record<string, unknown> = {};
        const unset: string[] = [];
        for (const [key, value] of Object.entries(op.attrs)) {
          if (theirKeys.has(key)) { conflicts.push({ kind: 'attr', id: op.id, attr: key, resolvedWith: oursWins ? 'ours' : 'theirs' }); if (!oursWins) continue; }
          attrs[key] = value;
        }
        for (const key of op.unset) {
          if (theirKeys.has(key)) { conflicts.push({ kind: 'attr', id: op.id, attr: key, resolvedWith: oursWins ? 'ours' : 'theirs' }); if (!oursWins) continue; }
          unset.push(key);
        }
        if (Object.keys(attrs).length || unset.length) patch.push({ op: 'set', id: op.id, attrs: attrs as CrystalAttrs, unset });
        break;
      }
      case 'text': {
        if (t.removed.has(op.id)) { conflicts.push({ kind: 'removed', id: op.id, resolvedWith: 'theirs' }); break; }
        if (t.text.has(op.id)) { conflicts.push({ kind: 'text', id: op.id, resolvedWith: oursWins ? 'ours' : 'theirs' }); if (!oursWins) break; }
        patch.push(op);
        break;
      }
      case 'move': {
        if (t.removed.has(op.id)) { conflicts.push({ kind: 'removed', id: op.id, resolvedWith: 'theirs' }); break; }
        if (!parentAlive(op.parentId, op.pageId)) { conflicts.push({ kind: 'removed', id: op.id, resolvedWith: 'theirs' }); break; }
        if (t.moved.has(op.id)) { conflicts.push({ kind: 'move', id: op.id, resolvedWith: oursWins ? 'ours' : 'theirs' }); if (!oursWins) break; }
        patch.push(op);
        break;
      }
      case 'reorder': {
        const key = parentKey(op.pageId, op.parentId);
        if (op.parentId !== null && t.removed.has(op.parentId)) break;
        if (t.reordered.has(key)) { conflicts.push({ kind: 'reorder', id: op.parentId ?? op.pageId, resolvedWith: oursWins ? 'ours' : 'theirs' }); if (!oursWins) break; }
        patch.push(op);
        break;
      }
      case 'token': {
        const key = `${op.setId}/${op.action === 'set' ? op.token.path : op.path}`;
        if (t.tokens.has(key)) { conflicts.push({ kind: 'token', id: key, resolvedWith: oursWins ? 'ours' : 'theirs' }); if (!oursWins) break; }
        patch.push(op);
        break;
      }
      case 'tokenSet': {
        const id = op.action === 'add' ? op.set.id : op.action === 'reorder' ? TOKEN_SET_ORDER_KEY : op.id;
        if (t.tokenSets.has(id)) { conflicts.push({ kind: 'token', id, resolvedWith: oursWins ? 'ours' : 'theirs' }); if (!oursWins) break; }
        patch.push(op);
        break;
      }
      case 'themes': {
        if (t.themes) { conflicts.push({ kind: 'themes', resolvedWith: oursWins ? 'ours' : 'theirs' }); if (!oursWins) break; }
        patch.push(op);
        break;
      }
      case 'page': {
        if (t.pagesRemoved.has(op.id) && op.action !== 'add') break;
        if (t.pages.has(op.id) || (op.action === 'add' && theirs.pages.some((p) => p.id === op.id))) { conflicts.push({ kind: 'page', id: op.id, resolvedWith: oursWins ? 'ours' : 'theirs' }); if (!oursWins) break; }
        patch.push(op);
        break;
      }
      case 'baseFontSize': {
        if (t.baseFontSize) { conflicts.push({ kind: 'baseFontSize', resolvedWith: oursWins ? 'ours' : 'theirs' }); if (!oursWins) break; }
        patch.push(op);
        break;
      }
    }
  }
  return { patch, conflicts };
}
