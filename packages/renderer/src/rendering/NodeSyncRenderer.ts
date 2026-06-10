// packages/renderer/src/rendering/NodeSyncRenderer.ts
import { Container, type Application } from 'pixi.js';
import { hasComponent, type BaseNode, type NodeComponents } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import type { GestureKind, NodeTransformOverride } from '../core/PresenceProvider';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import type { BaseShape } from '../shapes/BaseShape';
import type { ShapeFactory } from '../shapes/ShapeFactory';
import { getMergedChildEntries } from './helpers/mergedChildren';

/**
 * Build the precise `touched` component set for a node whose render view is
 * driven by a presence override (a gesture in flight). Presence bypasses the
 * SceneGraph, so these ids are absent from `DirtyFlags.nodeTouches` — we
 * reconstruct what the gesture is mutating from its `kind`. Combined with the
 * width/height comparison inside `BaseShape.update`, a `drag`/`rotate`
 * (w/h unchanged frame-to-frame) becomes a transform-only update with no
 * geometry re-tessellation, while `resize`/`scale` (w/h changes per frame)
 * re-tessellate, and `corner-radius` always re-tessellates (its key is in the
 * geometry set).
 */
function touchedForPresenceKind(kind: GestureKind): Set<keyof NodeComponents> {
  if (kind === 'corner-radius') return new Set(['transform', 'cornerRadius']);
  return new Set(['transform']);
}

/**
 * A `boolean_operation` node renders the COMBINED silhouette of its operand
 * children (painted with the parent's fills/strokes — Figma semantics). The
 * operands must therefore NOT be painted individually, so `NodeSyncRenderer`
 * skips shape creation for any node whose effective parent carries a
 * `booleanOperation` component. Returns true when `parentId` resolves to such
 * a parent.
 */
export function isBooleanOperand(
  parentId: string | null,
  getNode: (id: string) => BaseNode | undefined,
): boolean {
  if (!parentId) return false;
  const parent = getNode(parentId);
  return parent != null && hasComponent(parent, 'booleanOperation');
}

/**
 * The boolean silhouette depends on the operand children's geometry, but a
 * child edit dirties the CHILD id, not the boolean parent. This collects the
 * boolean-parent ids that must ALSO be redrawn this frame: for every dirty id
 * whose parent has a `booleanOperation` component, the parent id is returned.
 * The caller unions these into the targeted set so the parent's silhouette
 * recomputes when an operand moves / resizes / reshapes.
 */
export function booleanParentsToRedraw(
  dirtyIds: Iterable<string>,
  getNode: (id: string) => BaseNode | undefined,
): Set<string> {
  const parents = new Set<string>();
  for (const id of dirtyIds) {
    const node = getNode(id);
    if (!node) continue;
    if (isBooleanOperand(node.parentId, getNode)) parents.add(node.parentId!);
  }
  return parents;
}

/**
 * Shape containers take NO part in PixiJS's federated event system — all
 * pointer input arrives as raw DOM events on the canvas and is hit-tested
 * through the engine's `hitTest`. Marking shapes interactive made Pixi's
 * EventSystem walk the whole display list on every pointermove (~145ms in
 * profiling) and discard the result. `eventMode='none'` skips that entirely.
 */
export function configureShapeContainerInteractivity(container: Container): void {
  container.eventMode = 'none';
}

/**
 * Per-page group holding a container and its shapes. Inactive groups have
 * their container detached from the content layer (not destroyed), so
 * switching pages is O(1) visually — no destroy/create cascade.
 *
 * `viewportScaleDependentIds` mirrors `shapes` but only holds the subset that
 * reports `isViewportScaleDependent() === true`. Maintained on create/destroy
 * so viewport updates can fan out to just these shapes instead of iterating
 * the full per-page shape map.
 */
interface PageGroup {
  container: Container;
  shapes: Map<string, BaseShape>;
  viewportScaleDependentIds: Set<string>;
}

export class NodeSyncRenderer extends BaseRenderer {
  readonly name = 'nodeSync';
  private pageGroups = new Map<string, PageGroup>();
  private activePageId: string | null = null;
  private shapeFactory: ShapeFactory;
  /**
   * Node ids whose transforms were overridden by a local presence on the
   * previous frame. When a gesture ends the presence clears but these nodes
   * must be re-synced to their real SceneGraph transforms, so we remember
   * the ids here and feed them into the next targeted sync.
   */
  private prevLocalPresenceIds: readonly string[] = [];

  /**
   * Viewport scale observed on the previous frame. Viewport-scale-dependent
   * work (slice dash recompute, cached-shadow texture re-bake) is gated on the
   * scale ACTUALLY changing — a pure pan (x/y move, scale unchanged) does zero
   * per-leaf work. `DirtyTracker` collapses pan + zoom into one `viewport`
   * boolean, so the scale compare is what distinguishes them here. Initialised
   * to `NaN` so the first frame after `init` is always treated as a change.
   */
  private lastViewportScale = Number.NaN;

  constructor(shapeFactory: ShapeFactory) {
    super();
    this.shapeFactory = shapeFactory;
  }

  init(context: EngineContext): void {
    super.init(context);
    this.lastViewportScale = context.state.getViewport().scale;
    this.syncAll();
  }

  shouldUpdate(dirty: DirtyFlags): boolean {
    if (dirty.nodes.size > 0 || dirty.presence) return true;
    if (dirty.viewport && this.activePageHasViewportDependentShapes()) return true;
    return false;
  }

  private activePageHasViewportDependentShapes(): boolean {
    if (!this.activePageId) return false;
    return (this.pageGroups.get(this.activePageId)?.viewportScaleDependentIds.size ?? 0) > 0;
  }

  update(dirty: DirtyFlags): void {
    if (dirty.nodes.has('__all__')) {
      this.syncAll();
      return;
    }

    // Build the merged dirty set: graph-change ids + current presence ids +
    // previous presence ids (so gesture-end reverts to the real transform).
    const targeted = new Set<string>(dirty.nodes);
    const localPresence = this.context.presence.getLocalPresence();
    const currentIds = localPresence?.nodeIds ?? [];
    for (const id of currentIds) targeted.add(id);
    for (const id of this.prevLocalPresenceIds) targeted.add(id);

    // A boolean_operation node renders the silhouette of its operand children,
    // so an operand edit (which dirties the CHILD, not the parent) must also
    // redraw the parent. Union in every boolean parent of a dirty id.
    const graphForBooleans = this.context.state.getGraph();
    for (const parentId of booleanParentsToRedraw(targeted, (id) => graphForBooleans.getNode(id))) {
      targeted.add(parentId);
    }

    // Viewport-scale-dependent work re-triggers redraw on shapes whose
    // rendering depends on viewport.scale (e.g. SliceShape uses screen-px
    // dash/gap/thickness) and re-bakes cached-shadow textures. `DirtyTracker`
    // collapses pan + zoom into one `dirty.viewport` boolean, so we discriminate
    // here: a pure PAN (scale unchanged) must do ZERO per-leaf work — containers
    // pan for free via the content-layer transform (ViewportManager), so slices
    // and cached shadows move correctly without any per-node iteration. Only an
    // actual ZOOM (scale change) runs the per-leaf loops. Without this gate, a
    // shadow-heavy page allocates an `effects.filter(visible)` array per cached
    // leaf on EVERY pan frame (the band-compare early-returns, but the alloc
    // already happened) — the regression this fixes. Cached-shadow leaves only
    // need the lighter cache-only refresh below (texture re-bake on a zoom-step
    // change), NOT a full redraw — so they only join the heavy `targeted` set
    // if they're ALSO graph-dirty / presence-overridden this frame.
    const currentScale = this.context.state.getViewport().scale;
    const scaleChanged = currentScale !== this.lastViewportScale;
    const viewportScaleIds =
      dirty.viewport && scaleChanged && this.activePageId
        ? this.pageGroups.get(this.activePageId)?.viewportScaleDependentIds
        : undefined;
    if (viewportScaleIds) {
      for (const id of viewportScaleIds) {
        const shape = this.pageGroups.get(this.activePageId!)?.shapes.get(id);
        // Shapes that redraw on zoom (e.g. slices) need a full update; cached-
        // shadow leaves do their work in `refreshViewportCaches`.
        if (shape && !shape.refreshesCacheOnViewport()) targeted.add(id);
      }
    }

    if (targeted.size > 0) {
      // Resolve the precise `touched` set per id for `shape.update`:
      //   - presence-overridden ids (active gesture): derived from the gesture
      //     `kind` (presence bypasses the graph so they're absent from
      //     `nodeTouches`). For an id that's BOTH presence-overridden AND
      //     graph-dirty we prefer the presence kind — during a gesture the
      //     graph generally isn't written (drag is the exception; it writes
      //     ephemerally, but the resulting touch is also `{transform}` so the
      //     two agree).
      //   - prev-presence ids that just released (no longer in current
      //     presence, no graph touch): transform-only revert to committed
      //     state. w/h is unchanged so no re-tessellation.
      //   - all other graph-dirty ids: `dirty.nodeTouches.get(id)` (undefined
      //     for a structural add → full update).
      const presenceTouched = localPresence ? touchedForPresenceKind(localPresence.kind) : undefined;
      const presenceIds = new Set(currentIds);
      const revertTouched: Set<keyof NodeComponents> = new Set(['transform']);
      const resolveTouched = (id: string): ReadonlySet<keyof NodeComponents> | undefined => {
        if (presenceTouched && presenceIds.has(id)) return presenceTouched;
        const graphTouched = dirty.nodeTouches.get(id);
        if (graphTouched) return graphTouched;
        // Absent from the graph touch map. If this id was overridden last frame
        // and just released, it's a transform-only revert; otherwise undefined
        // (structural add / synthetic dirty → full update).
        if (this.prevLocalPresenceIds.includes(id)) return revertTouched;
        return undefined;
      };
      this.syncTargeted(targeted, resolveTouched);
    }

    // Cheap viewport-zoom path for cached-shadow leaves: re-bake the texture
    // only when the zoom step changed. No geometry redraw. Ids that were ALSO
    // in `targeted` (graph-dirty / presence) already refreshed via `update`,
    // and `refreshCacheForViewport` is idempotent within a zoom band, so a
    // double call is harmless.
    if (viewportScaleIds) {
      const group = this.pageGroups.get(this.activePageId!);
      for (const id of viewportScaleIds) {
        const shape = group?.shapes.get(id);
        if (shape?.refreshesCacheOnViewport()) shape.refreshCacheForViewport();
      }
    }

    // Record the scale we processed against so the next frame's compare is
    // accurate. Only meaningful when the viewport was dirty this frame; a
    // non-viewport frame leaves the scale unchanged anyway, so the assignment
    // is harmless (and avoids a stale value if scale somehow drifts off-frame).
    if (dirty.viewport) this.lastViewportScale = currentScale;

    this.prevLocalPresenceIds = currentIds;
  }

  /** Look up a shape by node ID in the active page. */
  getShape(id: string): BaseShape | undefined {
    if (!this.activePageId) return undefined;
    return this.pageGroups.get(this.activePageId)?.shapes.get(id);
  }

  /**
   * Measured CONTENT size of a node's shape, when the shape reports one.
   *
   * Only text shapes expose `getMeasuredSize()` today (duck-typed, same pattern
   * as `getChildContainer` reaching into FrameShape). For `autoResize: 'fixed'`
   * text the transform stays pinned to the fixed box, so this is the only way to
   * see the true laid-out extent — and thus whether the content overflows its
   * box. Returns `undefined` for shapes without a measured size (every non-text
   * shape, or an unknown/inactive node). Read-only — nothing is written back.
   */
  getMeasuredSize(id: string): { width: number; height: number } | undefined {
    const shape = this.getShape(id);
    if (!shape) return undefined;
    const asMeasurable = shape as unknown as {
      getMeasuredSize?: () => { width: number; height: number };
    };
    return asMeasurable.getMeasuredSize?.();
  }

  /** Returns the Pixi Container hosting a page's display tree, or undefined if the page is unknown. */
  getPageContainer(pageId: string): Container | undefined {
    return this.pageGroups.get(pageId)?.container;
  }

  /** Returns the Pixi Container for the currently-active page group, or undefined
   *  if no page group has been rendered yet. Use this when the caller's notion
   *  of "active page" (e.g. from a Zustand store keyed by workspace page id)
   *  may differ from the renderer's internal map key (which falls back to
   *  `'__default__'` before any concrete page id is set on the engine context). */
  getActivePageContainer(): Container | undefined {
    if (this.activePageId === null) return undefined;
    return this.pageGroups.get(this.activePageId)?.container;
  }

  /** Returns the Pixi Application instance the renderer drives. */
  getPixiApp(): Application | null {
    return this.context?.app ?? null;
  }

  private getOrCreateGroup(pageId: string): PageGroup {
    let group = this.pageGroups.get(pageId);
    if (!group) {
      group = { container: new Container(), shapes: new Map(), viewportScaleDependentIds: new Set() };
      this.pageGroups.set(pageId, group);
    }
    return group;
  }

  private syncAll(): void {
    const graph = this.context.state.getGraph();
    const allNodes = graph.getAllNodes();
    // Walk roots through the merged-children helper so LocalScene-injected
    // ghosts and reparented reals appear at the root when appropriate.
    const rootEntries = getMergedChildEntries(null, graph, this.context.localScene);
    const rootIds = rootEntries.map((e) => e.id);
    const contentLayer = this.context.layers.content;

    // Determine the current active page. Fall back to a sentinel so the
    // renderer still works when no workspace is loaded.
    const activePageId = this.context.state.getActivePageId() || '__default__';

    // If the active page changed, swap containers in the content layer.
    if (this.activePageId !== activePageId) {
      if (this.activePageId) {
        const old = this.pageGroups.get(this.activePageId);
        if (old && old.container.parent === contentLayer) {
          contentLayer.removeChild(old.container);
        }
      }
      const next = this.getOrCreateGroup(activePageId);
      if (next.container.parent !== contentLayer) {
        contentLayer.addChild(next.container);
      }
      this.activePageId = activePageId;
    }

    const group = this.getOrCreateGroup(activePageId);
    const visited = new Set<string>();

    // Sync the tree from roots into the active page's container
    for (const rootId of rootIds) {
      this.syncTree(rootId, allNodes, group.container, group, visited);
    }

    // Remove shapes that weren't visited (deleted nodes within this page,
    // or reals hidden / reparented elsewhere by LocalScene)
    for (const id of Array.from(group.shapes.keys())) {
      if (!visited.has(id)) {
        this.removeShapeFromGroup(group, id);
      }
    }

    // Reconcile Pixi display order to match the merged root order
    this.reconcileChildOrder(group.container, rootIds, group);
  }

  /**
   * Fast path: reconcile only the dirty ids without a full tree sync.
   *
   * Handles three per-id cases:
   *   - node exists + shape exists → update in place (hot path)
   *   - node exists, shape missing → structural add: recurse via `syncTree`
   *     under the node's parent container so the new subtree lands with
   *     correct parent/child nesting in one pass
   *   - node missing, shape exists → structural remove: destroy + unlink
   */
  private syncTargeted(
    dirtyIds: Set<string>,
    resolveTouched: (id: string) => ReadonlySet<keyof NodeComponents> | undefined,
  ): void {
    if (!this.activePageId) return;
    const group = this.pageGroups.get(this.activePageId);
    if (!group) return;

    const graph = this.context.state.getGraph();
    const allNodes = graph.getAllNodes();
    // Parents whose child container gained or migrated a shape this pass. A
    // structural `addChild` appends to the END of the parent container,
    // ignoring `sys:index`, so we reconcile each touched parent's child order
    // after the pass (without this, a node added behind a sibling renders on
    // top until a full resync — the "rect covers text until reload" bug).
    // null = the page root.
    const reorderParents = new Set<string | null>();

    for (const id of dirtyIds) {
      const node = allNodes.get(id);
      const shape = group.shapes.get(id);

      // An operand of a boolean_operation node is never painted on its own —
      // its geometry only contributes to the parent's silhouette. The boolean
      // facade reparents EXISTING on-canvas nodes (which already have shapes)
      // into a new boolean container within one atomic, surfacing here as a
      // targeted poll (a reparent does NOT trigger `__all__`). Without this
      // guard each operand keeps its own shape painting ON TOP of the
      // silhouette until an unrelated full resync. Mirrors the skip in
      // `syncTree`: drop any stale operand shape and stop processing this id.
      // The boolean PARENT is unioned into `dirtyIds` by `booleanParentsToRedraw`
      // (see `update`), so its shape still gets created/redrawn this pass.
      if (node && isBooleanOperand(node.parentId, (nid) => graph.getNode(nid))) {
        if (shape) this.removeShapeFromGroup(group, id);
        continue;
      }

      if (node && shape) {
        // If the node was reparented (parentId changed), its PIXI container
        // must also migrate to the new parent's child container. Otherwise
        // the shape renders under the old parent with its new local-space
        // transform — appearing "stuck" outside the frame it was dropped
        // into, and catching no pointer events. Presence may override the
        // expected parent during a drag (preview reparent) — renderer
        // follows it, SceneGraph reparent still waits for commit.
        const effectiveParentId = this.effectiveParentIdOf(node);
        const expectedContainer = this.parentContainerForId(effectiveParentId, group);
        if (shape.container.parent !== expectedContainer) {
          expectedContainer.addChild(shape.container);
          reorderParents.add(effectiveParentId);
        }
        shape.update(this.getEffectiveNodeForRender(node), resolveTouched(id));
        this.reconcileViewportDependence(group, id, shape);
        continue;
      }

      if (node && !shape) {
        const effectiveParentId = this.effectiveParentIdOf(node);
        this.syncTree(id, allNodes, this.parentContainerForId(effectiveParentId, group), group, new Set<string>());
        reorderParents.add(effectiveParentId);
        continue;
      }

      if (!node && shape) {
        this.removeShapeFromGroup(group, id);
      }
    }

    // Reconcile each touched parent's child order against the scene-graph
    // sibling order so the added/migrated shape lands at its correct z-index.
    for (const parentId of reorderParents) {
      const orderedIds = getMergedChildEntries(parentId, graph, this.context.localScene).map((e) => e.id);
      this.reconcileChildOrder(this.parentContainerForId(parentId, group), orderedIds, group);
    }
  }

  /** The effective parent id for rendering — the LocalScene overlay reparent
   *  when present (so ghost reparents render under their ghost parent without
   *  mutating the SceneGraph), else the node's real parentId. */
  private effectiveParentIdOf(node: BaseNode): string | null {
    return this.context.localScene.getEffectiveParentId(node.id) ?? node.parentId;
  }

  /**
   * Resolve the PIXI container that a node whose effective parent is `parentId`
   * SHOULD be parented under. For a root that's the page group's container; for
   * a node inside a frame it's that frame's child container (the clipped
   * region), falling back to the frame's own container if the parent shape
   * hasn't registered a child container yet (or the group if the parent shape
   * isn't created yet).
   */
  private parentContainerForId(parentId: string | null, group: PageGroup): Container {
    if (!parentId) return group.container;
    const parentShape = group.shapes.get(parentId);
    if (!parentShape) return group.container;
    return this.getChildContainer(parentShape) ?? parentShape.container;
  }

  /**
   * Reorder `container`'s children so the shapes for `orderedIds` sit in that
   * order, matching the scene-graph sibling order (`sys:index`). Ids without a
   * registered shape in this container are skipped. Shared by full sync, subtree
   * sync, and the targeted fast path so z-order is reconciled the same way
   * everywhere — a structural `addChild` always appends, so without this an
   * incrementally-added/reparented node renders on top until a full resync.
   */
  private reconcileChildOrder(container: Container, orderedIds: readonly string[], group: PageGroup): void {
    for (let i = 0; i < orderedIds.length; i++) {
      const childShape = group.shapes.get(orderedIds[i]!);
      if (
        childShape &&
        i < container.children.length &&
        childShape.container.parent === container &&
        container.children[i] !== childShape.container
      ) {
        container.setChildIndex(childShape.container, i);
      }
    }
  }

  private syncTree(
    id: string,
    allNodes: ReadonlyMap<string, BaseNode>,
    parentContainer: Container,
    group: PageGroup,
    visited: Set<string>,
  ): void {
    // Resolve the node through LocalScene first so ghosts (which never appear
    // in the real graph) and overridden reals are visible to the renderer.
    const node = this.context.localScene.getEffectiveNode(id) ?? allNodes.get(id);
    if (!node) return;

    // An operand of a boolean_operation node is never painted on its own — its
    // geometry only contributes to the parent's silhouette. Skip it entirely
    // (no shape, no recursion) regardless of how syncTree was reached (direct
    // dirty-id sync, or recursion from a non-boolean ancestor).
    const graph = this.context.state.getGraph();
    if (isBooleanOperand(node.parentId, (nid) => graph.getNode(nid))) {
      return;
    }

    visited.add(id);

    if (!group.shapes.has(id)) {
      this.createShape(node, parentContainer, group);
    } else {
      const shape = group.shapes.get(id)!;
      // Check if parent changed (e.g. reparented to a different frame)
      if (shape.container.parent !== parentContainer) {
        parentContainer.addChild(shape.container);
      }
      shape.update(this.getEffectiveNodeForRender(node));
      this.reconcileViewportDependence(group, id, shape);
    }

    // Operand children of a boolean_operation node are NOT painted individually
    // — `BooleanOperationShape` paints their combined silhouette with the
    // parent's fills/strokes. Skip recursing into them entirely.
    if (hasComponent(node, 'children') && !hasComponent(node, 'booleanOperation')) {
      const shape = group.shapes.get(id);
      const childContainer = this.getChildContainer(shape) ?? parentContainer;
      const entries = getMergedChildEntries(id, graph, this.context.localScene);
      const childrenIds = entries.map((e) => e.id);
      for (const childId of childrenIds) {
        this.syncTree(childId, allNodes, childContainer, group, visited);
      }
      // Reconcile Pixi display order to match the sorted child list
      this.reconcileChildOrder(childContainer, childrenIds, group);
    }
  }

  private createShape(node: BaseNode, parentContainer: Container, group: PageGroup): void {
    if (!this.shapeFactory.has(node.type)) return;

    const shape = this.shapeFactory.create(this.getEffectiveNodeForRender(node), this.context);
    configureShapeContainerInteractivity(shape.container);
    parentContainer.addChild(shape.container);
    group.shapes.set(node.id, shape);
    if (shape.isViewportScaleDependent()) {
      group.viewportScaleDependentIds.add(node.id);
    }
  }

  /**
   * Keep `viewportScaleDependentIds` in step with a shape's CURRENT viewport
   * dependence — a node can gain a shadow (→ becomes a cached leaf →
   * scale-dependent) or lose its last visible effect (→ live render →
   * independent) at any update. Re-reads the shape's flag and adjusts the set.
   */
  private reconcileViewportDependence(group: PageGroup, id: string, shape: BaseShape): void {
    if (shape.isViewportScaleDependent()) {
      group.viewportScaleDependentIds.add(id);
    } else {
      group.viewportScaleDependentIds.delete(id);
    }
  }

  private removeShapeFromGroup(group: PageGroup, id: string): void {
    const shape = group.shapes.get(id);
    if (!shape) return;
    shape.destroy();
    group.shapes.delete(id);
    group.viewportScaleDependentIds.delete(id);
  }

  /**
   * If the local presence has an override for this node, return a shallow
   * clone with the transform (and optional cornerRadius) merged on top of
   * the real node. Remote presences are rendered by a dedicated
   * RemotePresenceRenderer plugin and are intentionally ignored here so
   * this renderer stays a single-user view of the document.
   */
  private applyPresenceOverride(node: BaseNode): BaseNode {
    const override = this.context.presence.getLocalPresence()?.overrides.get(node.id);
    if (!override) return node;
    return this.applyOverride(node, override);
  }

  /**
   * Render-time view of a node: LocalScene effective node (ghost replacement
   * or component overrides) first, then presence transform overrides layered
   * on top. This is the single function shape mutators should call when
   * building a node for `shape.update` or `shape.init`.
   */
  private getEffectiveNodeForRender(node: BaseNode): BaseNode {
    const fromLocal = this.context.localScene.getEffectiveNode(node.id);
    const base = fromLocal ?? node;
    return this.applyPresenceOverride(base);
  }

  private applyOverride(node: BaseNode, override: NodeTransformOverride): BaseNode {
    const t = node.components.transform;
    const merged: BaseNode = {
      ...node,
      components: {
        ...node.components,
        transform: {
          x: override.x ?? t.x,
          y: override.y ?? t.y,
          width: override.width ?? t.width,
          height: override.height ?? t.height,
          rotation: override.rotation ?? t.rotation,
        },
      },
    };
    if (override.cornerRadius !== undefined && hasComponent(node, 'cornerRadius')) {
      merged.components.cornerRadius = { cornerRadius: override.cornerRadius };
    }
    return merged;
  }

  private getChildContainer(shape: BaseShape | undefined): Container | null {
    if (!shape) return null;
    // FrameShape exposes a childContainer getter
    const asFrame = shape as unknown as { childContainer?: Container };
    return asFrame.childContainer ?? null;
  }

  destroy(): void {
    for (const group of this.pageGroups.values()) {
      for (const shape of group.shapes.values()) {
        shape.destroy();
      }
      group.shapes.clear();
      group.viewportScaleDependentIds.clear();
      try {
        group.container.destroy({ children: true });
      } catch {
        // Container may already be partially destroyed.
      }
    }
    this.pageGroups.clear();
    this.activePageId = null;
  }
}
