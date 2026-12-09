import type * as Y from 'yjs';
import {
  hasUnpublishedTransactions,
  type NodeLifecycleHooks,
  type SceneGraphLike,
} from '@repo/engine/scene';
import {
  buildPageStripEntries,
  flattenPageStrip,
  type PageStripGroup,
  type PageStripPage,
} from '../design-document/pageStripOrder';

interface IndexedPage extends PageStripPage {
  readonly yNodes: Y.Map<Y.Map<unknown>>;
  readonly sceneGraph: Pick<SceneGraphLike, 'getAllNodes'>;
}

/**
 * Node id → the Yjs pages holding it. Ids may repeat across Yjs pages, so a
 * lookup answers every owner in document page order. Built on the first
 * lookup, then kept current by page lifecycle hooks (local, remote, undo,
 * cross-page moves); a document never asked pays only a null check per hook.
 */
export class NodePageIndex {
  private owners: Map<string, string | Set<string>> | null = null;
  /** One shared single-owner answer per page, so a lookup allocates nothing. */
  private readonly singles = new Map<string, readonly string[]>();
  private readonly pages: () => readonly IndexedPage[];
  private readonly readGroups: () => readonly PageStripGroup[];
  private readonly doc: Y.Doc;

  constructor(
    doc: Y.Doc,
    pages: () => readonly IndexedPage[],
    readGroups: () => readonly PageStripGroup[],
  ) {
    this.doc = doc;
    this.pages = pages;
    this.readGroups = readGroups;
  }

  /** Every page holding `id`, including writes preceding this read in an open batch. */
  lookup(id: string): readonly string[] {
    // Graph lifecycle hooks publish at commit. Probe each mounted page's live
    // key map while observers are pending, without decoding any node records.
    if (hasUnpublishedTransactions(this.doc)) {
      const matches = this.pages().filter((page) => page.yNodes.has(id));
      // Indices are local to a group. Both membership and group position
      // can change before the cached strip publishes.
      const ordered =
        matches.length < 2
          ? matches
          : flattenPageStrip(buildPageStripEntries(matches, this.readGroups()));
      return ordered.map((page) => page.id);
    }
    const owners = (this.owners ??= this.build()).get(id);
    if (owners === undefined) return [];
    if (typeof owners === 'string') return this.single(owners);
    const order = this.pages().map((page) => page.id);
    return [...owners].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  }

  createHooksForPage(pageId: string): NodeLifecycleHooks {
    return {
      onNodeAdded: (node) => {
        if (this.owners) add(this.owners, node.id, pageId);
      },
      onNodeRemoved: (nodeId) => {
        if (this.owners) remove(this.owners, nodeId, pageId);
      },
    };
  }

  /** A page bound after the index was built joins with its existing content. */
  addPage(page: IndexedPage): void {
    if (!this.owners) return;
    for (const id of page.sceneGraph.getAllNodes().keys())
      add(this.owners, id, page.id);
  }

  /** A removed page's graph no longer reports its nodes: rebuild on demand. */
  removePage(pageId: string): void {
    this.owners = null;
    this.singles.delete(pageId);
  }

  dispose(): void {
    this.owners = null;
    this.singles.clear();
  }

  private build(): Map<string, string | Set<string>> {
    const owners = new Map<string, string | Set<string>>();
    for (const page of this.pages())
      for (const id of page.sceneGraph.getAllNodes().keys())
        add(owners, id, page.id);
    return owners;
  }

  private single(pageId: string): readonly string[] {
    let answer = this.singles.get(pageId);
    if (!answer) {
      answer = [pageId];
      this.singles.set(pageId, answer);
    }
    return answer;
  }
}

function add(
  owners: Map<string, string | Set<string>>,
  id: string,
  pageId: string,
): void {
  const current = owners.get(id);
  if (current === undefined) owners.set(id, pageId);
  else if (typeof current === 'string') {
    if (current !== pageId) owners.set(id, new Set([current, pageId]));
  } else current.add(pageId);
}

function remove(
  owners: Map<string, string | Set<string>>,
  id: string,
  pageId: string,
): void {
  const current = owners.get(id);
  if (current === undefined) return;
  if (typeof current === 'string') {
    if (current === pageId) owners.delete(id);
    return;
  }
  current.delete(pageId);
  if (current.size === 1) owners.set(id, current.values().next().value!);
}
