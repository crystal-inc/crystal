import { canonicalJsonStringify } from '@repo/shared';
import type { CrystalDocument, CrystalNode, ParentKey } from './types';

export function parentKey(pageId: string, parentId: string | null): ParentKey {
  return parentId === null ? `page:${pageId}` : `node:${parentId}`;
}

export function nodeParentKey(node: CrystalNode): ParentKey {
  return parentKey(node.pageId, node.parentId);
}

export function childrenOf(doc: CrystalDocument, key: ParentKey): readonly string[] {
  return doc.childOrder.get(key) ?? [];
}

export function emptyDocument(): CrystalDocument {
  return {
    version: 1,
    baseFontSize: 16,
    tokenSets: [],
    themeGroups: [],
    pages: [],
    nodes: new Map(),
    childOrder: new Map(),
  };
}

/** Returns a new document with `node` inserted at `index` (default: appended) among its siblings. */
export function withNode(doc: CrystalDocument, node: CrystalNode, index?: number): CrystalDocument {
  const nodes = new Map(doc.nodes);
  nodes.set(node.id, node);
  const key = nodeParentKey(node);
  const siblings = [...childrenOf(doc, key)].filter((id) => id !== node.id);
  const at = index === undefined ? siblings.length : Math.max(0, Math.min(index, siblings.length));
  siblings.splice(at, 0, node.id);
  const childOrder = new Map(doc.childOrder);
  childOrder.set(key, siblings);
  return { ...doc, nodes, childOrder };
}

/** Returns a new document without `id` and its whole subtree. */
export function withoutNode(doc: CrystalDocument, id: string): CrystalDocument {
  const node = doc.nodes.get(id);
  if (!node) return doc;
  const nodes = new Map(doc.nodes);
  const childOrder = new Map(doc.childOrder);
  const stack = [id];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const child of childOrder.get(`node:${current}`) ?? []) stack.push(child);
    childOrder.delete(`node:${current}`);
    nodes.delete(current);
  }
  const key = nodeParentKey(node);
  const remainingSiblings = childrenOf(doc, key).filter((sibling) => sibling !== id);
  if (remainingSiblings.length === 0) childOrder.delete(key);
  else childOrder.set(key, remainingSiblings);
  return { ...doc, nodes, childOrder };
}

/**
 * Canonical string of the whole document — Map order is irrelevant, sibling order is not.
 * An empty `childOrder` entry is ignored: it carries no information `childrenOf` doesn't
 * already give as `[]` for an absent key, and a mutator that leaves one behind (or one that
 * deletes the key instead) must fingerprint identically either way.
 */
export function documentFingerprint(doc: CrystalDocument): string {
  const nodes = [...doc.nodes.keys()].sort().map((id) => doc.nodes.get(id)!);
  const childOrder = [...doc.childOrder.entries()]
    .filter(([, ids]) => ids.length > 0)
    .sort(([keyA], [keyB]) => (keyA < keyB ? -1 : keyA > keyB ? 1 : 0))
    .map(([key, ids]) => [key, ids]);
  return canonicalJsonStringify({
    version: doc.version,
    baseFontSize: doc.baseFontSize,
    tokenSets: doc.tokenSets,
    themeGroups: doc.themeGroups,
    pages: doc.pages,
    nodes,
    childOrder,
  });
}

export function documentEquals(a: CrystalDocument, b: CrystalDocument): boolean {
  return documentFingerprint(a) === documentFingerprint(b);
}
