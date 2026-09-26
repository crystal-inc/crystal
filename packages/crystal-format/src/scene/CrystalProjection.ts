import type { WorkspaceDoc } from '@repo/workspace';
import { parentKey } from '../model/document';
import type { CrystalDocument, CrystalNode, CrystalPage, ParentKey } from '../model/types';
import { fromSceneGraph } from './fromWorkspace';
import { crystalNodeFromBaseNode } from './nodeConversion';
import { tokenSetsFromStore } from './tokensConversion';

type Listener = (doc: CrystalDocument, changedIds: ReadonlySet<string>) => void;

/**
 * Live, incrementally updated `CrystalDocument` over a `WorkspaceDoc`. Subscribes to
 * page list changes, each page's scene graph, and the token store, and keeps its own
 * `nodes` / `childOrder` maps in sync — a change batch touching k nodes costs
 * O(k + affected sibling lists), never a full re-projection.
 *
 * `current()` is a cached, immutable snapshot: cheap to call repeatedly between
 * changes, and rebuilt (copying the two Maps once) only the first time it's asked
 * for after a change. Per-node print caching is deliberately out of scope here —
 * see stage 3.
 */
export class CrystalProjection {
  private readonly nodes = new Map<string, CrystalNode>();
  private readonly childOrder = new Map<ParentKey, string[]>();
  private pages: CrystalPage[] = [];
  private tokens: Pick<CrystalDocument, 'tokenSets' | 'themeGroups' | 'baseFontSize'>;
  private snapshot: CrystalDocument | null = null;
  private readonly pageSubscriptions = new Map<string, () => void>();
  private readonly listeners = new Set<Listener>();
  private readonly disposers: (() => void)[] = [];
  private _revision = 0;

  private constructor(private readonly workspace: WorkspaceDoc) {
    this.tokens = tokenSetsFromStore(workspace.tokenStore);
    this.syncPages(new Set());
    this.disposers.push(workspace.subscribePages(() => this.syncPages(new Set(), true)));
    this.disposers.push(
      workspace.tokenStore.subscribe(() => {
        this.tokens = tokenSetsFromStore(this.workspace.tokenStore);
        this.commit(new Set());
      }),
    );
  }

  static attach(workspace: WorkspaceDoc): CrystalProjection {
    return new CrystalProjection(workspace);
  }

  get revision(): number {
    return this._revision;
  }

  current(): CrystalDocument {
    if (!this.snapshot) {
      this.snapshot = {
        version: 1,
        baseFontSize: this.tokens.baseFontSize,
        tokenSets: this.tokens.tokenSets,
        themeGroups: this.tokens.themeGroups,
        pages: this.pages,
        nodes: new Map(this.nodes),
        childOrder: new Map([...this.childOrder].map(([key, ids]) => [key, [...ids]])),
      };
    }
    return this.snapshot;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  destroy(): void {
    for (const dispose of this.pageSubscriptions.values()) dispose();
    this.pageSubscriptions.clear();
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
    this.listeners.clear();
  }

  private commit(changed: Set<string>): void {
    this.snapshot = null;
    this._revision += 1;
    const doc = this.current();
    for (const listener of this.listeners) listener(doc, changed);
  }

  /** Reconcile the page list: subscribe new pages (loading their nodes), drop removed pages (and their nodes). */
  private syncPages(changed: Set<string>, notify = false): void {
    const live = this.workspace.getPages();
    this.pages = live.map((page) => ({ id: page.id, name: page.name }));
    const liveIds = new Set(live.map((page) => page.id));
    for (const [pageId, dispose] of this.pageSubscriptions) {
      if (liveIds.has(pageId)) continue;
      dispose();
      this.pageSubscriptions.delete(pageId);
      for (const root of [...(this.childOrder.get(parentKey(pageId, null)) ?? [])]) this.dropSubtree(root, changed);
      this.childOrder.delete(parentKey(pageId, null));
    }
    for (const page of live) {
      if (this.pageSubscriptions.has(page.id)) continue;
      const loaded = fromSceneGraph(page.sceneGraph, page.id, {
        version: 1,
        baseFontSize: 16,
        tokenSets: [],
        themeGroups: [],
        pages: [],
        nodes: new Map(),
        childOrder: new Map(),
      });
      for (const [id, node] of loaded.nodes) {
        this.nodes.set(id, node);
        changed.add(id);
      }
      for (const [key, ids] of loaded.childOrder) this.childOrder.set(key, [...ids]);
      this.pageSubscriptions.set(
        page.id,
        page.sceneGraph.subscribeAll((dirty) => this.onNodesChanged(page.id, dirty)),
      );
    }
    if (notify) this.commit(changed);
  }

  private dropSubtree(id: string, changed: Set<string>): void {
    const stack = [id];
    while (stack.length) {
      const current = stack.pop()!;
      for (const child of this.childOrder.get(`node:${current}`) ?? []) stack.push(child);
      this.childOrder.delete(`node:${current}`);
      if (this.nodes.delete(current)) changed.add(current);
    }
  }

  private onNodesChanged(pageId: string, dirty: ReadonlySet<string>): void {
    const page = this.workspace.getPage(pageId);
    if (!page) return;
    const graph = page.sceneGraph;
    const changed = new Set<string>();
    const parentsToRefresh = new Set<ParentKey>();
    for (const id of dirty) {
      const previous = this.nodes.get(id);
      if (previous) parentsToRefresh.add(parentKey(previous.pageId, previous.parentId));
      const node = graph.getNode(id);
      if (node) {
        this.nodes.set(id, crystalNodeFromBaseNode(node, pageId));
        parentsToRefresh.add(parentKey(pageId, node.parentId));
        changed.add(id);
      } else if (previous) {
        this.dropSubtree(id, changed);
      }
    }
    for (const key of parentsToRefresh) {
      const parentId = key.startsWith('page:') ? null : key.slice('node:'.length);
      if (parentId !== null && !graph.getNode(parentId)) {
        this.childOrder.delete(key);
        continue;
      }
      const ids = [...graph.getChildIds(parentId)];
      if (ids.length === 0) this.childOrder.delete(key);
      else this.childOrder.set(key, ids);
    }
    this.commit(changed);
  }
}
