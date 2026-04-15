// packages/renderer/src/rendering/NodeSyncRenderer.ts
import { Container } from 'pixi.js';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import type { BaseShape } from '../shapes/BaseShape';
import type { ShapeFactory } from '../shapes/ShapeFactory';

/**
 * Per-page group holding a container and its shapes. Inactive groups have
 * their container detached from the content layer (not destroyed), so
 * switching pages is O(1) visually — no destroy/create cascade.
 */
interface PageGroup {
  container: Container;
  shapes: Map<string, BaseShape>;
}

export class NodeSyncRenderer extends BaseRenderer {
  readonly name = 'nodeSync';
  private pageGroups = new Map<string, PageGroup>();
  private activePageId: string | null = null;
  private shapeFactory: ShapeFactory;

  constructor(shapeFactory: ShapeFactory) {
    super();
    this.shapeFactory = shapeFactory;
  }

  init(context: EngineContext): void {
    super.init(context);
    this.syncAll();
  }

  shouldUpdate(dirty: DirtyFlags): boolean {
    return dirty.nodes.size > 0;
  }

  update(dirty: DirtyFlags): void {
    if (dirty.nodes.has('__all__')) {
      this.syncAll();
    } else {
      this.syncTargeted(dirty.nodes);
    }
  }

  /** Look up a shape by node ID in the active page. */
  getShape(id: string): BaseShape | undefined {
    if (!this.activePageId) return undefined;
    return this.pageGroups.get(this.activePageId)?.shapes.get(id);
  }

  private getOrCreateGroup(pageId: string): PageGroup {
    let group = this.pageGroups.get(pageId);
    if (!group) {
      group = { container: new Container(), shapes: new Map() };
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
        shape.update(node);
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
      shape.update(node);
    }

    if (hasComponent(node, 'children')) {
      const shape = group.shapes.get(id);
      const childContainer = this.getChildContainer(shape) ?? parentContainer;
      const { childrenIds } = node.components.children;
      for (const childId of childrenIds) {
        this.syncTree(childId, allNodes, childContainer, group, visited);
      }
      // Reconcile Pixi display order to match childrenIds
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

    const shape = this.shapeFactory.create(node, this.context);
    shape.container.interactive = true;
    shape.container.cursor = 'default';
    parentContainer.addChild(shape.container);
    group.shapes.set(node.id, shape);
  }

  private removeShapeFromGroup(group: PageGroup, id: string): void {
    const shape = group.shapes.get(id);
    if (!shape) return;
    shape.destroy();
    group.shapes.delete(id);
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
