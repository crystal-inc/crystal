import type { SceneGraphLike } from '@repo/engine/scene';
import type { ProgramDefinition } from '@repo/paint';
import type { CrystalWorkspace } from './CrystalWorkspace';
import { documentEquals, parentKey } from '../model/document';
import type {
  CrystalDocument,
  CrystalNode,
  CrystalPage,
  ParentKey,
} from '../model/types';
import { canonicalProgramDefinition } from '../model/programs';
import { PersistentMap } from '@repo/shared';
import {
  fromSceneGraph,
  fromWorkspace,
  programsFromRegistry,
} from './fromWorkspace';
import { crystalNodeFromBaseNode } from './nodeConversion';
import { tokenSetsFromStore } from './tokensConversion';

type Listener = (doc: CrystalDocument, changedIds: ReadonlySet<string>) => void;

/** A retained immutable snapshot must not keep its projection and workspace alive. */
const snapshotOwners = new WeakMap<
  CrystalDocument,
  WeakRef<CrystalProjection>
>();

/** Which page's graph a sibling-list key (`page:X` / `node:P`) actually resolves against. */
interface ResolvedParent {
  readonly pageId: string;
  readonly graph: SceneGraphLike;
}

/**
 * Live, incrementally updated `CrystalDocument` over a `WorkspaceDoc`. Subscribes to
 * page list changes, each page's scene graph, and the token store, and keeps its own
 * `nodes` / `childOrder` maps in sync: a change batch touching k nodes costs
 * O(k + affected sibling lists), never a full re-projection.
 *
 * `current()` is a cached, immutable snapshot: cheap to call repeatedly between
 * changes, and rebuilt only the first time it's asked for after a change. Its maps
 * share structure with the previous snapshot, so publishing one costs the changes
 * since, not the document. Per-node print caching is deliberately out of scope here;
 * see stage 3.
 */
export class CrystalProjection {
  // At most the immediately preceding edge, owned by this projection. No
  // history retention and no reliance on clocks from unrelated projections.
  private previous: WeakRef<CrystalDocument> | undefined;
  private changedIds: readonly string[] = [];

  static changedSince(
    before: CrystalDocument,
    after: CrystalDocument,
  ): readonly string[] | undefined {
    if (before === after) return [];
    const owner = snapshotOwners.get(after)?.deref();
    if (
      !owner ||
      owner.destroyed ||
      owner.snapshot !== after ||
      owner.previous?.deref() !== before ||
      owner.needsOwnershipCheck
    )
      return;
    return owner.changedIds;
  }

  private readonly ownerRef = new WeakRef(this);
  private readonly nodes = new PersistentMap<string, CrystalNode>();
  /** Sibling lists are replaced, never mutated in place: snapshots share them. */
  private readonly childOrder = new PersistentMap<
    ParentKey,
    readonly string[]
  >();
  private pages: CrystalPage[] = [];
  /** In id order; a change re-reads only the ids it touched. */
  private programs: ReadonlyMap<string, ProgramDefinition>;
  private tokens: Pick<
    CrystalDocument,
    'tokenSets' | 'themeGroups' | 'baseFontSize'
  >;
  private snapshot: CrystalDocument | null = null;
  private readonly pageSubscriptions = new Map<string, () => void>();
  private readonly listeners = new Set<Listener>();
  private readonly disposers: (() => void)[] = [];
  /**
   * A cross-page move (`applyPatch`'s `move` op) adds the whole subtree to the target
   * page's graph PARENTS-FIRST and removes it from the source graph only once every add
   * has landed, so a moved id reaches this class as separate observer batches on TWO
   * different `SceneGraph`s, and by the time the source's removal batch fires, this id's
   * `nodes` record already points at the new page. This map remembers, per moved id, the
   * sibling-list key it used to sit under on the page it's LEAVING: resolved (with that
   * page's own now-post-removal `getChildIds`) and cleared the moment the source graph
   * actually confirms the drop, never touched for an ordinary same-page move.
   */
  private readonly pendingSourceCleanup = new Map<string, ParentKey>();
  // The global format map can lose a record or sibling list when two page graphs
  // hold the same id. Keep the existing projection semantics for those legacy files.
  private needsOwnershipCheck = false;
  private lastOwnershipCheck = -1;
  private _revision = 0;
  private destroyed = false;
  private readonly workspace: CrystalWorkspace;

  private constructor(workspace: CrystalWorkspace) {
    this.workspace = workspace;
    this.tokens = tokenSetsFromStore(workspace.tokenStore);
    this.programs = programsFromRegistry(workspace.programs);
    this.syncPages(new Set());
    this.disposers.push(
      workspace.subscribePages(() => this.syncPages(new Set(), true)),
    );
    this.disposers.push(
      workspace.programs.subscribe((ids) => this.onProgramsChanged(ids)),
    );
    this.disposers.push(
      workspace.tokenStore.subscribe(() => {
        this.tokens = tokenSetsFromStore(this.workspace.tokenStore);
        this.commit(new Set());
      }),
    );
  }

  static attach(workspace: CrystalWorkspace): CrystalProjection {
    return new CrystalProjection(workspace);
  }

  get revision(): number {
    return this._revision;
  }

  /**
   * The `WorkspaceDoc.getRevision()` of the state `doc` shows, while `doc` is still the current
   * snapshot of a live projection: another document at that revision holds exactly this design.
   * `undefined` for any other document, including an edited copy, a superseded snapshot or a view without revision proof.
   */
  static revisionOf(doc: CrystalDocument): string | undefined {
    const owner = snapshotOwners.get(doc)?.deref();
    if (
      !owner ||
      owner.destroyed ||
      owner.snapshot !== doc ||
      owner.workspace.hasUnpublishedChanges !== false
    )
      return;
    if (!owner.canProveNodeOwnership(doc)) return;
    return owner.workspace.getRevision();
  }

  /** Ordinary writes never scan the workspace. Only a requested proof after ids crossed
   * pages checks whether the surviving projection matches a fresh traversal. A genuine
   * cross-page move regains its cheap proof; a divergent legacy snapshot keeps its text. */
  private canProveNodeOwnership(doc: CrystalDocument): boolean {
    if (!this.needsOwnershipCheck) return true;
    if (this.lastOwnershipCheck === this._revision) return false;
    this.lastOwnershipCheck = this._revision;
    // A shadowed or missing record leaves fewer global ids than physical nodes.
    let count = 0;
    for (const { sceneGraph } of this.workspace.getPages())
      count += sceneGraph.getNodeCount?.() ?? sceneGraph.getAllNodes().size;
    if (count !== doc.nodes.size) return false;
    const fresh = fromWorkspace(this.workspace);
    if (fresh.nodes.size !== count || !documentEquals(doc, fresh)) return false;
    this.needsOwnershipCheck = false;
    return true;
  }

  current(): CrystalDocument {
    if (!this.snapshot) {
      this.snapshot = {
        version: 1,
        baseFontSize: this.tokens.baseFontSize,
        tokenSets: this.tokens.tokenSets,
        themeGroups: this.tokens.themeGroups,
        programs: this.programs,
        pages: this.pages,
        nodes: this.nodes.snapshot(),
        childOrder: this.childOrder.snapshot(),
      };
      snapshotOwners.set(this.snapshot, this.ownerRef);
    }
    return this.snapshot;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  destroy(): void {
    this.destroyed = true;
    for (const dispose of this.pageSubscriptions.values()) dispose();
    this.pageSubscriptions.clear();
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
    this.listeners.clear();
  }

  private commit(changed: Set<string>): void {
    this.previous = this.snapshot ? new WeakRef(this.snapshot) : undefined;
    this.changedIds = [...changed];
    this.snapshot = null;
    this._revision += 1;
    const doc = this.current();
    for (const listener of this.listeners) listener(doc, changed);
  }

  /** Re-read the definitions a registry change touched; the rest keep their records. */
  private onProgramsChanged(ids: readonly string[]): void {
    const next = new Map(this.programs);
    let added = false;
    for (const id of ids) {
      const def = this.workspace.programs.get(id);
      if (def) {
        added ||= !next.has(id);
        next.set(id, canonicalProgramDefinition(def));
      } else next.delete(id);
    }
    // Ids stay in id order: only a newly added id needs the map re-sorted.
    this.programs = added
      ? new Map([...next].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : next;
    this.commit(new Set());
  }

  /** Reconcile the page list: subscribe new pages (loading their nodes), drop removed pages (and their nodes). */
  private syncPages(changed: Set<string>, notify = false): void {
    const live = this.workspace.getPages();
    this.pages = live.map((page) => ({
      id: page.id,
      name: page.name,
      ...(page.role ? { role: page.role } : {}),
    }));
    const liveIds = new Set(live.map((page) => page.id));
    for (const [pageId, dispose] of this.pageSubscriptions) {
      if (liveIds.has(pageId)) continue;
      dispose();
      this.pageSubscriptions.delete(pageId);
      for (const root of [
        ...(this.childOrder.get(parentKey(pageId, null)) ?? []),
      ])
        this.dropSubtree(root, pageId, changed);
      this.childOrder.delete(parentKey(pageId, null));
    }
    for (const page of live) {
      if (this.pageSubscriptions.has(page.id)) continue;
      const loaded = fromSceneGraph(page.sceneGraph, page.id, {
        version: 1,
        baseFontSize: 16,
        tokenSets: [],
        themeGroups: [],
        programs: new Map(),
        pages: [],
        nodes: new Map(),
        childOrder: new Map(),
      });
      for (const [id, node] of loaded.nodes) {
        if (this.nodes.has(id)) this.needsOwnershipCheck = true;
        this.nodes.set(id, node);
        changed.add(id);
      }
      for (const [key, ids] of loaded.childOrder) this.childOrder.set(key, ids);
      this.pageSubscriptions.set(
        page.id,
        page.sceneGraph.subscribeAll((dirty) =>
          this.onNodesChanged(page.id, dirty),
        ),
      );
    }
    if (notify) this.commit(changed);
  }

  /**
   * Drop `id` and its whole (locally tracked) subtree from `pageId`'s side of the
   * projection. A node whose record already belongs to a DIFFERENT page (re-homed there
   * by an earlier batch, e.g. mid cross-page move) is left untouched: its record and its
   * own children list are correct for that other page, and neither this call nor its
   * recursion into descendants owns them any more. The child lists walked here are the
   * projection's, i.e. from before the batch: with `graph` (the page's graph after it), a
   * descendant the graph still holds escaped the removed subtree in the same batch and is
   * kept with its own subtree.
   */
  private dropSubtree(
    id: string,
    pageId: string,
    changed: Set<string>,
    graph?: SceneGraphLike,
  ): void {
    const stack = [id];
    while (stack.length) {
      const current = stack.pop()!;
      const record = this.nodes.get(current);
      if (record && record.pageId !== pageId) continue;
      // Escaped in this batch: its record and child list stay (the dirty set refreshes it).
      if (current !== id && graph?.getNode(current)) continue;
      for (const child of this.childOrder.get(`node:${current}`) ?? [])
        stack.push(child);
      this.childOrder.delete(`node:${current}`);
      this.pendingSourceCleanup.delete(current);
      if (this.nodes.delete(current)) changed.add(current);
    }
  }

  /**
   * Resolve which page's graph actually owns the sibling list named by `key`, verifying
   * the parent still exists there rather than trusting a possibly-stale record. `page:X`
   * keys carry their page id directly; `node:P` keys go through `this.nodes.get(P)`'s
   * recorded page first (kept fresh as records update), fall back to the batch's own page
   * (a brand-new parent may not have a record yet), then to a lookup across every page
   * (a cross-page move can transiently leave neither of the cheaper answers correct).
   * Returns `null` when the parent no longer exists anywhere.
   */
  private resolveParentGraph(
    key: ParentKey,
    batchPageId: string,
  ): ResolvedParent | null {
    if (key.startsWith('page:')) {
      const pageId = key.slice('page:'.length);
      const page = this.workspace.getPage(pageId);
      return page ? { pageId, graph: page.sceneGraph } : null;
    }
    const parentId = key.slice('node:'.length);
    const recordedPageId = this.nodes.get(parentId)?.pageId;
    if (recordedPageId !== undefined) {
      const page = this.workspace.getPage(recordedPageId);
      if (page?.sceneGraph.getNode(parentId))
        return { pageId: recordedPageId, graph: page.sceneGraph };
    }
    const batchPage = this.workspace.getPage(batchPageId);
    if (batchPage?.sceneGraph.getNode(parentId))
      return { pageId: batchPageId, graph: batchPage.sceneGraph };
    for (const page of this.workspace.getPages()) {
      if (page.sceneGraph.getNode(parentId))
        return { pageId: page.id, graph: page.sceneGraph };
    }
    return null;
  }

  private onNodesChanged(pageId: string, dirty: ReadonlySet<string>): void {
    const page = this.workspace.getPage(pageId);
    if (!page) return;
    const graph = page.sceneGraph;
    const changed = new Set<string>();
    const parentsToRefresh = new Set<ParentKey>();
    for (const id of dirty) {
      const previous = this.nodes.get(id);
      if (previous)
        parentsToRefresh.add(parentKey(previous.pageId, previous.parentId));
      const node = graph.getNode(id);
      if (node) {
        if (previous && previous.pageId !== pageId) {
          this.needsOwnershipCheck = true;
          // Landed here from another page's graph: remember the sibling-list key it's
          // leaving behind so it gets a second, accurate refresh once that source graph
          // confirms the drop (its `getChildIds` is still pre-removal right now).
          this.pendingSourceCleanup.set(
            id,
            parentKey(previous.pageId, previous.parentId),
          );
        }
        this.nodes.set(id, crystalNodeFromBaseNode(node, pageId));
        parentsToRefresh.add(parentKey(pageId, node.parentId));
        changed.add(id);
      } else if (previous) {
        if (previous.pageId === pageId) {
          this.dropSubtree(id, pageId, changed, graph);
        } else {
          // The record already belongs to another page: this id moved away earlier in
          // the same cross-page operation, and this deletion is only the source graph
          // catching up. Leave the (already correct, new-page) record alone; resolve
          // whichever sibling list on THIS page it used to sit in, if still pending.
          const staleKey = this.pendingSourceCleanup.get(id);
          if (staleKey) {
            parentsToRefresh.add(staleKey);
            this.pendingSourceCleanup.delete(id);
          }
        }
      }
    }
    for (const key of parentsToRefresh) {
      const resolved = this.resolveParentGraph(key, pageId);
      if (!resolved) {
        this.childOrder.delete(key);
        continue;
      }
      const parentId = key.startsWith('page:')
        ? null
        : key.slice('node:'.length);
      const ids = [...resolved.graph.getChildIds(parentId)];
      if (ids.length === 0) this.childOrder.delete(key);
      else this.childOrder.set(key, ids);
    }
    this.commit(changed);
  }
}
