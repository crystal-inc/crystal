import type { BaseNode, NodeComponents, NodeId } from '../nodes/types';
import type { SceneGraphLike } from './SceneGraphLike';

export type { NodeId };
export type LocalSceneOverrideOwner = string | symbol;

/** Stable layer used by legacy callers that do not provide an explicit owner. */
const UNOWNED_OVERRIDE_OWNER = Symbol('local-scene-unowned-override');

/**
 * Component patch where each top-level component slot accepts a partial value.
 *
 * The runtime deep-merges per-component patches onto the existing values
 * (see `mergeComponentPatches` below), so callers can write
 * `{ transform: { x: 50 } }` to update a single field. The type mirrors that
 * behaviour by allowing `Partial<NodeComponents[K]>` per slot for object
 * components (every component is currently an object).
 *
 * `NonNullable` strips the `undefined` that OPTIONAL components carry in
 * `NodeComponents` (e.g. `text?: TextComponent`). Without it the
 * `extends object` check fails for `TextComponent | undefined` and the slot
 * collapses to the full component, rejecting valid single-field patches like
 * `{ text: { doc } }`.
 */
export type LocalSceneComponentPatch = {
  [K in keyof NodeComponents]?: NonNullable<NodeComponents[K]> extends object
    ? Partial<NonNullable<NodeComponents[K]>>
    : NonNullable<NodeComponents[K]>;
};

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
 * ever mutating it.
 */
export class LocalScene {
  private readonly ghosts = new Map<NodeId, BaseNode>();
  // Value is the claimed parent: a ghost id, a real id, or `null` for the
  // document root (preview a node moving OUT of its committed frame to root).
  private readonly reparents = new Map<NodeId, NodeId | null>();
  private readonly overrides = new Map<NodeId, Partial<NodeComponents>>();
  /**
   * Independent producer layers behind the effective per-node override. Keeping
   * the layers (rather than only the last owner) lets a superseding preview be
   * released without destroying an older concurrent producer's patch.
   */
  private readonly overrideLayers = new Map<
    NodeId,
    Map<LocalSceneOverrideOwner, Partial<NodeComponents>>
  >();
  private readonly hidden = new Set<NodeId>();
  /**
   * Indices owned by ghost adds and reparent claims. Reorder MUST NOT write
   * here — standalone reorders live in `reorderIndices` so they can never
   * clobber a reparent's index (reparent always wins over reorder).
   */
  private readonly indices = new Map<NodeId, string>();
  /** Indices owned exclusively by standalone reorder calls. */
  private readonly reorderIndices = new Map<NodeId, string>();
  private readonly standaloneReorders = new Set<NodeId>();
  private readonly subscribers = new Set<() => void>();
  private mainScene: SceneGraphLike;
  private enabled = true;

  constructor(mainScene: SceneGraphLike) {
    this.mainScene = mainScene;
  }

  // ─── Ghost CRUD ───────────────────────────────────────────────────────────

  addNode(ghost: BaseNode, parentId: NodeId | null, index?: string): void {
    // Store the node as-is when parentId already matches; otherwise create a
    // shallow copy that stamps the correct parentId so getEffectiveChildEntries
    // can locate it without mutating the caller's reference.
    const stored: BaseNode =
      ghost.parentId === parentId ? ghost : { ...ghost, parentId };
    this.ghosts.set(ghost.id, stored);
    // Last-write-wins for both node data AND its z-index. If the caller
    // omits `index`, clear any stale entry from a prior `addNode` so the
    // ghost doesn't inherit an outdated position in the merged order.
    if (index !== undefined) this.indices.set(ghost.id, index);
    else this.indices.delete(ghost.id);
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
    this.overrideLayers.delete(id);
    if (this.hidden.delete(id)) touched = true;
    if (this.standaloneReorders.delete(id)) touched = true;
    if (this.indices.delete(id)) touched = true;
    if (this.reorderIndices.delete(id)) touched = true;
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

  // ─── Reparent ────────────────────────────────────────────────────────────

  /**
   * Move a node — real OR ghost — under a parent that is a ghost, a real
   * committed node, or `null` (the document root).
   *
   * - **Ghost parent**: the classic preview-into-a-staged-container case
   *   (`createComponent` / `wrapInContainer`). The merged child view reads the
   *   ghost's children plus any reals reparented into it.
   * - **Real parent**: preview an existing node moving INTO a real committed
   *   frame (the drag-into-frame gesture). The committed SceneGraph is left
   *   untouched; the renderer's merged view reads the claim from `reparents`.
   * - **`null` parent (root)**: preview a node moving OUT of its committed
   *   frame to the document root (drag-to-canvas). Only meaningful for a real
   *   source whose committed parent is NOT already root.
   *   `getEffectiveChildEntries` / `getEffectiveParentId` are already
   *   parent-agnostic, so each case needs no special handling beyond the claim.
   *
   * - **Real source**: records a claim in `reparents` so the merged child view
   *   sees the real node under the new parent instead of its committed parent.
   * - **Ghost source**: rewrites the ghost's stored `parentId` in place
   *   (equivalent to `addNode(ghost, newParent)`).
   * - **Unknown source id**: silently no-ops (the caller may pass ids from an
   *   earlier batch that have since been removed).
   *
   * Throws ONLY when a non-null parent is unknown to BOTH the overlay and the
   * committed scene — a typo guard, not a ghost-vs-real restriction.
   */
  reparent(id: NodeId, parentId: NodeId | null, index?: string): void {
    const parentKnown =
      parentId === null ||
      this.ghosts.has(parentId) ||
      this.mainScene.getNode(parentId) !== undefined;
    if (!parentKnown) {
      throw new Error(`LocalScene.reparent: unknown parent '${parentId}'`);
    }
    const existingGhost = this.ghosts.get(id);
    if (existingGhost) {
      // Ghost source — re-add with the new parent. addNode handles the
      // stored-ref update + last-write-wins on the index entry.
      this.addNode(existingGhost, parentId, index);
      return;
    }
    if (this.mainScene.getNode(id) === undefined) return; // unknown id → no-op
    this.reparents.set(id, parentId);
    if (index !== undefined) this.indices.set(id, index);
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

  // ─── Override ────────────────────────────────────────────────────────────

  /**
   * Patch component values on a node — real OR ghost.
   *
   * - **Real source**: patch lands in `overrides` map; renderer merges over
   *   the committed components on read. Original SceneGraph is untouched.
   * - **Ghost source**: patch is deep-merged into the ghost's stored
   *   components in place (no override entry — ghost already owns its data).
   *   Lets `applyVariable` / future override-flavor ops target a ghost the
   *   interpreter staged earlier in the same batch.
   * - **Unknown id**: silently no-ops.
   */
  override(
    id: NodeId,
    patch: LocalSceneComponentPatch,
    owner?: LocalSceneOverrideOwner,
  ): void {
    const existingGhost = this.ghosts.get(id);
    if (existingGhost) {
      const mergedComponents = mergeComponentPatches(
        existingGhost.components as Partial<NodeComponents>,
        patch as Partial<NodeComponents>,
      ) as BaseNode['components'];
      this.ghosts.set(id, { ...existingGhost, components: mergedComponents });
      this.notify();
      return;
    }
    if (this.mainScene.getNode(id) === undefined) return;
    const layerOwner = owner ?? UNOWNED_OVERRIDE_OWNER;
    let layers = this.overrideLayers.get(id);
    if (!layers) {
      layers = new Map();
      this.overrideLayers.set(id, layers);
    }
    const existingLayer = layers.get(layerOwner);
    const mergedLayer: Partial<NodeComponents> = existingLayer
      ? mergeComponentPatches(existingLayer, patch as Partial<NodeComponents>)
      : ({ ...patch } as Partial<NodeComponents>);
    // Reinsertion records last-write precedence between independent producers.
    // Releasing the latest layer then reveals the previous layer deterministically.
    layers.delete(layerOwner);
    layers.set(layerOwner, mergedLayer);
    this.rebuildOverride(id, layers);
    this.notify();
  }

  releaseOverride(realId: NodeId, owner?: LocalSceneOverrideOwner): void {
    const layers = this.overrideLayers.get(realId);
    if (!layers) return;
    if (!layers.delete(owner ?? UNOWNED_OVERRIDE_OWNER)) return;
    this.rebuildOverride(realId, layers);
    this.notify();
  }

  private rebuildOverride(
    realId: NodeId,
    layers: Map<LocalSceneOverrideOwner, Partial<NodeComponents>>,
  ): void {
    if (layers.size === 0) {
      this.overrideLayers.delete(realId);
      this.overrides.delete(realId);
      return;
    }
    let merged: Partial<NodeComponents> = {};
    for (const patch of layers.values()) merged = mergeComponentPatches(merged, patch);
    this.overrides.set(realId, merged);
  }

  isOverridden(realId: NodeId): boolean {
    return this.overrides.has(realId);
  }

  overriddenIds(): IterableIterator<NodeId> {
    return this.overrides.keys();
  }

  // ─── Hide ────────────────────────────────────────────────────────────────

  /**
   * Skip rendering of a real node. Intentionally REAL-only: hiding a ghost
   * is semantically `removeNode` (the ghost is overlay-owned, so removing
   * it from the overlay is the correct way to make it disappear). Callers
   * that conflate "hide" with "remove" should reach for `removeNode`.
   */
  hide(realId: NodeId): void {
    if (this.ghosts.has(realId)) return; // ghost → use removeNode instead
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

  // ─── Reorder ─────────────────────────────────────────────────────────────

  /**
   * Override a node's z-position among its siblings — real OR ghost.
   *
   * - **Real source**: writes to `reorderIndices` so the renderer's merged
   *   child view sorts the real node by the new key instead of its
   *   committed `sys:index`. Original SceneGraph untouched.
   * - **Ghost source**: updates the ghost's index entry in `this.indices`
   *   in place — the merged sort already reads ghost indices from there.
   * - **Unknown id**: silently no-ops.
   */
  reorder(id: NodeId, index: string): void {
    if (this.ghosts.has(id)) {
      this.indices.set(id, index);
      this.notify();
      return;
    }
    if (this.mainScene.getNode(id) === undefined) return;
    // Real source: own a SEPARATE index map (`reorderIndices`) so a
    // reparent claim on the same id doesn't get clobbered by a reorder
    // (reparent always wins over reorder, regardless of call order).
    this.reorderIndices.set(id, index);
    this.standaloneReorders.add(id);
    this.notify();
  }

  releaseReorder(realId: NodeId): void {
    if (!this.standaloneReorders.delete(realId)) return;
    this.reorderIndices.delete(realId);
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

    // Hidden parent → empty subtree. A hidden node doesn't render and its
    // descendants are dark to the renderer too. Ghost parents can't be hidden
    // (`hide` is real-only), so we only need to guard the real-parent case.
    if (parentId !== null && this.hidden.has(parentId)) {
      return [];
    }

    const entries: { id: NodeId; index: string; node: BaseNode }[] = [];

    // Real children of this parent — minus hidden, minus reparented-elsewhere
    for (const re of this.mainScene.getChildEntries(parentId)) {
      if (this.hidden.has(re.id)) continue;
      if (this.reparents.has(re.id)) continue;
      const node = this.getEffectiveNode(re.id);
      if (!node) continue;
      const idx = this.standaloneReorders.has(re.id)
        ? this.reorderIndices.get(re.id)!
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
    this.overrideLayers.clear();
    this.hidden.clear();
    this.standaloneReorders.clear();
    this.indices.clear();
    this.reorderIndices.clear();
    this.notify();
  }

  /**
   * Re-point the overlay onto a different committed scene — used when the
   * active page switches and the renderer's `SceneGraph` reference changes.
   *
   * Every overlay mechanic (ghosts, reparents, overrides, hides, reorders) is
   * keyed on the *previous* scene's node ids and is meaningless against the
   * new scene, so it is dropped wholesale and `enabled` resets to its default
   * live state — producers re-establish any soft-dismiss on the new page.
   * No-ops when handed the scene it is already bound to.
   *
   * Does NOT mutate either scene's nodes — only swaps which scene this overlay
   * reads from — so the "mainScene is never mutated" invariant still holds.
   */
  rebind(mainScene: SceneGraphLike): void {
    if (mainScene === this.mainScene) return;
    this.mainScene = mainScene;
    this.ghosts.clear();
    this.reparents.clear();
    this.overrides.clear();
    this.overrideLayers.clear();
    this.hidden.clear();
    this.standaloneReorders.clear();
    this.indices.clear();
    this.reorderIndices.clear();
    this.enabled = true;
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
      this.overrideLayers.delete(realId);
      if (this.hidden.delete(realId)) touched = true;
      if (this.standaloneReorders.delete(realId)) touched = true;
      if (this.indices.delete(realId)) touched = true;
      if (this.reorderIndices.delete(realId)) touched = true;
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
