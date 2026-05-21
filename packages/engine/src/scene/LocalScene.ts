import type { BaseNode, NodeComponents, NodeId } from '../nodes/types';
import type { SceneGraphLike } from './SceneGraphLike';

export type { NodeId };

export interface LocalSceneChildEntry {
  readonly id: NodeId;
  readonly index: string;
  readonly node: BaseNode;
}

export interface LocalSceneSize {
  readonly ghosts: number;
  readonly reparents: number;
  readonly overrides: number;
  readonly hidden: number;
  readonly reorders: number;
}

/**
 * Ephemeral overlay scene — sits alongside the canonical SceneGraph without
 * ever mutating it. See spec: docs/superpowers/specs/2026-05-21-localscene-overlay-architecture-design.md
 */
export class LocalScene {
  private readonly ghosts = new Map<NodeId, BaseNode>();
  private readonly reparents = new Map<NodeId, NodeId>();
  private readonly overrides = new Map<NodeId, Partial<NodeComponents>>();
  private readonly hidden = new Set<NodeId>();
  private readonly indices = new Map<NodeId, string>();
  private readonly standaloneReorders = new Set<NodeId>();
  private readonly subscribers = new Set<() => void>();
  private readonly mainScene: SceneGraphLike;
  private enabled = true;

  constructor(mainScene: SceneGraphLike) {
    this.mainScene = mainScene;
  }

  // ─── 1. Ghost CRUD ────────────────────────────────────────────────────────

  addNode(ghost: BaseNode, parentId: NodeId | null, index?: string): void {
    // Store the node as-is when parentId already matches; otherwise create a
    // shallow copy that stamps the correct parentId so getEffectiveChildEntries
    // can locate it without mutating the caller's reference.
    const stored: BaseNode =
      ghost.parentId === parentId ? ghost : { ...ghost, parentId };
    this.ghosts.set(ghost.id, stored);
    if (index !== undefined) this.indices.set(ghost.id, index);
    this.notify();
  }

  removeNode(id: NodeId): void {
    if (this.ghosts.has(id)) {
      // Coalesce so the cascade emits exactly one subscriber notification
      // regardless of how many descendant ghosts / claimed reparents go with it.
      this.coalesce(() => {
        // Cascade-delete descendant ghosts first
        for (const candidate of [...this.ghosts.values()]) {
          if (candidate.parentId === id) this.removeNode(candidate.id);
        }
        // Release any reparent claims whose parent was this ghost
        for (const [realId, ghostParentId] of [...this.reparents]) {
          if (ghostParentId === id) {
            this.reparents.delete(realId);
            this.indices.delete(realId);
          }
        }
        this.ghosts.delete(id);
        this.indices.delete(id);
        this.notify();
      });
      return;
    }
    // Real id branch — release any overlay state keyed on it
    let touched = false;
    if (this.reparents.delete(id)) touched = true;
    if (this.overrides.delete(id)) touched = true;
    if (this.hidden.delete(id)) touched = true;
    if (this.standaloneReorders.delete(id)) touched = true;
    if (this.indices.delete(id)) touched = true;
    if (touched) this.notify();
  }

  getNode(id: NodeId): BaseNode | undefined {
    return this.ghosts.get(id);
  }

  hasGhost(id: NodeId): boolean {
    return this.ghosts.has(id);
  }

  ghostIds(): IterableIterator<NodeId> {
    return this.ghosts.keys();
  }

  // ─── 2. Reparent ─────────────────────────────────────────────────────────

  reparent(realId: NodeId, ghostParentId: NodeId, index?: string): void {
    if (!this.ghosts.has(ghostParentId)) {
      throw new Error(`LocalScene.reparent: unknown ghost parent '${ghostParentId}'`);
    }
    if (this.mainScene.getNode(realId) === undefined) return; // unknown real → no-op
    this.reparents.set(realId, ghostParentId);
    if (index !== undefined) this.indices.set(realId, index);
    this.notify();
  }

  releaseReparent(realId: NodeId): void {
    if (!this.reparents.delete(realId)) return;
    this.indices.delete(realId);
    this.notify();
  }

  isReparented(realId: NodeId): boolean {
    return this.reparents.has(realId);
  }

  reparentedIds(): IterableIterator<NodeId> {
    return this.reparents.keys();
  }

  // ─── 3. Override ─────────────────────────────────────────────────────────

  override(realId: NodeId, patch: Partial<NodeComponents>): void {
    if (this.mainScene.getNode(realId) === undefined) return;
    const existing = this.overrides.get(realId);
    const merged: Partial<NodeComponents> = existing
      ? mergeComponentPatches(existing, patch)
      : { ...patch };
    this.overrides.set(realId, merged);
    this.notify();
  }

  releaseOverride(realId: NodeId): void {
    if (!this.overrides.delete(realId)) return;
    this.notify();
  }

  isOverridden(realId: NodeId): boolean {
    return this.overrides.has(realId);
  }

  overriddenIds(): IterableIterator<NodeId> {
    return this.overrides.keys();
  }

  // ─── 4. Hide ─────────────────────────────────────────────────────────────

  hide(realId: NodeId): void {
    if (this.ghosts.has(realId)) return; // hide only applies to reals
    if (this.mainScene.getNode(realId) === undefined) return;
    if (this.hidden.has(realId)) return; // idempotent
    this.hidden.add(realId);
    this.notify();
  }

  unhide(realId: NodeId): void {
    if (!this.hidden.delete(realId)) return;
    this.notify();
  }

  isHidden(realId: NodeId): boolean {
    return this.hidden.has(realId);
  }

  hiddenIds(): IterableIterator<NodeId> {
    return this.hidden.values();
  }

  // ─── 5. Reorder ──────────────────────────────────────────────────────────

  reorder(realId: NodeId, index: string): void {
    if (this.mainScene.getNode(realId) === undefined) return;
    this.indices.set(realId, index);
    this.standaloneReorders.add(realId);
    this.notify();
  }

  releaseReorder(realId: NodeId): void {
    if (!this.standaloneReorders.delete(realId)) return;
    // Only clear the index if no other mechanic owns it
    if (!this.reparents.has(realId) && !this.ghosts.has(realId)) {
      this.indices.delete(realId);
    }
    this.notify();
  }

  isReordered(realId: NodeId): boolean {
    return this.standaloneReorders.has(realId);
  }

  reorderedIds(): IterableIterator<NodeId> {
    return this.standaloneReorders.values();
  }

  private suspendNotify = 0;
  private dirtyDuringSuspend = false;

  private notify(): void {
    if (this.suspendNotify > 0) {
      this.dirtyDuringSuspend = true;
      return;
    }
    for (const cb of this.subscribers) {
      try { cb(); } catch (e) { console.error('[LocalScene] subscriber threw', e); }
    }
  }

  private coalesce(fn: () => void): void {
    this.suspendNotify++;
    try {
      fn();
    } finally {
      this.suspendNotify--;
      if (this.suspendNotify === 0 && this.dirtyDuringSuspend) {
        this.dirtyDuringSuspend = false;
        this.notify();
      }
    }
  }

  // ─── Queries — renderer-facing (effective view) ──────────────────────────

  getEffectiveNode(id: NodeId): BaseNode | undefined {
    if (!this.enabled) return this.mainScene.getNode(id);
    const ghost = this.ghosts.get(id);
    if (ghost) return ghost;
    if (this.hidden.has(id)) return undefined;
    const real = this.mainScene.getNode(id);
    if (!real) return undefined;
    const patch = this.overrides.get(id);
    if (!patch) return real;
    return {
      ...real,
      components: mergeComponentPatches(real.components, patch) as BaseNode['components'],
    };
  }

  getEffectiveParentId(id: NodeId): NodeId | null | undefined {
    if (!this.enabled) {
      const node = this.mainScene.getNode(id);
      return node ? node.parentId : undefined;
    }
    const ghost = this.ghosts.get(id);
    if (ghost) return ghost.parentId;
    const claim = this.reparents.get(id);
    if (claim !== undefined) return claim;
    const real = this.mainScene.getNode(id);
    return real ? real.parentId : undefined;
  }

  getEffectiveChildEntries(parentId: NodeId | null): readonly LocalSceneChildEntry[] {
    if (!this.enabled) {
      return this.mainScene
        .getChildEntries(parentId)
        .map((e) => ({ id: e.id, index: e.index, node: this.mainScene.getNode(e.id)! }));
    }

    const entries: { id: NodeId; index: string; node: BaseNode }[] = [];

    // Real children of this parent — minus hidden, minus reparented-elsewhere
    for (const re of this.mainScene.getChildEntries(parentId)) {
      if (this.hidden.has(re.id)) continue;
      if (this.reparents.has(re.id)) continue;
      const node = this.getEffectiveNode(re.id);
      if (!node) continue;
      const idx = this.standaloneReorders.has(re.id)
        ? this.indices.get(re.id)!
        : re.index;
      entries.push({ id: re.id, index: idx, node });
    }

    // Ghost children whose parentId === parentId
    for (const ghost of this.ghosts.values()) {
      if (ghost.parentId !== parentId) continue;
      entries.push({
        id: ghost.id,
        index: this.indices.get(ghost.id) ?? '',
        node: ghost,
      });
    }

    // Real children reparented INTO this parent
    for (const [realId, ghostParentId] of this.reparents) {
      if (ghostParentId !== parentId) continue;
      if (this.hidden.has(realId)) continue;
      const node = this.getEffectiveNode(realId);
      if (!node) continue;
      entries.push({
        id: realId,
        index: this.indices.get(realId) ?? '',
        node,
      });
    }

    entries.sort((a, b) => (a.index < b.index ? -1 : a.index > b.index ? 1 : 0));
    return entries;
  }

  isEmpty(): boolean {
    return (
      this.ghosts.size === 0 &&
      this.reparents.size === 0 &&
      this.overrides.size === 0 &&
      this.hidden.size === 0 &&
      this.standaloneReorders.size === 0
    );
  }

  size(): LocalSceneSize {
    return {
      ghosts: this.ghosts.size,
      reparents: this.reparents.size,
      overrides: this.overrides.size,
      hidden: this.hidden.size,
      reorders: this.standaloneReorders.size,
    };
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  // ─── Lifecycle ─────────────────────────────────────────────────────────────

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.notify();
  }

  clear(): void {
    if (this.isEmpty()) return;
    this.ghosts.clear();
    this.reparents.clear();
    this.overrides.clear();
    this.hidden.clear();
    this.standaloneReorders.clear();
    this.indices.clear();
    this.notify();
  }

  subscribe(cb: () => void): () => void {
    this.subscribers.add(cb);
    return () => { this.subscribers.delete(cb); };
  }

  handleRealNodeRemoved(realId: NodeId): void {
    this.coalesce(() => {
      let touched = false;
      if (this.reparents.delete(realId)) touched = true;
      if (this.overrides.delete(realId)) touched = true;
      if (this.hidden.delete(realId)) touched = true;
      if (this.standaloneReorders.delete(realId)) touched = true;
      if (this.indices.delete(realId)) touched = true;
      // Cascade-delete ghosts whose parentId was the removed real
      for (const ghost of [...this.ghosts.values()]) {
        if (ghost.parentId === realId) {
          this.removeNode(ghost.id);
          touched = true;
        }
      }
      // Route through notify() so the suspend bookkeeping coalesces correctly
      // (one subscriber notification on coalesce-end regardless of cascade size).
      if (touched) this.notify();
    });
  }
}

function mergeComponentPatches(
  a: Partial<NodeComponents>,
  b: Partial<NodeComponents>,
): Partial<NodeComponents> {
  const out: Record<string, unknown> = { ...a };
  for (const [key, value] of Object.entries(b)) {
    const prev = out[key];
    if (
      prev !== undefined &&
      value !== undefined &&
      typeof prev === 'object' &&
      typeof value === 'object' &&
      !Array.isArray(prev) &&
      !Array.isArray(value)
    ) {
      out[key] = { ...(prev as object), ...(value as object) };
    } else {
      out[key] = value;
    }
  }
  return out as Partial<NodeComponents>;
}
