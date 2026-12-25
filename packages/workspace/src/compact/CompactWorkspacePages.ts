/**
 * The page registry and page-group storage of a compact-backed workspace:
 * `page` / `pageGroup` entities of a {@link CompactDocument}, one
 * {@link CompactSceneGraph} per page.
 *
 * - A page's group and strip position are its placement
 *   (`{ parentId: groupId | null, index }`); its other fields are plain
 *   properties under the same keys the Yjs page map uses.
 * - Removing a page or group is a tombstone, so undo brings it back with its
 *   nodes untouched (a node's own record never changed).
 * - Pages may be LAZY: a page's graph (the expensive part, decoding its
 *   chunk and building shadows) is built on first access
 *   (`WorkspacePage.sceneGraph`), binding the cross-page indexes then.
 *   `loadRemainingPages` builds the rest in idle slices.
 *
 * `CompactSceneGraph` implements the whole public surface of the Yjs
 * `SceneGraph` (pinned by `__tests__/compact/CompactWorkspacePages.types.test.ts`),
 * so the page hands it out under that type.
 */
import {
  readPlacement,
  SYS_PLACEMENT,
  type JsonValue,
  type Placement,
} from '@repo/document-ops';
import {
  CompactSceneGraph,
  type CompactDocument,
  type DocumentChange,
} from '@repo/engine/compact';
import {
  COMPONENT_SET_DEFAULT_VARIANT_ID,
  INSTANCE_COMPONENT_SET_ID,
  INSTANCE_VARIANT_ID,
  indexAfter,
  SYS_NAME,
  SYS_VERSION,
  type SceneGraph,
} from '@repo/engine/scene';
import { remapPageCopyReference } from '../design-document/pageCopyReferences';
import { createCacheScope } from '@repo/shared';
import type { WriteSlices } from '../operations/writeInSlices';
import {
  WorkspacePage,
  type WorkspacePageRecord,
} from '../design-document/WorkspacePage';
import {
  bindPageIndexes,
  type WorkspacePageRegistry,
  type WorkspacePagesHost,
} from '../design-document/WorkspacePages';
import {
  GROUP_COLOR,
  type PageGroupStorage,
} from '../design-document/WorkspacePageGroups';
import {
  PAGE_CANVAS_BACKGROUND,
  PAGE_DARK_CANVAS_COLOR,
  PAGE_EMPTY_CANVAS_INTRO_PENDING,
  PAGE_ROLE,
} from '../design-document/pageKeys';
import { parsePageRole, type PageRole } from '../design-document/pageRole';
import {
  parsePageCanvasColor,
  type PageCanvasBackground,
} from '../design-document/pageCanvasBackground';

const SYS_TOMBSTONE = 'sys:tombstone';

const NODE_REFERENCES = [
  COMPONENT_SET_DEFAULT_VARIANT_ID,
  INSTANCE_COMPONENT_SET_ID,
  INSTANCE_VARIANT_ID,
] as const;

function placementOf(
  doc: CompactDocument,
  kind: 'page' | 'pageGroup',
  id: string,
): Placement | null {
  return readPlacement(doc.get(kind, id, SYS_PLACEMENT));
}

function liveIds(doc: CompactDocument, kind: 'page' | 'pageGroup'): string[] {
  const out: string[] = [];
  for (const id of doc.ids(kind)) if (doc.isLive(kind, id)) out.push(id);
  return out;
}

/** Did a published change touch any record of `kind`? */
function touches(change: DocumentChange, kind: 'page' | 'pageGroup'): boolean {
  for (const entity of change.entities.values())
    if (entity.kind === kind) return true;
  return false;
}

/** Page groups as `pageGroup` entities; membership as each page's placement. */
export function compactPageGroupStorage(
  doc: CompactDocument,
  origin: unknown,
): PageGroupStorage {
  return {
    forEachGroup: (fn) => {
      for (const id of liveIds(doc, 'pageGroup')) {
        fn(id, (key) =>
          key === 'sys:index'
            ? placementOf(doc, 'pageGroup', id)?.index
            : doc.get('pageGroup', id, key),
        );
      }
    },
    hasPage: (pageId) => doc.isLive('page', pageId),
    write: (fn) =>
      doc.transact(origin, () =>
        fn({
          createGroup: (id, fields) => {
            const props: Record<string, JsonValue> = {
              [SYS_NAME]: fields.name,
              [GROUP_COLOR]: fields.color,
              [SYS_PLACEMENT]: { parentId: null, index: fields.index },
            };
            if (doc.exists('pageGroup', id)) {
              for (const [key, value] of Object.entries(props))
                doc.set('pageGroup', id, key, value);
              doc.untombstone('pageGroup', id, true);
            } else doc.create('pageGroup', id, props);
          },
          setGroupField: (id, key, value) => {
            if (!doc.isLive('pageGroup', id)) return;
            if (key === 'sys:index')
              doc.set('pageGroup', id, SYS_PLACEMENT, {
                parentId: null,
                index: value as string,
              });
            else doc.set('pageGroup', id, key, value as JsonValue);
          },
          deleteGroup: (id) => {
            if (doc.isLive('pageGroup', id)) doc.tombstone('pageGroup', id);
          },
          setPageMembership: (pageId, groupId, index) => {
            if (!doc.isLive('page', pageId)) return;
            doc.set('page', pageId, SYS_PLACEMENT, {
              parentId: groupId,
              index,
            });
          },
          deletePage: (pageId) => {
            if (doc.isLive('page', pageId)) doc.tombstone('page', pageId);
          },
        }),
      ),
    observe: (callback) =>
      doc.subscribe((change) => {
        if (touches(change, 'pageGroup')) callback();
      }),
  };
}

export interface CompactWorkspacePagesOptions {
  /** Build every page's graph at bootstrap (`false`: on first access). */
  readonly eager: boolean;
  /** With lazy pages, the page built at bootstrap (the one the editor opens). */
  readonly firstPageId?: string | null;
}

export class CompactWorkspacePages implements WorkspacePageRegistry {
  private readonly host: WorkspacePagesHost;
  private readonly doc: CompactDocument;
  private readonly options: CompactWorkspacePagesOptions;
  private readonly pages = new Map<string, WorkspacePage>();
  private readonly cacheScope = createCacheScope();
  private readonly sortedPagesCache = this.cacheScope.slot<
    readonly WorkspacePage[] | null
  >(null);
  private readonly listeners = new Set<() => void>();
  private stopObserving: (() => void) | null = null;

  constructor(
    host: WorkspacePagesHost,
    doc: CompactDocument,
    options: CompactWorkspacePagesOptions,
  ) {
    this.host = host;
    this.doc = doc;
    this.options = options;
  }

  // --- Reads ---

  getPages(): readonly WorkspacePage[] {
    if (this.sortedPagesCache.current) return this.sortedPagesCache.current;
    const sorted = [...this.pages.values()].sort((a, b) =>
      a.index < b.index ? -1 : a.index > b.index ? 1 : 0,
    );
    this.sortedPagesCache.current = sorted;
    return sorted;
  }

  getPage(id: string): WorkspacePage | undefined {
    return this.pages.get(id);
  }

  /** Pages whose graph is not built yet. */
  unloadedPageIds(): string[] {
    return [...this.pages.values()]
      .filter((page) => !page.isSceneGraphLoaded)
      .map((page) => page.id);
  }

  // --- CRUD ---

  addPage(
    name: string,
    index?: string,
    id: string = `page-${crypto.randomUUID()}`,
    role?: PageRole,
  ): string {
    if (this.doc.isLive('page', id))
      throw new Error(`[WorkspacePages] page "${id}" already exists`);
    const props: Record<string, JsonValue> = {
      [SYS_NAME]: name,
      [SYS_VERSION]: 1,
      [PAGE_EMPTY_CANVAS_INTRO_PENDING]: true,
      [SYS_PLACEMENT]: {
        parentId: null,
        index: index ?? indexAfter(this.lastPageIndex()),
      },
    };
    if (role) props[PAGE_ROLE] = role;
    this.doc.transact(this.host, () => this.createOrRevive('page', id, props));
    return id;
  }

  private createOrRevive(
    kind: 'page' | 'pageGroup',
    id: string,
    props: Record<string, JsonValue>,
  ): void {
    if (!this.doc.exists(kind, id)) {
      this.doc.create(kind, id, props);
      return;
    }
    // A removed id written again: a fresh incarnation over the same record.
    this.doc.set(kind, id, SYS_PLACEMENT, props[SYS_PLACEMENT]!);
    this.doc.untombstone(kind, id, true);
    const stale: string[] = [];
    this.doc.forEachProp(kind, id, (key) => {
      if (key !== SYS_TOMBSTONE && !(key in props)) stale.push(key);
    });
    for (const key of stale) this.doc.set(kind, id, key, undefined);
    for (const [key, value] of Object.entries(props))
      this.doc.set(kind, id, key, value);
  }

  setPageCanvasBackground(
    id: string,
    background: PageCanvasBackground | null,
  ): void {
    this.doc.transact(this.host, () => {
      if (!this.doc.isLive('page', id)) return;
      this.doc.set(
        'page',
        id,
        PAGE_CANVAS_BACKGROUND,
        background === null
          ? undefined
          : { color: background.color, pattern: background.pattern },
      );
    });
  }

  setPageDarkCanvasColor(id: string, color: string | null): void {
    this.doc.transact(this.host, () => {
      if (this.doc.isLive('page', id))
        this.doc.set('page', id, PAGE_DARK_CANVAS_COLOR, color ?? undefined);
    });
  }

  renamePage(id: string, name: string): void {
    this.doc.transact(this.host, () => {
      if (this.doc.isLive('page', id)) this.doc.set('page', id, SYS_NAME, name);
    });
  }

  reorderPages(newOrder: readonly string[]): void {
    this.doc.transact(this.host, () => {
      let prev: string | null = null;
      for (const id of newOrder) {
        if (!this.doc.isLive('page', id)) continue;
        const next = indexAfter(prev);
        this.doc.set('page', id, SYS_PLACEMENT, {
          parentId: placementOf(this.doc, 'page', id)?.parentId ?? null,
          index: next,
        });
        prev = next;
      }
    });
  }

  /**
   * Copy a page with fresh node ids: every live node's properties and text
   * body updates (a body rebuilt from the same updates is the same document),
   * with placements and in-page references remapped. A node whose parent is
   * not copied (an orphan) becomes a root of the copy.
   */
  duplicatePage(
    id: string,
    newName?: string,
    index?: string,
    groupId: string | null = null,
  ): string {
    const newPageId = `page-${crypto.randomUUID()}`;
    const doc = this.doc;
    if (!doc.isLive('page', id)) return newPageId;
    doc.loadPage(id);
    const sourceName =
      (doc.get('page', id, SYS_NAME) as string | undefined) ?? 'Untitled';
    // Parents first: walk the page's raw tree breadth first.
    const order: string[] = [];
    const queue = [...doc.pageRootIds(id)];
    const seen = new Set<string>();
    for (let at = 0; at < queue.length; at++) {
      const nodeId = queue[at]!;
      if (seen.has(nodeId)) continue;
      seen.add(nodeId);
      if (doc.isLive('node', nodeId)) order.push(nodeId);
      queue.push(...doc.rawChildIds(nodeId));
    }
    const idMap = new Map(
      order.map((nodeId) => [nodeId, crypto.randomUUID()] as const),
    );
    const pageProps: Record<string, JsonValue> = {
      [SYS_NAME]: newName ?? `${sourceName} copy`,
      [SYS_VERSION]: 1,
      [SYS_PLACEMENT]: {
        parentId: groupId,
        index: index ?? indexAfter(this.lastPageIndex()),
      },
    };
    const background = doc.get('page', id, PAGE_CANVAS_BACKGROUND);
    if (background !== undefined)
      pageProps[PAGE_CANVAS_BACKGROUND] = background;
    const darkColor = parsePageCanvasColor(
      doc.get('page', id, PAGE_DARK_CANVAS_COLOR),
    );
    if (darkColor !== null) pageProps[PAGE_DARK_CANVAS_COLOR] = darkColor;
    const role = parsePageRole(doc.get('page', id, PAGE_ROLE));
    if (role) pageProps[PAGE_ROLE] = role;
    if (order.length === 0) pageProps[PAGE_EMPTY_CANVAS_INTRO_PENDING] = true;
    doc.transact(this.host, () => {
      doc.create('page', newPageId, pageProps);
      for (const oldId of order) {
        const props: Record<string, JsonValue> = {};
        doc.forEachProp('node', oldId, (key, value) => {
          if (key !== SYS_TOMBSTONE) props[key] = value;
        });
        const placement = readPlacement(props[SYS_PLACEMENT]);
        const parent =
          placement?.parentKind === 'page'
            ? null
            : (placement?.parentId ?? null);
        const newParent = parent === null ? undefined : idMap.get(parent);
        const siblingIndex = placement?.index ?? 'a0';
        props[SYS_PLACEMENT] =
          newParent === undefined
            ? { parentId: newPageId, parentKind: 'page', index: siblingIndex }
            : { parentId: newParent, index: siblingIndex };
        for (const key of NODE_REFERENCES) {
          const target = props[key];
          if (typeof target === 'string')
            props[key] = idMap.get(target) ?? target;
        }
        for (const [key, value] of Object.entries(props)) {
          const remapped = remapPageCopyReference(key, value, (nodeId) =>
            idMap.get(nodeId),
          );
          if (remapped !== undefined) props[key] = remapped as JsonValue;
        }
        const newId = idMap.get(oldId)!;
        doc.create('node', newId, props);
        for (const update of doc.textUpdatesOf(oldId)) doc.text(newId, update);
      }
    });
    return newPageId;
  }

  /** One batch on this store: its copy is not yet split across batches. */
  async duplicatePageInSlices(
    id: string,
    _slices: WriteSlices,
    newName?: string,
    index?: string,
    groupId: string | null = null,
  ): Promise<string> {
    return this.duplicatePage(id, newName, index, groupId);
  }

  subscribePageList(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  // --- Lifecycle ---

  bootstrapInitial(): void {
    for (const id of liveIds(this.doc, 'page')) this.bootstrapPage(id);
    if (this.options.eager) {
      for (const page of this.pages.values()) void page.sceneGraph;
      this.host.componentRegistry.rebuildPages(
        [...this.pages.values()].map((page) => ({
          pageId: page.id,
          graph: page.sceneGraph,
        })),
      );
    } else {
      const first =
        (this.options.firstPageId &&
          this.pages.get(this.options.firstPageId)) ||
        this.getPages()[0];
      if (first) void first.sceneGraph;
    }
    this.stopObserving = this.doc.subscribe((change) => {
      if (!touches(change, 'page')) return;
      this.reconcile();
      this.notify();
    });
  }

  /**
   * Build the graphs of pages still unloaded, one page per idle slice; resolves
   * when every page present at the call has its graph (or the registry closed).
   */
  async loadRemainingPages(yieldToHost: () => Promise<void>): Promise<void> {
    for (const id of this.unloadedPageIds()) {
      await yieldToHost();
      if (this.stopObserving === null) return;
      const page = this.pages.get(id);
      if (page && !page.isSceneGraphLoaded) void page.sceneGraph;
    }
  }

  isPageObserverAttached(): boolean {
    return this.stopObserving !== null;
  }

  async teardown(
    attempt: (cleanup: () => void | Promise<void>) => Promise<void>,
  ): Promise<void> {
    const stop = this.stopObserving;
    this.stopObserving = null;
    if (stop) await attempt(stop);
    for (const page of this.pages.values()) await attempt(() => page.destroy());
    this.pages.clear();
    this.listeners.clear();
    this.cacheScope.dispose();
  }

  // --- Internals ---

  private bootstrapPage(id: string): void {
    const doc = this.doc;
    const record: WorkspacePageRecord = {
      id,
      get name() {
        return (doc.get('page', id, SYS_NAME) as string | undefined) ?? '';
      },
      get index() {
        return placementOf(doc, 'page', id)?.index ?? '';
      },
      get groupId() {
        return placementOf(doc, 'page', id)?.parentId ?? null;
      },
      read: (key) => doc.get('page', id, key),
      write: (key, value, origin) =>
        doc.transact(origin, () => {
          if (doc.isLive('page', id))
            doc.set('page', id, key, value as JsonValue | undefined);
        }),
      hasNodes: (graph) => graph.getRootIds().length > 0,
      observeNodes: (_graph, callback) =>
        doc.subscribeAfter(({ provenance }) => {
          if (provenance.local) callback();
        }),
    };
    const page = new WorkspacePage(
      record,
      {
        load: () =>
          new CompactSceneGraph(doc, id, {
            origin: this.host,
          }) as unknown as SceneGraph,
        onLoaded: (loaded) => {
          // Eager bootstrap rebuilds the component registry once for all pages.
          bindPageIndexes(
            this.host,
            loaded,
            !this.options.eager || this.stopObserving !== null,
          );
        },
      },
      (callback) => this.host.registerAtomicRollback(callback),
    );
    this.pages.set(id, page);
  }

  private reconcile(): void {
    const live = new Set(liveIds(this.doc, 'page'));
    for (const [id, page] of this.pages) {
      if (live.has(id)) continue;
      this.host.valueSourceIndex.removePage(id);
      this.host.componentRegistry.removePage(id);
      page.destroy();
      this.pages.delete(id);
    }
    for (const id of live) {
      if (this.pages.has(id)) continue;
      this.bootstrapPage(id);
      // A page that appears while the document is open is built at once,
      // as the Yjs registry does (its content may arrive with it).
      void this.pages.get(id)!.sceneGraph;
    }
    this.sortedPagesCache.current = null;
  }

  private notify(): void {
    this.sortedPagesCache.current = null;
    for (const cb of [...this.listeners]) cb();
  }

  private lastPageIndex(): string | null {
    const pages = this.getPages();
    return pages.length > 0 ? pages[pages.length - 1]!.index || null : null;
  }
}
