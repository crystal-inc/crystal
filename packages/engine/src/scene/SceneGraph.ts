import type { BaseNode, NodeComponents } from '../nodes/types';
import { hasComponent } from '../nodes/guards';
import type { ColorStyle } from '@repo/paint';
import { migrateFill, migrateStroke, migrateEffect } from '@repo/paint';

export interface Page {
  id: string;
  name: string;
}

export interface SceneSnapshot {
  nodes: Map<string, BaseNode>;
  rootIds: string[];
  colorStyles?: Map<string, ColorStyle>;
}

export class SceneGraph {
  private nodes = new Map<string, BaseNode>();
  private rootIds: string[] = [];
  private version = 0;
  private structuralVersion = 0;
  private colorStyles = new Map<string, ColorStyle>();
  private pages: Page[] = [];
  private pageChildren = new Map<string, string[]>();
  private activePageId = '';

  constructor() {
    const defaultPage: Page = { id: 'page_1', name: 'Page 1' };
    this.pages = [defaultPage];
    this.pageChildren.set(defaultPage.id, []);
    this.activePageId = defaultPage.id;
  }

  // --- CRUD ---

  addNode(node: BaseNode, parentId?: string | null, index?: number): void {
    const newNode = { ...node, parentId: parentId ?? null };
    this.nodes.set(node.id, newNode);

    if (parentId) {
      const parent = this.nodes.get(parentId);
      if (parent && hasComponent(parent, 'children')) {
        const childrenIds = [...parent.components.children.childrenIds];
        if (index !== undefined) {
          childrenIds.splice(index, 0, node.id);
        } else {
          childrenIds.push(node.id);
        }
        this.nodes.set(parentId, {
          ...parent,
          components: {
            ...parent.components,
            children: { ...parent.components.children, childrenIds },
          },
        });
      } else {
        // Parent missing or can't accept children — fall back to root
        newNode.parentId = null;
        if (index !== undefined) {
          this.rootIds = [...this.rootIds.slice(0, index), node.id, ...this.rootIds.slice(index)];
        } else {
          this.rootIds = [...this.rootIds, node.id];
        }
      }
    } else {
      if (index !== undefined) {
        this.rootIds = [...this.rootIds.slice(0, index), node.id, ...this.rootIds.slice(index)];
      } else {
        this.rootIds = [...this.rootIds, node.id];
      }
    }
    this.structuralVersion++;
    this.version++;
  }

  removeNode(id: string): void {
    const node = this.nodes.get(id);
    if (!node) return;

    // Collect descendants
    const toRemove: string[] = [id];
    const walk = (nodeId: string) => {
      const n = this.nodes.get(nodeId);
      if (!n || !hasComponent(n, 'children')) return;
      for (const childId of n.components.children.childrenIds) {
        toRemove.push(childId);
        walk(childId);
      }
    };
    walk(id);

    // Remove from parent
    if (node.parentId) {
      const parent = this.nodes.get(node.parentId);
      if (parent && hasComponent(parent, 'children')) {
        this.nodes.set(node.parentId, {
          ...parent,
          components: {
            ...parent.components,
            children: {
              ...parent.components.children,
              childrenIds: parent.components.children.childrenIds.filter(
                (cid) => cid !== id,
              ),
            },
          },
        });
      }
    }

    for (const removeId of toRemove) {
      this.nodes.delete(removeId);
    }
    this.rootIds = this.rootIds.filter((rid) => rid !== id);
    this.structuralVersion++;
    this.version++;
  }

  moveNode(id: string, newParentId: string | null, index?: number): void {
    const node = this.nodes.get(id);
    if (!node) return;

    // Remove from old parent
    if (node.parentId) {
      const oldParent = this.nodes.get(node.parentId);
      if (oldParent && hasComponent(oldParent, 'children')) {
        this.nodes.set(node.parentId, {
          ...oldParent,
          components: {
            ...oldParent.components,
            children: {
              ...oldParent.components.children,
              childrenIds: oldParent.components.children.childrenIds.filter(
                (cid) => cid !== id,
              ),
            },
          },
        });
      }
    } else {
      this.rootIds = this.rootIds.filter((rid) => rid !== id);
    }

    // Add to new parent
    let resolvedParentId = newParentId;
    if (newParentId) {
      const newParent = this.nodes.get(newParentId);
      if (newParent && hasComponent(newParent, 'children')) {
        const childrenIds = [...newParent.components.children.childrenIds];
        if (index !== undefined) {
          childrenIds.splice(index, 0, id);
        } else {
          childrenIds.push(id);
        }
        this.nodes.set(newParentId, {
          ...newParent,
          components: {
            ...newParent.components,
            children: { ...newParent.components.children, childrenIds },
          },
        });
      } else {
        // Target parent missing or can't accept children — fall back to root
        resolvedParentId = null;
        if (index !== undefined) {
          this.rootIds = [...this.rootIds.slice(0, index), id, ...this.rootIds.slice(index)];
        } else {
          this.rootIds = [...this.rootIds, id];
        }
      }
    } else {
      if (index !== undefined) {
        this.rootIds = [...this.rootIds.slice(0, index), id, ...this.rootIds.slice(index)];
      } else {
        this.rootIds = [...this.rootIds, id];
      }
    }

    this.nodes.set(id, { ...node, parentId: resolvedParentId });
    this.structuralVersion++;
    this.version++;
  }

  reorderChildren(parentId: string, newOrder: string[]): void {
    const parent = this.nodes.get(parentId);
    if (!parent || !hasComponent(parent, 'children')) return;
    this.nodes.set(parentId, {
      ...parent,
      components: {
        ...parent.components,
        children: { ...parent.components.children, childrenIds: newOrder },
      },
    });
    this.structuralVersion++;
    this.version++;
  }

  updateNode(id: string, partial: Partial<Pick<BaseNode, 'name'>>): void {
    const node = this.nodes.get(id);
    if (!node) return;
    this.nodes.set(id, { ...node, ...partial });
    this.version++;
  }

  updateComponent<K extends keyof NodeComponents>(
    nodeId: string,
    key: K,
    partial: Partial<NonNullable<NodeComponents[K]>>,
  ): void {
    const node = this.nodes.get(nodeId);
    if (!node) return;
    const existing = node.components[key];
    this.nodes.set(nodeId, {
      ...node,
      components: {
        ...node.components,
        [key]: existing ? { ...existing, ...partial } : partial,
      },
    });
    this.version++;
  }

  // --- Reads ---

  getPages(): readonly Page[] {
    return this.pages;
  }

  getActivePage(): string {
    return this.activePageId;
  }

  getNode(id: string): BaseNode | undefined {
    return this.nodes.get(id);
  }

  getParent(id: string): BaseNode | null {
    const node = this.nodes.get(id);
    if (!node || !node.parentId) return null;
    return this.nodes.get(node.parentId) ?? null;
  }

  getRootIds(): readonly string[] {
    return this.rootIds;
  }

  getAllNodes(): ReadonlyMap<string, BaseNode> {
    return this.nodes;
  }

  getVersion(): number {
    return this.version;
  }

  getStructuralVersion(): number {
    return this.structuralVersion;
  }

  getChildren(id: string): BaseNode[] {
    const node = this.nodes.get(id);
    if (!node || !hasComponent(node, 'children')) return [];
    return node.components.children.childrenIds
      .map((childId) => this.nodes.get(childId))
      .filter((n): n is BaseNode => n !== undefined);
  }

  getAncestors(id: string): BaseNode[] {
    const ancestors: BaseNode[] = [];
    let current = this.nodes.get(id);
    while (current?.parentId) {
      const parent = this.nodes.get(current.parentId);
      if (!parent) break;
      ancestors.push(parent);
      current = parent;
    }
    return ancestors;
  }

  getDescendants(id: string): BaseNode[] {
    const descendants: BaseNode[] = [];
    const walk = (nodeId: string) => {
      const node = this.nodes.get(nodeId);
      if (!node || !hasComponent(node, 'children')) return;
      for (const childId of node.components.children.childrenIds) {
        const child = this.nodes.get(childId);
        if (child) {
          descendants.push(child);
          walk(childId);
        }
      }
    };
    walk(id);
    return descendants;
  }

  // --- Color Styles ---

  getColorStyles(): ReadonlyMap<string, ColorStyle> {
    return this.colorStyles;
  }

  getColorStyle(id: string): ColorStyle | undefined {
    return this.colorStyles.get(id);
  }

  addColorStyle(style: ColorStyle): void {
    this.colorStyles.set(style.id, style);
    this.version++;
  }

  updateColorStyle(id: string, partial: Partial<Omit<ColorStyle, 'id'>>): void {
    const existing = this.colorStyles.get(id);
    if (!existing) return;
    this.colorStyles.set(id, { ...existing, ...partial, id });
    this.version++;
  }

  removeColorStyle(id: string): void {
    if (this.colorStyles.delete(id)) {
      this.version++;
    }
  }

  // --- Snapshot ---

  snapshot(): SceneSnapshot {
    return {
      nodes: structuredClone(this.nodes),
      rootIds: [...this.rootIds],
      colorStyles: structuredClone(this.colorStyles),
    };
  }

  restore(snapshot: SceneSnapshot): void {
    this.nodes = structuredClone(snapshot.nodes);
    this.rootIds = [...snapshot.rootIds];

    // Migrate legacy fills/strokes (old hex string format → new Paint format)
    for (const [, node] of this.nodes) {
      if (node.components.fills) {
        node.components.fills.fills = node.components.fills.fills.map(
          (f) => migrateFill(f)
        );
      }
      if (node.components.strokes) {
        node.components.strokes.strokes = node.components.strokes.strokes.map(
          (s) => migrateStroke(s)
        );
      }
      if (node.components.effects) {
        node.components.effects.effects = node.components.effects.effects.map(
          (e) => migrateEffect(e)
        );
      }
    }

    // Restore colorStyles (backwards-compatible)
    this.colorStyles = snapshot.colorStyles
      ? structuredClone(snapshot.colorStyles)
      : new Map();

    this.structuralVersion++;
    this.version++;
  }
}
