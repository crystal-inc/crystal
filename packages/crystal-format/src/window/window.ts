import { childrenOf, parentKey } from '../model/document';
import type { CrystalDocument, CrystalNode } from '../model/types';
import { print, printSubtree } from '../text/print';

export interface WindowOptions {
  readonly pageId: string;
  readonly focusIds: readonly string[];
  /** Budget for the whole text, in characters (the caller converts from tokens). */
  readonly maxChars: number;
}
export interface WindowResult {
  readonly text: string;
  /** Nodes printed with their full subtree — the base an agent's `replace` may address. */
  readonly includedIds: ReadonlySet<string>;
  /** Nodes printed as a single self-closing line with a trailing "n children" comment. */
  readonly collapsedIds: ReadonlySet<string>;
}

function box(node: CrystalNode): { x: number; y: number; w: number; h: number } {
  const n = (v: unknown): number => (typeof v === 'number' ? v : 0);
  return { x: n(node.attrs.x), y: n(node.attrs.y), w: n(node.attrs.w), h: n(node.attrs.h) };
}

/** Axis-aligned gap between two sibling boxes; 0 when they overlap. */
function gap(a: CrystalNode, b: CrystalNode): number {
  const p = box(a);
  const q = box(b);
  const dx = Math.max(0, Math.max(p.x, q.x) - Math.min(p.x + p.w, q.x + q.w));
  const dy = Math.max(0, Math.max(p.y, q.y) - Math.min(p.y + p.h, q.y + q.h));
  return Math.hypot(dx, dy);
}

function subtreeIds(doc: CrystalDocument, id: string): string[] {
  const out: string[] = [];
  const stack = [id];
  while (stack.length) {
    const current = stack.pop()!;
    out.push(current);
    for (const child of childrenOf(doc, `node:${current}`)) stack.push(child);
  }
  return out;
}

export function window(doc: CrystalDocument, options: WindowOptions): WindowResult {
  const expanded = new Set<string>();
  const focus = options.focusIds.map((id) => doc.nodes.get(id)).filter((n): n is CrystalNode => n !== undefined && n.pageId === options.pageId);

  // 1. focus subtrees + ancestors
  for (const node of focus) {
    for (const id of subtreeIds(doc, node.id)) expanded.add(id);
    let cursor = node.parentId;
    while (cursor !== null) {
      expanded.add(cursor);
      cursor = doc.nodes.get(cursor)?.parentId ?? null;
    }
  }

  // 2. candidate siblings of the focus nodes and of their ancestors, nearest first
  const candidates: { id: string; distance: number }[] = [];
  const seen = new Set<string>();
  for (const node of focus) {
    let current: CrystalNode | undefined = node;
    while (current) {
      for (const siblingId of childrenOf(doc, parentKey(current.pageId, current.parentId))) {
        if (expanded.has(siblingId) || seen.has(siblingId)) continue;
        seen.add(siblingId);
        candidates.push({ id: siblingId, distance: gap(current, doc.nodes.get(siblingId)!) });
      }
      current = current.parentId === null ? undefined : doc.nodes.get(current.parentId);
    }
  }
  candidates.sort((a, b) => a.distance - b.distance);

  const collapse = (node: CrystalNode): boolean => !expanded.has(node.id);
  const componentPages = (): string[] => {
    const pages = [options.pageId];
    for (const id of expanded) {
      const node = doc.nodes.get(id);
      const setId = node && typeof node.attrs.ofSet === 'string' ? node.attrs.ofSet : null;
      const set = setId === null ? undefined : doc.nodes.get(setId);
      if (set && !pages.includes(set.pageId)) pages.push(set.pageId);
    }
    return pages;
  };
  const render = (): string => print(doc, { pageIds: componentPages(), collapse });
  // 3. component sets referenced by expanded instances are expanded wherever they live
  const expandReferencedSets = (): void => {
    for (const id of [...expanded]) {
      const node = doc.nodes.get(id);
      const setId = node && typeof node.attrs.ofSet === 'string' ? node.attrs.ofSet : null;
      if (setId !== null && doc.nodes.has(setId)) for (const member of subtreeIds(doc, setId)) expanded.add(member);
    }
  };
  expandReferencedSets();

  // 4. grow by candidates while the budget holds
  let text = render();
  for (const candidate of candidates) {
    const cost = printSubtree(doc, candidate.id, '      ').length;
    if (text.length + cost > options.maxChars) break;
    for (const id of subtreeIds(doc, candidate.id)) expanded.add(id);
    expandReferencedSets();
    text = render();
    if (text.length > options.maxChars) {
      for (const id of subtreeIds(doc, candidate.id)) expanded.delete(id);
      text = render();
      break;
    }
  }

  const collapsedIds = new Set<string>();
  for (const pageId of componentPages()) {
    const visit = (key: string): void => {
      for (const id of childrenOf(doc, key)) {
        if (expanded.has(id)) visit(`node:${id}`);
        else collapsedIds.add(id);
      }
    };
    visit(parentKey(pageId, null));
  }
  return { text, includedIds: expanded, collapsedIds };
}
