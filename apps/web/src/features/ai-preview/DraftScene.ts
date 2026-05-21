import type { NodeId } from '@repo/engine';
import type { DraftEvent, DraftNode, OverrideEntry } from './DraftScene.types';

export class DraftScene {
  private readonly nodes = new Map<NodeId, DraftNode>();
  private readonly overrides: OverrideEntry[] = [];
  private readonly virtualParents = new Map<NodeId, NodeId | null>();
  private readonly listeners = new Set<(e: DraftEvent) => void>();
  private pendingAdded = new Set<NodeId>();
  private pendingRemoved = new Set<NodeId>();
  private pendingChanged = new Set<NodeId>();
  private flushScheduled = false;
  /** Memoised override index — invalidated on addOverride/removeOverride/clear. */
  private overridesByNodeIdCache: Map<NodeId, OverrideEntry[]> | null = null;

  // ── draft nodes ────────────────────────────────────────────────
  addDraftNode(node: DraftNode): void {
    this.nodes.set(node.node.id, node);
    this.markAdded(node.node.id);
  }

  removeDraftNode(id: NodeId): void {
    if (this.nodes.delete(id)) this.markRemoved(id);
  }

  // ── overrides ──────────────────────────────────────────────────
  addOverride(entry: OverrideEntry): void {
    this.overrides.push(entry);
    this.overridesByNodeIdCache = null;
    this.markChanged(entry.nodeId);
  }

  removeOverride(id: NodeId, kind: OverrideEntry['kind'], key?: string): void {
    for (let i = this.overrides.length - 1; i >= 0; i--) {
      const o = this.overrides[i];
      if (o.nodeId !== id || o.kind !== kind) continue;
      if (key !== undefined && o.kind === 'variable-binding-override' && o.key !== key) continue;
      this.overrides.splice(i, 1);
    }
    this.overridesByNodeIdCache = null;
    this.markChanged(id);
  }

  // ── virtual reparents ──────────────────────────────────────────
  setVirtualParent(realNodeId: NodeId, newParentId: NodeId | null): void {
    this.virtualParents.set(realNodeId, newParentId);
    this.markChanged(realNodeId);
  }

  clearVirtualParent(realNodeId: NodeId): void {
    if (this.virtualParents.delete(realNodeId)) this.markChanged(realNodeId);
  }

  // ── lifecycle ──────────────────────────────────────────────────
  handleRealNodeRemoved(realNodeId: NodeId): void {
    // Cascade: drop ghost children whose parentId points at the removed real node.
    for (const [id, n] of this.nodes) {
      if (n.node.parentId === realNodeId) {
        this.nodes.delete(id);
        this.markRemoved(id);
      }
    }
    // Drop overrides on the removed node.
    for (let i = this.overrides.length - 1; i >= 0; i--) {
      if (this.overrides[i].nodeId === realNodeId) this.overrides.splice(i, 1);
    }
    this.overridesByNodeIdCache = null;
    // Drop virtual reparents for or into the removed node.
    if (this.virtualParents.delete(realNodeId)) this.markChanged(realNodeId);
    for (const [child, parent] of this.virtualParents) {
      if (parent === realNodeId) {
        this.virtualParents.delete(child);
        this.markChanged(child);
      }
    }
  }

  clear(): void {
    const removed = [...this.nodes.keys()];
    this.nodes.clear();
    this.overrides.length = 0;
    this.overridesByNodeIdCache = null;
    this.virtualParents.clear();
    for (const id of removed) this.markRemoved(id);
  }

  // ── reads ──────────────────────────────────────────────────────
  ghostIds(): ReadonlySet<NodeId> {
    return new Set(this.nodes.keys());
  }

  draftChildrenOf(parentId: NodeId): readonly DraftNode[] {
    const out: DraftNode[] = [];
    for (const n of this.nodes.values()) {
      if (n.node.parentId === parentId) out.push(n);
    }
    return out;
  }

  virtuallyReparentedChildrenOf(parentId: NodeId): readonly NodeId[] {
    const out: NodeId[] = [];
    for (const [child, p] of this.virtualParents) if (p === parentId) out.push(child);
    return out;
  }

  virtualParentOf(realNodeId: NodeId): NodeId | null | undefined {
    return this.virtualParents.get(realNodeId);
  }

  overridesFor(realNodeId: NodeId): readonly OverrideEntry[] {
    return this.overrides.filter((o) => o.nodeId === realNodeId);
  }

  snapshot() {
    return {
      nodes: new Map(this.nodes),
      overrides: this.overrides.slice(),
      virtualParents: new Map(this.virtualParents),
    };
  }

  // ── direct read-only accessors (no copy — treat as read-only) ──
  nodesMap(): ReadonlyMap<NodeId, DraftNode> {
    return this.nodes;
  }

  overridesArray(): readonly OverrideEntry[] {
    return this.overrides;
  }

  virtualParentsMap(): ReadonlyMap<NodeId, NodeId | null> {
    return this.virtualParents;
  }

  /** Memoised index: nodeId → overrides for that node. Invalidated on mutation. */
  overridesByNodeId(): ReadonlyMap<NodeId, OverrideEntry[]> {
    if (this.overridesByNodeIdCache) return this.overridesByNodeIdCache;
    const map = new Map<NodeId, OverrideEntry[]>();
    for (const o of this.overrides) {
      let bucket = map.get(o.nodeId);
      if (!bucket) {
        bucket = [];
        map.set(o.nodeId, bucket);
      }
      bucket.push(o);
    }
    this.overridesByNodeIdCache = map;
    return map;
  }

  // ── subscription ───────────────────────────────────────────────
  subscribe(cb: (e: DraftEvent) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  // ── internal ───────────────────────────────────────────────────
  private markAdded(id: NodeId): void {
    this.pendingRemoved.delete(id);
    this.pendingAdded.add(id);
    this.scheduleFlush();
  }

  private markRemoved(id: NodeId): void {
    this.pendingAdded.delete(id);
    this.pendingChanged.delete(id);
    this.pendingRemoved.add(id);
    this.scheduleFlush();
  }

  private markChanged(id: NodeId): void {
    if (!this.pendingAdded.has(id) && !this.pendingRemoved.has(id)) this.pendingChanged.add(id);
    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.flushScheduled) return;
    this.flushScheduled = true;
    queueMicrotask(() => this.flush());
  }

  private flush(): void {
    this.flushScheduled = false;
    if (this.pendingAdded.size === 0 && this.pendingRemoved.size === 0 && this.pendingChanged.size === 0) return;
    const evt: DraftEvent = {
      added: [...this.pendingAdded],
      removed: [...this.pendingRemoved],
      changed: [...this.pendingChanged],
    };
    this.pendingAdded.clear();
    this.pendingRemoved.clear();
    this.pendingChanged.clear();
    for (const l of this.listeners) l(evt);
  }
}
