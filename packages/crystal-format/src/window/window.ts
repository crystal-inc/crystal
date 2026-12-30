import { visitSceneHierarchy } from '@repo/engine/scene';
import {
  createAgentReferenceView,
  type AgentReferenceView,
} from '../text/agentReferenceView';
import { childrenOf, documentPrograms, parentKey } from '../model/document';
import { elideDocumentInlineData } from '../model/inlineData';
import { nodeProgramIds } from '../model/programs';
import type { CrystalDocument, CrystalNode, CrystalPage } from '../model/types';
import {
  pageWrapper,
  windowTags,
  type WindowTags,
  print,
  printedSubtreeLength,
  printSubtree,
} from '../text/print';
import { printProgram } from '../text/programsSection';

export interface WindowOptions {
  readonly pageId: string;
  readonly focusIds: readonly string[];
  /** Budget for the whole text, in characters (the caller converts from tokens). */
  readonly maxChars: number;
  /**
   * `'elide'` prints every long inline data URL (an imported image's `src`) as a short handle
   * (`model/inlineData.ts`) and measures the budget on that text; `'keep'` (default) prints values verbatim.
   */
  readonly inlineData?: 'elide' | 'keep';
  /** Leave out the `<Tokens>` and `<Themes>` sections, for a reader that already holds them. */
  readonly omitTokens?: boolean;
  /**
   * Expand each focus node only this many levels deep (1: the node itself, its children printed
   * collapsed). Default: the whole subtree. For a focus too large to print whole.
   */
  readonly focusDepth?: number;
  /**
   * Print in the agent dialect (`print`'s `agentSyntax`), measuring the budget on that text.
   * Default: v1, the text every shipped reader gets.
   */
  readonly agentSyntax?: 'css';
}
export interface WindowResult {
  readonly text: string;
  /** Nodes printed with their full subtree: the base an agent's `replace` may address. */
  readonly includedIds: ReadonlySet<string>;
  /** Nodes printed as a single self-closing line with a trailing "n children" comment. */
  readonly collapsedIds: ReadonlySet<string>;
}

function box(node: CrystalNode): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  const n = (v: unknown): number => (typeof v === 'number' ? v : 0);
  return {
    x: n(node.attrs.x),
    y: n(node.attrs.y),
    w: n(node.attrs.w),
    h: n(node.attrs.h),
  };
}

/** Axis-aligned gap between two sibling boxes; 0 when they overlap. */
function gap(a: CrystalNode, b: CrystalNode): number {
  const p = box(a);
  const q = box(b);
  const dx = Math.max(0, Math.max(p.x, q.x) - Math.min(p.x + p.w, q.x + q.w));
  const dy = Math.max(0, Math.max(p.y, q.y) - Math.min(p.y + p.h, q.y + q.h));
  return Math.hypot(dx, dy);
}

function subtreeIds(
  doc: CrystalDocument,
  id: string,
  maxDepth = Infinity,
): string[] {
  const out: string[] = [];
  const stack: Array<readonly [string, number]> = [[id, 1]];
  while (stack.length) {
    const [current, depth] = stack.pop()!;
    out.push(current);
    if (depth >= maxDepth) continue;
    for (const child of childrenOf(doc, `node:${current}`))
      stack.push([child, depth + 1]);
  }
  return out;
}

/** How many parents up to the page root: used to reproduce `print`'s own indent scheme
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

/** The exact overhead of the page's open/close wrapper alone, not the cost of any
 * sibling root the page happens to already carry, which stays collapsed either way. */
function pageWrapperAllowance(
  page: CrystalPage,
  agentSyntax: 'css' | undefined,
): number {
  const { head, close } = pageWrapper(page, {
    inlineReferences: true,
    ...(agentSyntax ? { agentSyntax } : {}),
  });
  return `${head}>\n`.length + close.length;
}

/** `node.attrs.ofSet`, narrowed, or `null` when the node isn't an instance (or the id is unknown). */
function ofSetOf(doc: CrystalDocument, id: string): string | null {
  const node = doc.nodes.get(id);
  return node && typeof node.attrs.ofSet === 'string' ? node.attrs.ofSet : null;
}

/** Every ancestor of `id`, nearest first. */
function ancestorIds(doc: CrystalDocument, id: string): string[] {
  const out: string[] = [];
  let cursor = doc.nodes.get(id)?.parentId ?? null;
  while (cursor !== null) {
    out.push(cursor);
    cursor = doc.nodes.get(cursor)?.parentId ?? null;
  }
  return out;
}

/**
 * Every node that prints a line of its own: the roots of each printed page, and the
 * children of every expanded node; the expanded ones in full, the rest collapsed.
 */
function printedNodeIds(
  doc: CrystalDocument,
  pageIds: readonly string[],
  expanded: ReadonlySet<string>,
): Set<string> {
  const printed = new Set<string>();
  for (const pageId of pageIds) {
    visitSceneHierarchy(childrenOf(doc, parentKey(pageId, null)), (id) => {
      printed.add(id);
      if (expanded.has(id)) return childrenOf(doc, `node:${id}`);
    });
  }
  return printed;
}

// The immutable source owns at most one result per candidate and dialect.
// No text or references survive the source. Never reuse costs for partial
// subtrees, cross-page sets or candidates whose context can vary.
type Price = { amount: number; exact: boolean };
// Bounded to 1M UTF-16 code units per immutable document and print mode.
// The normal printer and custom reference views never share these strings.
const tagsBySource = new WeakMap<CrystalDocument, Map<string, WindowTags>>();
const windowPrices = new WeakMap<CrystalDocument, Map<string, Price>>();

export function readWindow(
  source: CrystalDocument,
  options: WindowOptions,
): WindowResult {
  const references = createAgentReferenceView(source);
  try {
    return readWindowWithReferences(source, options, references);
  } finally {
    references.dispose();
  }
}

function readWindowWithReferences(
  source: CrystalDocument,
  options: WindowOptions,
  references: AgentReferenceView,
): WindowResult {
  // Elided before anything is measured, so every marginal cost is a cost of the printed text.
  const doc =
    options.inlineData === 'elide' ? elideDocumentInlineData(source) : source;
  const syntax = options.agentSyntax
    ? { agentSyntax: options.agentSyntax }
    : {};
  let prices = windowPrices.get(source);
  if (!prices) windowPrices.set(source, (prices = new Map()));
  const mode =
    (options.inlineData ?? 'keep') + '/' + (options.agentSyntax ?? 'v1') + '/';
  let modes = tagsBySource.get(source);
  if (!modes) tagsBySource.set(source, (modes = new Map()));
  let tags = modes.get(mode);
  if (!tags) modes.set(mode, (tags = { bytes: 0, values: new Map() }));
  const expanded = new Set<string>();
  const focus = options.focusIds
    .map((id) => doc.nodes.get(id))
    .filter(
      (n): n is CrystalNode => n !== undefined && n.pageId === options.pageId,
    );

  // `expanded` is always closed under ancestors: a node is printed only if every ancestor is
  // expanded, so an expansion that skipped one would count a node as included that the text
  // never shows.

  // 1. focus subtrees + ancestors
  for (const node of focus) {
    for (const id of subtreeIds(doc, node.id, options.focusDepth))
      expanded.add(id);
    for (const id of ancestorIds(doc, node.id)) expanded.add(id);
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

  /** What committing `setId` adds: its whole subtree (a component set is expanded
   * all-or-nothing) plus every ancestor not yet expanded; a set inside a collapsed Section
   * is printed only once that Section is expanded too. */
  const setExpansion = (setId: string, into: Set<string>): void => {
    for (const member of subtreeIds(doc, setId))
      if (!expanded.has(member)) into.add(member);
    for (const ancestor of ancestorIds(doc, setId))
      if (!expanded.has(ancestor)) into.add(ancestor);
  };

  /** Commits an expansion and registers the pages its nodes sit on. Only called once a
   * caller has already decided to afford it. */
  const commit = (ids: ReadonlySet<string>): void => {
    for (const id of ids) {
      expanded.add(id);
      const node = doc.nodes.get(id);
      if (node) addPage(node.pageId);
    }
  };

  // 2. component sets already referenced by the mandatory (focus + ancestors) expansion:
  // always paid for, regardless of budget, same as the focus subtree itself.
  const mandatorySets = new Set<string>();
  for (const id of [...expanded]) {
    const setId = ofSetOf(doc, id);
    if (setId !== null && doc.nodes.has(setId) && !expanded.has(setId))
      setExpansion(setId, mandatorySets);
  }
  commit(mandatorySets);

  // 3. candidate siblings of the focus nodes and of their ancestors, nearest first
  const candidates: { id: string; distance: number }[] = [];
  const seen = new Set<string>();
  for (const node of focus) {
    let current: CrystalNode | undefined = node;
    while (current) {
      for (const siblingId of childrenOf(
        doc,
        parentKey(current.pageId, current.parentId),
      )) {
        if (expanded.has(siblingId) || seen.has(siblingId)) continue;
        seen.add(siblingId);
        candidates.push({
          id: siblingId,
          distance: gap(current, doc.nodes.get(siblingId)!),
        });
      }
      current =
        current.parentId === null ? undefined : doc.nodes.get(current.parentId);
    }
  }
  candidates.sort((a, b) => a.distance - b.distance);

  const collapse = (node: CrystalNode): boolean => !expanded.has(node.id);

  /**
   * The printed-length change of expanding `added`, exact while it fits. Because both
   * sets are ancestor-closed, the change is confined to the subtrees of the TOPS of `added`
   * (members whose parent is not also being added): each top goes from its current printed
   * form to its expanded one. A top on a page not printed yet had no printed form at all;
   * that page costs its `<Page>` wrapper: the page's other, still-collapsed roots are the
   * one thing not charged (see the README).
   */
  const marginalCost = (
    added: ReadonlySet<string>,
    remaining: number,
    wholeSibling: boolean,
  ): number => {
    const after = (node: CrystalNode): boolean =>
      !expanded.has(node.id) && !added.has(node.id);
    let cost = 0;
    let printable = 0;
    const tops: { id: string; indent: string }[] = [];
    const newPages = new Set<string>();
    for (const id of added) {
      const node = doc.nodes.get(id);
      if (node) printable++;
      if (!node || (node.parentId !== null && added.has(node.parentId)))
        continue;
      const indent = indentFor(doc, node);
      tops.push({ id, indent });
      if (pageSeen.has(node.pageId))
        cost -= printSubtree(doc, id, indent, {
          collapse,
          inlineReferences: true,
          agentReferences: references,
          ...syntax,
        }).length;
      if (!pageSeen.has(node.pageId) && !newPages.has(node.pageId)) {
        newPages.add(node.pageId);
        const page = doc.pages.find((p) => p.id === node.pageId);
        if (page) cost += pageWrapperAllowance(page, options.agentSyntax);
      }
    }
    // A fully expanded sibling prints every member at least once. Even
    // "    <T id=''>\n" costs 14 characters. Credit the replaced collapsed
    // line first and decline the bound for a malformed or partial tree.
    const floor = cost + 14 * printable;
    if (
      wholeSibling &&
      tops.length === 1 &&
      printable === added.size &&
      floor > remaining
    )
      return floor;
    // Credit every line being replaced first. Only non-negative lengths remain,
    // so an expansion that already exceeds the budget needs no further printing.
    for (const { id, indent } of tops) {
      if (cost > remaining) break;
      cost += printedSubtreeLength(
        doc,
        id,
        indent,
        {
          [windowTags]: tags,
          collapse: after,
          inlineReferences: true,
          agentReferences: references,
          ...syntax,
        },
        remaining - cost,
      );
    }
    return cost;
  };

  // Program definitions print only for the programs printed nodes use: each one once,
  // charged the moment a node using it is first admitted.
  const printedPrograms = new Set<string>();
  const usedPrograms = (ids: Iterable<string>): Set<string> => {
    const used = new Set<string>();
    for (const id of ids) {
      const node = doc.nodes.get(id);
      if (node) nodeProgramIds(node, used);
    }
    for (const id of [...used])
      if (printedPrograms.has(id) || !documentPrograms(doc).has(id))
        used.delete(id);
    return used;
  };
  for (const id of usedPrograms(printedNodeIds(doc, pages, expanded)))
    printedPrograms.add(id);
  // `<Programs>` and `</Programs>` themselves, once any program is printed.
  const PROGRAMS_WRAPPER = '  <Programs>\n'.length + '  </Programs>\n'.length;
  const programCost = (ids: ReadonlySet<string>): number => {
    let cost =
      ids.size > 0 && printedPrograms.size === 0 ? PROGRAMS_WRAPPER : 0;
    for (const id of ids)
      cost += printProgram(documentPrograms(doc).get(id)!, '    ').length;
    return cost;
  };

  // The mandatory render is the only render before the loop, and it seeds `used`: every
  // later admission decision is pure arithmetic against locally computed marginal costs,
  // never another full-document render.
  const render = (programIds: readonly string[]) =>
    print(doc, {
      inlineReferences: true,
      agentReferences: references,
      ...syntax,
      [windowTags]: tags,
      pageIds: pages,
      collapse,
      omitTokens: options.omitTokens,
      programIds,
    });
  let text: string | undefined = render([...printedPrograms]);
  let used = text.length;

  // 4. grow by candidates, nearest first. A candidate that doesn't fit is skipped, not a
  // stop condition, so a farther, cheaper candidate still gets its chance. A candidate is
  // admitted whole, together with every component set it newly references.
  for (const candidate of candidates) {
    if (!doc.nodes.has(candidate.id) || expanded.has(candidate.id)) continue;
    const added = new Set<string>();
    const members = subtreeIds(doc, candidate.id);
    for (const memberId of members)
      if (!expanded.has(memberId)) added.add(memberId);
    for (const memberId of members) {
      const setId = ofSetOf(doc, memberId);
      if (
        setId !== null &&
        doc.nodes.has(setId) &&
        !expanded.has(setId) &&
        !added.has(setId)
      )
        setExpansion(setId, added);
    }
    const remaining = options.maxChars - used;
    // A fully added sibling with no additional set expansions always
    // replaces the same collapsed line and expands the same entire tree.
    const simple =
      added.size === members.length &&
      members.every((id) => added.has(id)) &&
      pageSeen.has(doc.nodes.get(candidate.id)!.pageId);
    const key = mode + candidate.id;
    const saved = simple ? prices.get(key) : undefined;
    let nodeCost: number;
    if (saved && (saved.exact || saved.amount > remaining)) {
      nodeCost = saved.amount;
    } else {
      nodeCost = marginalCost(added, remaining, simple);
      if (simple)
        prices.set(key, { amount: nodeCost, exact: nodeCost <= remaining });
    }
    if (nodeCost > remaining) continue;
    // Every line the admission newly prints: the added nodes, and each one's children;
    // the collapsed siblings an expanded set ancestor shows included.
    const newlyPrinted = new Set(added);
    for (const id of added)
      for (const child of childrenOf(doc, `node:${id}`))
        newlyPrinted.add(child);
    const newPrograms = usedPrograms(newlyPrinted);
    const marginal = nodeCost + programCost(newPrograms);
    if (used + marginal > options.maxChars) continue;
    commit(added);
    text = undefined;
    for (const id of newPrograms) printedPrograms.add(id);
    used += marginal;
  }

  // Every printed line's programs: the charged ones, plus any on a newly pulled page's
  // collapsed roots (uncharged, like those roots themselves; see the README).
  const printed = printedNodeIds(doc, pages, expanded);
  text ??= render([...printedPrograms, ...usedPrograms(printed)]);
  const collapsedIds = new Set([...printed].filter((id) => !expanded.has(id)));
  return { text, includedIds: expanded, collapsedIds };
}
