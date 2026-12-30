import { visitSceneHierarchy } from '@repo/engine/scene';
import type { ProgramDefinition } from '@repo/paint';
import { jsonEqual } from '@repo/engine/compact';
import { PersistentMap } from '@repo/shared';
import { canonicalString, sameDocumentJson } from './canonical';
import { componentReferenceCollector } from './componentReferences';
import type { CrystalDocument, CrystalNode, ParentKey } from './types';

export function parentKey(pageId: string, parentId: string | null): ParentKey {
  return parentId === null ? `page:${pageId}` : `node:${parentId}`;
}

export function nodeParentKey(node: CrystalNode): ParentKey {
  return parentKey(node.pageId, node.parentId);
}

export function childrenOf(
  doc: CrystalDocument,
  key: ParentKey,
): readonly string[] {
  return doc.childOrder.get(key) ?? [];
}

export function nodesInDocumentOrder(doc: CrystalDocument): CrystalNode[] {
  return visitInOrder(doc, (ids) => ids);
}

/** `ids` as `nodesInDocumentOrder` lists them, walking only the branches that hold them. */
export function orderedNodes(
  doc: CrystalDocument,
  ids: ReadonlySet<string>,
): CrystalNode[] {
  if (!ids.size) return [];
  const onPath = new Set<string>();
  for (const id of ids)
    for (
      let at: string | null = id;
      at !== null && !onPath.has(at);
      at = doc.nodes.get(at)?.parentId ?? null
    )
      onPath.add(at);
  return visitInOrder(doc, (children) =>
    children.filter((id) => onPath.has(id)),
  ).filter(({ id }) => ids.has(id));
}

function visitInOrder(
  doc: CrystalDocument,
  among: (children: readonly string[]) => readonly string[],
): CrystalNode[] {
  const out: CrystalNode[] = [];
  for (const page of doc.pages) {
    visitSceneHierarchy(
      among(childrenOf(doc, parentKey(page.id, null))),
      (id) => {
        const node = doc.nodes.get(id);
        if (!node) return;
        out.push(node);
        return among(childrenOf(doc, parentKey(node.pageId, id)));
      },
    );
  }
  return out;
}

const NO_PROGRAMS: ReadonlyMap<string, ProgramDefinition> = new Map();

/** A document's program definitions; an empty map for a document that carries none. */
export function documentPrograms(
  doc: CrystalDocument,
): ReadonlyMap<string, ProgramDefinition> {
  return doc.programs ?? NO_PROGRAMS;
}

/**
 * The pages a user works on, in document order: every page but the library page, which
 * holds the component sets instances draw from (`WorkspaceDoc.getUserPages` for a document).
 */
export function userPages(
  doc: Pick<CrystalDocument, 'pages'>,
): CrystalDocument['pages'] {
  return doc.pages.filter((page) => page.role !== 'library');
}

export function emptyDocument(): CrystalDocument {
  return {
    version: 1,
    baseFontSize: 16,
    tokenSets: [],
    themeGroups: [],
    programs: new Map(),
    pages: [],
    nodes: new Map(),
    childOrder: new Map(),
  };
}

/** Returns a new document with `node` inserted at `index` (default: appended) among its siblings. */
export function withNode(
  doc: CrystalDocument,
  node: CrystalNode,
  index?: number,
): CrystalDocument {
  return withNodes(doc, [{ node, index }]);
}

/**
 * Returns a new document with every node inserted in turn, each as `withNode` does. Each list the
 * nodes join is copied once: use this, not `withNode` in a loop, for a subtree.
 */
export function withNodes(
  doc: CrystalDocument,
  placements: Iterable<Readonly<{ node: CrystalNode; index?: number }>>,
): CrystalDocument {
  const nodes = new PersistentMap(doc.nodes);
  const childOrder = new Map(doc.childOrder);
  const lists = new Map<ParentKey, { ids: string[]; held: Set<string> }>();
  for (const { node, index } of placements) {
    nodes.set(node.id, node);
    const key = nodeParentKey(node);
    let list = lists.get(key);
    if (!list) {
      const ids = [...childrenOf(doc, key)];
      list = { ids, held: new Set(ids) };
      lists.set(key, list);
      childOrder.set(key, ids);
    }
    const { ids, held } = list;
    if (held.has(node.id)) ids.splice(ids.indexOf(node.id), 1);
    held.add(node.id);
    if (index === undefined || index >= ids.length) ids.push(node.id);
    else ids.splice(Math.max(0, index), 0, node.id);
  }
  return { ...doc, nodes: nodes.snapshot(), childOrder };
}

/**
 * Returns a new document where `node` stands for the one of its id, in the same place. Both
 * documents share the rest, so changing many elements one by one does not copy it for each.
 */
export function withNodeValue(
  doc: CrystalDocument,
  node: CrystalNode,
): CrystalDocument {
  const nodes = new PersistentMap(doc.nodes);
  nodes.set(node.id, node);
  return { ...doc, nodes: nodes.snapshot() };
}

/** Returns a new document without `id` and its whole subtree. */
export function withoutNode(doc: CrystalDocument, id: string): CrystalDocument {
  const node = doc.nodes.get(id);
  if (!node) return doc;
  const nodes = new PersistentMap(doc.nodes);
  const childOrder = new Map(doc.childOrder);
  const stack = [id];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const child of childOrder.get(`node:${current}`) ?? [])
      stack.push(child);
    childOrder.delete(`node:${current}`);
    nodes.delete(current);
  }
  const key = nodeParentKey(node);
  const remainingSiblings = childrenOf(doc, key).filter(
    (sibling) => sibling !== id,
  );
  if (remainingSiblings.length === 0) childOrder.delete(key);
  else childOrder.set(key, remainingSiblings);
  return { ...doc, nodes: nodes.snapshot(), childOrder };
}

/**
 * Canonical string of the whole document: Map order is irrelevant, sibling order is not.
 * An empty `childOrder` entry is ignored: it carries no information `childrenOf` doesn't
 * already give as `[]` for an absent key, and a mutator that leaves one behind (or one that
 * deletes the key instead) must fingerprint identically either way.
 */
function comparableDocument(doc: CrystalDocument) {
  const nodes = [...doc.nodes.keys()].sort().map((id) => doc.nodes.get(id)!);
  const childOrder = [...doc.childOrder.entries()]
    .filter(([, ids]) => ids.length > 0)
    .sort(([keyA], [keyB]) => (keyA < keyB ? -1 : keyA > keyB ? 1 : 0))
    .map(([key, ids]) => [key, ids]);
  return {
    version: doc.version,
    baseFontSize: doc.baseFontSize,
    tokenSets: doc.tokenSets,
    themeGroups: doc.themeGroups,
    programs: [...documentPrograms(doc).values()].sort((a, b) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    ),
    pages: doc.pages,
    nodes,
    childOrder,
  };
}

export function documentFingerprint(doc: CrystalDocument): string {
  return canonicalString(comparableDocument(doc));
}

/** Canonical text of an immutable document section, kept with the section. */
const sectionCanonical = new WeakMap<object, string>();
function sameSection(a: object, b: object): boolean {
  if (a === b) return true;
  if (jsonEqual(a, b)) return true;
  const canonical = (section: object) => {
    let text = sectionCanonical.get(section);
    if (text === undefined)
      sectionCanonical.set(section, (text = canonicalString(section)));
    return text;
  };
  return canonical(a) === canonical(b);
}

function nonEmptyChildOrders(doc: CrystalDocument): number {
  let count = 0;
  for (const ids of doc.childOrder.values()) if (ids.length > 0) count += 1;
  return count;
}

/**
 * The same verdict as comparing `documentFingerprint`s, section by section and node by
 * node: a canonical comparison runs only for a section or node that differs structurally.
 */
export function documentEquals(
  a: CrystalDocument,
  b: CrystalDocument,
): boolean {
  if (a === b) return true;
  if (a.version !== b.version || a.baseFontSize !== b.baseFontSize)
    return false;
  if (a.nodes.size !== b.nodes.size || !sameSection(a.pages, b.pages))
    return false;
  for (const [id, node] of a.nodes) {
    const other = b.nodes.get(id);
    if (!other || !sameDocumentJson(node, other)) return false;
  }
  if (nonEmptyChildOrders(a) !== nonEmptyChildOrders(b)) return false;
  for (const [key, ids] of a.childOrder) {
    if (ids.length === 0) continue;
    const other = b.childOrder.get(key);
    if (
      !other ||
      other.length !== ids.length ||
      ids.some((id, index) => other[index] !== id)
    )
      return false;
  }
  const programsA = documentPrograms(a);
  const programsB = documentPrograms(b);
  if (programsA.size !== programsB.size) return false;
  for (const [id, program] of programsA) {
    const other = programsB.get(id);
    if (!other || !sameDocumentJson(program, other)) return false;
  }
  return (
    sameSection(a.tokenSets, b.tokenSets) &&
    sameSection(a.themeGroups, b.themeGroups)
  );
}

/**
 * `pageIds` plus every page holding a component set or variant their instances render, through
 * `ofSet` / `of`, the ids in `overrides` / `props`, and instance-swap defaults,
 * transitively: what drawing those pages needs. In document page order.
 */
export function pagesRendering(
  doc: CrystalDocument,
  pageIds: readonly string[],
): string[] {
  const included = new Set(pageIds);
  const queue = [...pageIds];
  const byPage = new Map<string, CrystalNode[]>();
  for (const node of doc.nodes.values()) {
    const list = byPage.get(node.pageId);
    if (list) list.push(node);
    else byPage.set(node.pageId, [node]);
  }
  const collect = componentReferenceCollector(
    (id) => doc.nodes.get(id),
    (id) => {
      const target = doc.nodes.get(id)?.pageId;
      if (target !== undefined && !included.has(target)) {
        included.add(target);
        queue.push(target);
      }
    },
  );
  while (queue.length) {
    for (const node of byPage.get(queue.pop()!) ?? []) collect(node);
  }
  return doc.pages.map((page) => page.id).filter((id) => included.has(id));
}

/** `doc` with only the pages in `pageIds` (in document order) and their nodes; tokens unchanged. */
export function restrictToPages(
  doc: CrystalDocument,
  pageIds: Iterable<string>,
): CrystalDocument {
  const keep = new Set(pageIds);
  const nodes = new Map<string, CrystalNode>();
  for (const [id, node] of doc.nodes)
    if (keep.has(node.pageId)) nodes.set(id, node);
  const childOrder = new Map<ParentKey, readonly string[]>();
  for (const [key, ids] of doc.childOrder) {
    const page = key.startsWith('page:')
      ? key.slice('page:'.length)
      : nodes.get(key.slice('node:'.length))?.pageId;
    if (page !== undefined && keep.has(page)) childOrder.set(key, ids);
  }
  return {
    ...doc,
    pages: doc.pages.filter((page) => keep.has(page.id)),
    nodes,
    childOrder,
  };
}

/**
 * The requested roots' layout islands and transitive instance dependencies.
 * Keep each owning page-root subtree: ancestors, siblings, clips and Flex/hug
 * sizing can affect a nested selection. Independent page roots do not.
 * Token/theme state is retained so aliases and active themes resolve unchanged.
 */
export function restrictToRenderScope(
  doc: CrystalDocument,
  input: RenderScope,
): CrystalDocument {
  return {
    ...doc,
    ...projectRenderScope(
      doc.pages,
      (id) => doc.nodes.get(id),
      (key) => doc.childOrder.get(key),
      input,
    ),
  };
}

export interface RenderScope {
  readonly rootIds: readonly string[];
  readonly pageId?: string;
}

/** Walk the same dependencies whether nodes are already in format or projected on demand. */
export function projectRenderScope(
  pagesInOrder: CrystalDocument['pages'],
  readNode: (id: string) => CrystalNode | undefined,
  childIds: (key: ParentKey) => readonly string[] | undefined,
  input: RenderScope,
): Pick<CrystalDocument, 'pages' | 'nodes' | 'childOrder'> {
  const pageId =
    input.pageId ??
    input.rootIds
      .map((id) => readNode(id)?.pageId)
      .find((id) => id !== undefined) ??
    pagesInOrder[0]?.id;
  const included = new Set<string>();
  const queue: CrystalNode[] = [];
  const include = (id: string): void => {
    if (included.has(id)) return;
    let root = readNode(id);
    const ancestors = new Set<string>();
    while (root && root.parentId !== null) {
      if (ancestors.has(root.id)) return;
      ancestors.add(root.id);
      const parent = readNode(root.parentId);
      if (!parent) return;
      root = parent;
    }
    if (!root) return;
    const pending = [root.id];
    while (pending.length) {
      const current = pending.pop()!;
      if (included.has(current)) continue;
      const node = readNode(current);
      if (!node) continue;
      included.add(current);
      queue.push(node);
      for (const child of childIds(`node:${current}`) ?? [])
        pending.push(child);
    }
  };
  const roots = input.rootIds.length
    ? input.rootIds
    : (childIds(`page:${pageId}`) ?? []);
  for (const id of roots) if (readNode(id)?.pageId === pageId) include(id);
  const collect = componentReferenceCollector(readNode, include);
  for (let index = 0; index < queue.length; index++) collect(queue[index]!);
  const nodes = new Map(queue.map((node) => [node.id, node]));
  const pages = new Set([pageId, ...queue.map((node) => node.pageId)]);
  const childOrder = new Map<ParentKey, readonly string[]>();
  const copyOrder = (key: ParentKey) => {
    const ids = childIds(key);
    if (ids)
      childOrder.set(
        key,
        ids.filter((id) => included.has(id)),
      );
  };
  for (const page of pagesInOrder)
    if (pages.has(page.id)) copyOrder(`page:${page.id}`);
  for (const node of queue) copyOrder(`node:${node.id}`);
  return {
    pages: pagesInOrder.filter((page) => pages.has(page.id)),
    nodes,
    childOrder,
  };
}
