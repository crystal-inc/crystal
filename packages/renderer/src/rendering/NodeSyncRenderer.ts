// packages/renderer/src/rendering/NodeSyncRenderer.ts
import { Container } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import type { BaseShape } from '../shapes/BaseShape';
import type { ShapeFactory } from '../shapes/ShapeFactory';

export class NodeSyncRenderer extends BaseRenderer {
  readonly name = 'nodeSync';
  private shapes = new Map<string, BaseShape>();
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

  update(_dirty: DirtyFlags): void {
    this.syncAll();
  }

  getShape(id: string): BaseShape | undefined {
    return this.shapes.get(id);
  }

  private syncAll(): void {
    const graph = this.context.state.getGraph();
    const allNodes = graph.getAllNodes();
    const rootIds = graph.getRootIds();

    // Track which shapes are visited during tree traversal.
    // Shapes not visited belong to inactive pages or deleted nodes
    // and must be removed to avoid PixiJS rendering destroyed containers.
    const visited = new Set<string>();

    // Sync the tree from roots
    const contentLayer = this.context.layers.content;
    for (const rootId of rootIds) {
      this.syncTree(rootId, allNodes, contentLayer, visited);
    }

    // Remove shapes that weren't visited (inactive page nodes or deleted nodes)
    for (const id of Array.from(this.shapes.keys())) {
      if (!visited.has(id)) {
        this.removeShape(id);
      }
    }

    // Reconcile Pixi display order to match SceneGraph root order
    for (let i = 0; i < rootIds.length; i++) {
      const shape = this.shapes.get(rootIds[i]!);
      if (shape && i < contentLayer.children.length && contentLayer.getChildIndex(shape.container) !== i) {
        contentLayer.setChildIndex(shape.container, i);
      }
    }
  }

  private syncTree(
    id: string,
    allNodes: ReadonlyMap<string, BaseNode>,
    parentContainer: Container,
    visited: Set<string>,
  ): void {
    const node = allNodes.get(id);
    if (!node) return;

    visited.add(id);

    if (!this.shapes.has(id)) {
      this.createShape(node, parentContainer);
    } else {
      const shape = this.shapes.get(id)!;
      // Check if parent changed
      if (shape.container.parent !== parentContainer) {
        parentContainer.addChild(shape.container);
      }
      shape.update(node);
    }

    if (hasComponent(node, 'children')) {
      const shape = this.shapes.get(id);
      const childContainer = this.getChildContainer(shape) ?? parentContainer;
      const { childrenIds } = node.components.children;
      for (const childId of childrenIds) {
        this.syncTree(childId, allNodes, childContainer, visited);
      }
      // Reconcile Pixi display order to match childrenIds
      for (let i = 0; i < childrenIds.length; i++) {
        const childShape = this.shapes.get(childrenIds[i]!);
        if (childShape && i < childContainer.children.length && childContainer.getChildIndex(childShape.container) !== i) {
          childContainer.setChildIndex(childShape.container, i);
        }
      }
    }
  }

  private createShape(node: BaseNode, parentContainer: Container): void {
    if (!this.shapeFactory.has(node.type)) return;

    const shape = this.shapeFactory.create(node, this.context);
    shape.container.interactive = true;
    shape.container.cursor = 'default';
    parentContainer.addChild(shape.container);
    this.shapes.set(node.id, shape);
  }

  private removeShape(id: string): void {
    const shape = this.shapes.get(id);
    if (!shape) return;
    shape.destroy();
    this.shapes.delete(id);
  }

  private getChildContainer(shape: BaseShape | undefined): Container | null {
    if (!shape) return null;
    // FrameShape exposes a childContainer getter
    const asFrame = shape as unknown as { childContainer?: Container };
    return asFrame.childContainer ?? null;
  }

  destroy(): void {
    for (const shape of this.shapes.values()) {
      shape.destroy();
    }
    this.shapes.clear();
  }
}
