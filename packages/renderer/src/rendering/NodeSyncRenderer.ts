// packages/renderer/src/rendering/NodeSyncRenderer.ts
import { Container } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import { resolveChildrenIds } from '@repo/engine/scene';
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

    // Remove shapes for deleted nodes
    for (const id of Array.from(this.shapes.keys())) {
      if (!allNodes.has(id)) {
        this.removeShape(id);
      }
    }

    // Sync the tree from roots
    const contentLayer = this.context.layers.content;
    for (const rootId of rootIds) {
      this.syncTree(rootId, allNodes, contentLayer);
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
  ): void {
    const node = allNodes.get(id);
    if (!node) return;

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

    const childrenIds = resolveChildrenIds(this.context.state.getGraph(), node);
    if (childrenIds.length > 0) {
      const shape = this.shapes.get(id);
      const childContainer = this.getChildContainer(shape) ?? parentContainer;
      for (const childId of childrenIds) {
        this.syncTree(childId, allNodes, childContainer);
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
