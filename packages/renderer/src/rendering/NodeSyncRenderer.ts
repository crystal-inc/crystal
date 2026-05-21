// packages/renderer/src/rendering/NodeSyncRenderer.ts
import { Container } from 'pixi.js';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import type { NodeTransformOverride } from '../core/PresenceProvider';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import type { BaseShape } from '../shapes/BaseShape';
import type { ShapeFactory } from '../shapes/ShapeFactory';
import { CONTAINER_LABEL_OFFSET_Y, CONTAINER_LABEL_FONT_SIZE } from '../config';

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

  constructor(shapeFactory: ShapeFactory) {
    super();
    this.shapeFactory = shapeFactory;
  }

  init(context: EngineContext): void {
    super.init(context);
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

    // Viewport changes (pan/zoom/screen resize) re-trigger redraw on shapes
    // whose rendering depends on viewport.scale (e.g. SliceShape uses screen-
    // px dash/gap/thickness). Skips work entirely when no such shapes exist.
    if (dirty.viewport && this.activePageId) {
      const group = this.pageGroups.get(this.activePageId);
      if (group) {
        for (const id of group.viewportScaleDependentIds) targeted.add(id);
      }
    }

    if (targeted.size > 0) {
      this.syncTargeted(targeted);
    }

    this.prevLocalPresenceIds = currentIds;
  }

  /** Look up a shape by node ID in the active page. */
  getShape(id: string): BaseShape | undefined {
    if (!this.activePageId) return undefined;
    return this.pageGroups.get(this.activePageId)?.shapes.get(id);
  }

  /**
   * Screen-space hit test against container labels (frame / section name above
   * the bounding box). Returns the node id whose label contains the screen
   * point, or null. Iterates active-page shapes front-to-back (reverse
   * insertion order). Used by hover to drive "label-only" containers — see
   * getHoverBehavior in @repo/engine/nodes.
   */
  hitTestLabel(canvasX: number, canvasY: number): string | null {
    if (!this.activePageId) return null;
    const group = this.pageGroups.get(this.activePageId);
    if (!group) return null;

    const viewport = this.context.state.getViewport();
    const graph = this.context.state.getGraph();
    const ids = Array.from(group.shapes.keys());

    // TODO(z-order-reorder): we iterate `group.shapes.keys()` in reverse to get
    // "newer shapes paint on top". This works for the initial sync but does NOT
    // follow user-driven reorders (bring-to-front, send-to-back) because the
    // Map is never re-keyed when PIXI containers get re-indexed via setChildIndex.
    // Two overlapping container labels after a reorder may resolve to the wrong
    // id. Fix when we add an explicit z-order test or the first user report.
    // Front-to-back: later-added shapes paint on top, so test them first.
    for (let i = ids.length - 1; i >= 0; i--) {
      const id = ids[i]!;
      const shape = group.shapes.get(id);
      const label = shape?.getLabel();
      if (!label || !label.visible) continue;

      const node = graph.getNode(id);
      if (!node) continue;

      // node.components.transform is parent-local; nested containers need
      // world coords. Using getWorldTransform (cache-backed via worldTransformCache)
      // keeps this O(1) per node per frame after the first lookup.
      const world = this.context.worldTransformCache.get(graph, id);

      // Label position: at node's world top-left, offset CONTAINER_LABEL_OFFSET_Y
      // up in screen pixels (the offset is counter-scaled by 1/viewport.scale so
      // it stays at a constant screen distance). label.scale is also 1/scale, so
      // label.width is in world units and × viewport.scale gives screen pixels.
      const screenX = world.x * viewport.scale + viewport.x;
      const screenY = world.y * viewport.scale + viewport.y + CONTAINER_LABEL_OFFSET_Y;
      const screenW = label.width * viewport.scale;
      const screenH = CONTAINER_LABEL_FONT_SIZE;

      if (
        canvasX >= screenX && canvasX <= screenX + screenW
        && canvasY >= screenY && canvasY <= screenY + screenH
      ) {
        return id;
      }
    }
    return null;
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
    const rootIds = graph.getRootIds();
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

    // Remove shapes that weren't visited (deleted nodes within this page)
    for (const id of Array.from(group.shapes.keys())) {
      if (!visited.has(id)) {
        this.removeShapeFromGroup(group, id);
      }
    }

    // Reconcile Pixi display order to match SceneGraph root order
    for (let i = 0; i < rootIds.length; i++) {
      const shape = group.shapes.get(rootIds[i]!);
      if (shape && i < group.container.children.length && shape.container.parent === group.container && group.container.children[i] !== shape.container) {
        group.container.setChildIndex(shape.container, i);
      }
    }
  }

  /**
   * Fast path: update only the specific dirty shapes without full tree reconciliation.
   *
   * Invariant: this method is only called when dirty.nodes does NOT contain '__all__'.
   * Structural changes (add/remove/move/reparent/page switch) always produce '__all__',
   * which routes to syncAll() instead. Therefore this method can safely assume that
   * every dirty node ID already has a corresponding shape in the active page group.
   */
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
  private syncTargeted(dirtyIds: Set<string>): void {
    if (!this.activePageId) return;
    const group = this.pageGroups.get(this.activePageId);
    if (!group) return;

    const graph = this.context.state.getGraph();
    const allNodes = graph.getAllNodes();

    for (const id of dirtyIds) {
      const node = allNodes.get(id);
      const shape = group.shapes.get(id);

      if (node && shape) {
        // If the node was reparented (parentId changed), its PIXI container
        // must also migrate to the new parent's child container. Otherwise
        // the shape renders under the old parent with its new local-space
        // transform — appearing "stuck" outside the frame it was dropped
        // into, and catching no pointer events. Presence may override the
        // expected parent during a drag (preview reparent) — renderer
        // follows it, SceneGraph reparent still waits for commit.
        const expectedContainer = this.expectedParentContainer(node, group);
        if (shape.container.parent !== expectedContainer) {
          expectedContainer.addChild(shape.container);
        }
        shape.update(this.getEffectiveNode(node));
        continue;
      }

      if (node && !shape) {
        this.syncTree(id, allNodes, this.expectedParentContainer(node, group), group, new Set<string>());
        continue;
      }

      if (!node && shape) {
        this.removeShapeFromGroup(group, id);
      }
    }
  }

  /**
   * Resolve the PIXI container that a node SHOULD be parented under given
   * its current `parentId`. For a rooted node that's the page group's
   * container; for a node inside a frame it's that frame's child container
   * (the clipped region). Falls back to the frame's own container if the
   * parent shape hasn't registered a child container yet.
   */
  private expectedParentContainer(node: BaseNode, group: PageGroup): Container {
    if (!node.parentId) return group.container;
    const parentShape = group.shapes.get(node.parentId);
    if (!parentShape) return group.container;
    return this.getChildContainer(parentShape) ?? parentShape.container;
  }

  private syncTree(
    id: string,
    allNodes: ReadonlyMap<string, BaseNode>,
    parentContainer: Container,
    group: PageGroup,
    visited: Set<string>,
  ): void {
    const node = allNodes.get(id);
    if (!node) return;

    visited.add(id);

    if (!group.shapes.has(id)) {
      this.createShape(node, parentContainer, group);
    } else {
      const shape = group.shapes.get(id)!;
      // Check if parent changed (e.g. reparented to a different frame)
      if (shape.container.parent !== parentContainer) {
        parentContainer.addChild(shape.container);
      }
      shape.update(this.getEffectiveNode(node));
    }

    if (hasComponent(node, 'children')) {
      const shape = group.shapes.get(id);
      const childContainer = this.getChildContainer(shape) ?? parentContainer;
      const graph = this.context.state.getGraph();
      const childrenIds = graph.getChildIds(id);
      for (const childId of childrenIds) {
        this.syncTree(childId, allNodes, childContainer, group, visited);
      }
      // Reconcile Pixi display order to match the sorted child list
      for (let i = 0; i < childrenIds.length; i++) {
        const childShape = group.shapes.get(childrenIds[i]!);
        if (childShape && i < childContainer.children.length && childShape.container.parent === childContainer && childContainer.children[i] !== childShape.container) {
          childContainer.setChildIndex(childShape.container, i);
        }
      }
    }
  }

  private createShape(node: BaseNode, parentContainer: Container, group: PageGroup): void {
    if (!this.shapeFactory.has(node.type)) return;

    const shape = this.shapeFactory.create(this.getEffectiveNode(node), this.context);
    shape.container.interactive = true;
    shape.container.cursor = 'default';
    parentContainer.addChild(shape.container);
    group.shapes.set(node.id, shape);
    if (shape.isViewportScaleDependent()) {
      group.viewportScaleDependentIds.add(node.id);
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
  private getEffectiveNode(node: BaseNode): BaseNode {
    const override = this.context.presence.getLocalPresence()?.overrides.get(node.id);
    if (!override) return node;
    return this.applyOverride(node, override);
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
