import { Container } from 'pixi.js';
import { useSceneStore } from '@/store/scene';
import type { BaseNode } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import type { NodeRegistry, DisplayObjectEntry } from './NodeRegistry';
import { createRect, updateRect } from './shapes/RectShape';
import { createEllipse, updateEllipse } from './shapes/EllipseShape';
import { createText, updateText } from './shapes/TextShape';
import { createLine, updateLine } from './shapes/LineShape';
import { createArrow, updateArrow } from './shapes/ArrowShape';
import { createFrame, updateFrame } from './shapes/FrameShape';
import { createImage, updateImage, destroyImage } from './shapes/ImageShape';

export class NodeSync {
  private readonly registry: NodeRegistry;
  private readonly contentLayer: Container;

  constructor(registry: NodeRegistry, contentLayer: Container) {
    this.registry = registry;
    this.contentLayer = contentLayer;
  }

  syncNode(id: string): void {
    const graph = useSceneStore.getState().graph;
    const node = graph.getNode(id);
    const entry = this.registry.get(id);

    if (!node && entry) {
      this.removeNode(id, entry);
    } else if (node && !entry) {
      this.createNode(node);
    } else if (node && entry) {
      this.updateNode(entry, node);
    }
  }

  syncAll(): void {
    const graph = useSceneStore.getState().graph;
    const allNodes = graph.getAllNodes();
    const rootIds = graph.getRootIds();

    for (const id of this.registry.allIds()) {
      if (!allNodes.has(id)) {
        const entry = this.registry.get(id);
        if (entry) this.removeNode(id, entry);
      }
    }

    for (const rootId of rootIds) {
      this.syncTree(rootId, allNodes);
    }
  }

  private syncTree(id: string, allNodes: ReadonlyMap<string, BaseNode>): void {
    const node = allNodes.get(id);
    if (!node) return;

    if (!this.registry.has(id)) {
      this.createNode(node);
    } else {
      this.updateNode(this.registry.get(id)!, node);
    }

    if (hasComponent(node, 'children')) {
      for (const childId of node.components.children.childrenIds) {
        this.syncTree(childId, allNodes);
      }
    }
  }

  private createNode(node: BaseNode): void {
    let entry: DisplayObjectEntry;

    switch (node.type) {
      case 'rect':
        entry = createRect(node);
        break;
      case 'ellipse':
        entry = createEllipse(node);
        break;
      case 'text':
        entry = createText(node);
        break;
      case 'line':
        entry = createLine(node);
        break;
      case 'arrow':
        entry = createArrow(node);
        break;
      case 'frame':
        entry = createFrame(node);
        break;
      case 'image':
        entry = createImage(node);
        break;
      default:
        return;
    }

    const parentContainer = this.getParentContainer(node.parentId);
    parentContainer.addChild(entry.displayObject);

    entry.displayObject.interactive = true;
    entry.displayObject.cursor = 'default';

    this.registry.set(node.id, entry);
  }

  private updateNode(entry: DisplayObjectEntry, node: BaseNode): void {
    if (entry.parentId !== node.parentId) {
      const newParent = this.getParentContainer(node.parentId);
      newParent.addChild(entry.displayObject);
      entry.parentId = node.parentId;
    }

    switch (node.type) {
      case 'rect':
        updateRect(entry, node);
        break;
      case 'ellipse':
        updateEllipse(entry, node);
        break;
      case 'text':
        updateText(entry, node);
        break;
      case 'line':
        updateLine(entry, node);
        break;
      case 'arrow':
        updateArrow(entry, node);
        break;
      case 'frame':
        updateFrame(entry, node);
        break;
      case 'image':
        updateImage(entry, node);
        break;
    }
  }

  private removeNode(id: string, entry: DisplayObjectEntry): void {
    if (entry.type === 'image') destroyImage(entry);
    entry.displayObject.destroy({ children: true });
    this.registry.delete(id);
  }

  private getParentContainer(parentId: string | null): Container {
    if (!parentId) return this.contentLayer;
    const parentEntry = this.registry.get(parentId);
    return parentEntry?.childContainer ?? parentEntry?.displayObject ?? this.contentLayer;
  }

  destroy(): void {
    for (const [id] of this.registry.allEntries()) {
      const entry = this.registry.get(id);
      if (entry) entry.displayObject.destroy({ children: true });
    }
    this.registry.clear();
  }
}
