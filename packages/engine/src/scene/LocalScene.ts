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
  private enabled = true;

  constructor(private readonly mainScene: SceneGraphLike) {}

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

  private notify(): void {
    for (const cb of this.subscribers) {
      try { cb(); } catch (e) { console.error('[LocalScene] subscriber threw', e); }
    }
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
