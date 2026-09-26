import { childrenOf, parentKey } from '../model/document';
import type { CrystalDocument, CrystalNode, CrystalPage } from '../model/types';
import { print, printSubtree } from '../text/print';
import { printAttrValue } from '../text/values';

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

/** How many parents up to the page root — used to reproduce `print`'s own indent scheme
 * (`'    '` for a page root, two more spaces per level down) without rendering the page. */
function depthOf(doc: CrystalDocument, node: CrystalNode): number {
  let depth = 0;
  let cursor = node.parentId;
  while (cursor !== null) {
    depth += 1;
    cursor = doc.nodes.get(cursor)?.parentId ?? null;
  }
  return depth;
}

function indentFor(doc: CrystalDocument, node: CrystalNode): string {
  return `    ${'  '.repeat(depthOf(doc, node))}`;
}

/** The exact overhead of the `<Page>` open/close wrapper alone — not the cost of any
 * sibling root the page happens to already carry, which stays collapsed either way. */
function pageWrapperAllowance(page: CrystalPage): number {
  const head = `  <Page id=${printAttrValue(page.id)} name=${printAttrValue(page.name)}`;
  return `${head}>\n`.length + '  </Page>\n'.length;
}

/** `node.attrs.ofSet`, narrowed, or `null` when the node isn't an instance (or the id is unknown). */
function ofSetOf(doc: CrystalDocument, id: string): string | null {
  const node = doc.nodes.get(id);
  return node && typeof node.attrs.ofSet === 'string' ? node.attrs.ofSet : null;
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

  // Pages currently committed to the printed set: the focus page first, then every
  // referenced component-set page in first-reference order.
  const pages: string[] = [options.pageId];
  const pageSeen = new Set<string>([options.pageId]);
  const addPage = (pageId: string): void => {
    if (!pageSeen.has(pageId)) {
      pageSeen.add(pageId);
      pages.push(pageId);
    }
  };

  /** Commits `setId`'s whole subtree (a component set is expanded all-or-nothing) and
   * registers its page. Only called once a caller has already decided to afford it. */
  const commitSet = (setId: string): void => {
    for (const member of subtreeIds(doc, setId)) expanded.add(member);
    const set = doc.nodes.get(setId);
    if (set) addPage(set.pageId);
  };

  // 2. component sets already referenced by the mandatory (focus + ancestors) expansion —
  // always paid for, regardless of budget, same as the focus subtree itself.
  for (const id of [...expanded]) {
    const setId = ofSetOf(doc, id);
    if (setId !== null && doc.nodes.has(setId) && !expanded.has(setId)) commitSet(setId);
  }

  // 3. candidate siblings of the focus nodes and of their ancestors, nearest first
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

  // The mandatory render is the only render before the loop, and it seeds `used` — every
  // later admission decision is pure arithmetic against locally computed marginal costs,
  // never another full-document render.
  let used = print(doc, { pageIds: pages, collapse }).length;

  // 4. grow by candidates, nearest first. A candidate that doesn't fit is skipped — not a
  // stop condition — so a farther, cheaper candidate still gets its chance.
  for (const candidate of candidates) {
    const node = doc.nodes.get(candidate.id);
    if (!node) continue;
    const indent = indentFor(doc, node);
    // A candidate's own subtree is admitted whole (every descendant expanded), so its
    // "after" length never needs to consult the outer `expanded` set.
    const expandedLength = printSubtree(doc, candidate.id, indent, { collapse: () => false }).length;
    const collapsedLength = printSubtree(doc, candidate.id, indent, { collapse: () => true }).length;
    let marginal = expandedLength - collapsedLength;

    const newSetIds: string[] = [];
    const newPageIds = new Set<string>();
    for (const memberId of subtreeIds(doc, candidate.id)) {
      const setId = ofSetOf(doc, memberId);
      if (setId === null || !doc.nodes.has(setId) || expanded.has(setId) || newSetIds.includes(setId)) continue;
      newSetIds.push(setId);
      const set = doc.nodes.get(setId)!;
      marginal += printSubtree(doc, setId, indentFor(doc, set), { collapse: () => false }).length;
      if (!pageSeen.has(set.pageId) && !newPageIds.has(set.pageId)) {
        newPageIds.add(set.pageId);
        const page = doc.pages.find((p) => p.id === set.pageId);
        if (page) marginal += pageWrapperAllowance(page);
      }
    }

    if (used + marginal > options.maxChars) continue;

    for (const id of subtreeIds(doc, candidate.id)) expanded.add(id);
    for (const setId of newSetIds) commitSet(setId);
    used += marginal;
  }

  const text = print(doc, { pageIds: pages, collapse });

  const collapsedIds = new Set<string>();
  for (const pageId of pages) {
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
