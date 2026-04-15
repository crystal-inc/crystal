import type { BaseNode, NodeComponents, OptionalComponentKey } from '../nodes/types';
import { hasComponent, canAcceptChild } from '../nodes/guards';
import { roundTransform } from '../nodes/roundTransform';
import type { ColorStyle, Paint } from '@repo/paint';
import { migrateFill, migrateStroke, migrateEffect } from '@repo/paint';

// --- Fast manual deep-clone helpers (5-10x faster than structuredClone) ---

function clonePaint(paint: Paint): Paint {
  if (paint.type === 'solid') {
    return { type: 'solid', color: { ...paint.color } };
  }
  // Gradient paints — clone stops with nested color objects
  return {
    ...paint,
    stops: paint.stops.map((s) => ({ ...s, color: { ...s.color } })),
  } as Paint;
}

function cloneNode(node: BaseNode): BaseNode {
  const c = node.components;
  const components: NodeComponents = {
    transform: { ...c.transform },
    appearance: { ...c.appearance },
  };

  if (c.fills) {
    components.fills = {
      fills: c.fills.fills.map((f) => ({ ...f, paint: clonePaint(f.paint) })),
    };
  }
  if (c.strokes) {
    components.strokes = {
      strokes: c.strokes.strokes.map((s) => ({ ...s, paint: clonePaint(s.paint) })),
    };
  }
  if (c.cornerRadius) {
    const cr = c.cornerRadius.cornerRadius;
    components.cornerRadius = {
      cornerRadius: Array.isArray(cr) ? ([...cr] as [number, number, number, number]) : cr,
    };
  }
  if (c.cornerSmoothing) {
    components.cornerSmoothing = { ...c.cornerSmoothing };
  }
  if (c.children) {
    components.children = { ...c.children, childrenIds: [...c.children.childrenIds] };
  }
  if (c.text) {
    components.text = { ...c.text };
  }
  if (c.points) {
    components.points = { points: c.points.points.map((p) => [...p] as [number, number]) };
  }
  if (c.arrowheads) {
    components.arrowheads = { ...c.arrowheads };
  }
  if (c.image) {
    components.image = { ...c.image };
  }
  if (c.effects) {
    components.effects = {
      effects: c.effects.effects.map((e) => ({
        ...e,
        // color may be a legacy hex string — only spread if it's an RGBA object
        color: e.color
          ? typeof e.color === 'string'
            ? e.color
            : { ...e.color }
          : undefined,
        offset: e.offset ? { ...e.offset } : undefined,
      })),
    };
  }
  if (c.path) {
    components.path = {
      subPaths: c.path.subPaths.map((sp) => ({
        ...sp,
        vertices: sp.vertices.map((v) => ({
          ...v,
          handleIn: v.handleIn ? { ...v.handleIn } : null,
          handleOut: v.handleOut ? { ...v.handleOut } : null,
        })),
      })),
      fillRule: c.path.fillRule,
    };
  }

  return {
    id: node.id,
    type: node.type,
    name: node.name,
    parentId: node.parentId,
    components,
  };
}

export interface Page {
  id: string;
  name: string;
}

export interface SceneSnapshot {
  nodes: Map<string, BaseNode>;
  colorStyles?: Map<string, ColorStyle>;
  pages?: Page[];
  pageChildren?: Map<string, string[]>;
  activePageId?: string;
}

export class SceneGraph {
  private nodes = new Map<string, BaseNode>();
  private version = 0;
  private structuralVersion = 0;
  private colorStyles = new Map<string, ColorStyle>();
  private pages: Page[] = [];
  private pageChildren = new Map<string, string[]>();
  private activePageId = '';
  private changedNodeIds = new Set<string>();

  constructor() {
    const defaultPage: Page = { id: 'page_1', name: 'Page 1' };
    this.pages = [defaultPage];
    this.pageChildren.set(defaultPage.id, []);
    this.activePageId = defaultPage.id;
  }

  // --- CRUD ---

  addNode(node: BaseNode, parentId?: string | null, index?: number): void {
    parentId = this.resolveValidParent(parentId, node);

    const newNode = {
      ...node,
      parentId: parentId ?? null,
      components: {
        ...node.components,
        transform: roundTransform(node.components.transform),
      },
    };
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
        const pageRoots = this.pageChildren.get(this.activePageId)!;
        if (index !== undefined) {
          this.pageChildren.set(this.activePageId, [
            ...pageRoots.slice(0, index), node.id, ...pageRoots.slice(index),
          ]);
        } else {
          this.pageChildren.set(this.activePageId, [...pageRoots, node.id]);
        }
      }
    } else {
      const pageRoots = this.pageChildren.get(this.activePageId)!;
      if (index !== undefined) {
        this.pageChildren.set(this.activePageId, [
          ...pageRoots.slice(0, index), node.id, ...pageRoots.slice(index),
        ]);
      } else {
        this.pageChildren.set(this.activePageId, [...pageRoots, node.id]);
      }
    }
    this.changedNodeIds.add('__all__');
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
    for (const [pageId, children] of this.pageChildren) {
      const idx = children.indexOf(id);
      if (idx !== -1) {
        this.pageChildren.set(pageId, children.filter((rid) => rid !== id));
        break;
      }
    }
    this.changedNodeIds.add('__all__');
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
      for (const [pageId, children] of this.pageChildren) {
        const idx = children.indexOf(id);
        if (idx !== -1) {
          this.pageChildren.set(pageId, children.filter((rid) => rid !== id));
          break;
        }
      }
    }

    let resolvedParentId = this.resolveValidParent(newParentId, node);

    if (resolvedParentId) {
      const newParent = this.nodes.get(resolvedParentId);
      if (newParent && hasComponent(newParent, 'children')) {
        const childrenIds = [...newParent.components.children.childrenIds];
        if (index !== undefined) {
          childrenIds.splice(index, 0, id);
        } else {
          childrenIds.push(id);
        }
        this.nodes.set(resolvedParentId, {
          ...newParent,
          components: {
            ...newParent.components,
            children: { ...newParent.components.children, childrenIds },
          },
        });
      } else {
        // Target parent missing or can't accept children — fall back to root
        resolvedParentId = null;
        const pageRoots = this.pageChildren.get(this.activePageId)!;
        if (index !== undefined) {
          this.pageChildren.set(this.activePageId, [
            ...pageRoots.slice(0, index), id, ...pageRoots.slice(index),
          ]);
        } else {
          this.pageChildren.set(this.activePageId, [...pageRoots, id]);
        }
      }
    } else {
      const pageRoots = this.pageChildren.get(this.activePageId)!;
      if (index !== undefined) {
        this.pageChildren.set(this.activePageId, [
          ...pageRoots.slice(0, index), id, ...pageRoots.slice(index),
        ]);
      } else {
        this.pageChildren.set(this.activePageId, [...pageRoots, id]);
      }
    }

    this.nodes.set(id, { ...node, parentId: resolvedParentId });
    this.changedNodeIds.add('__all__');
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
    this.changedNodeIds.add('__all__');
    this.structuralVersion++;
    this.version++;
  }

  updateNode(id: string, partial: Partial<Pick<BaseNode, 'name'>>): void {
    const node = this.nodes.get(id);
    if (!node) return;
    Object.assign(node, partial);
    this.changedNodeIds.add(id);
    this.version++;
  }

  updateComponent<K extends keyof NodeComponents>(
    nodeId: string,
    key: K,
    partial: Partial<NonNullable<NodeComponents[K]>>,
  ): void {
    const node = this.nodes.get(nodeId);
    if (!node) return;
    const value = key === 'transform' ? roundTransform(partial) : partial;
    const existing = node.components[key];
    if (existing) {
      Object.assign(existing, value);
    } else {
      (node.components as any)[key] = { ...value };
    }
    this.changedNodeIds.add(nodeId);
    this.version++;
  }

  removeComponent<K extends OptionalComponentKey>(nodeId: string, key: K): void {
    const node = this.nodes.get(nodeId);
    if (!node) return;
    const { [key]: _removed, ...rest } = node.components;
    this.nodes.set(nodeId, {
      ...node,
      components: rest as NodeComponents,
    });
    this.changedNodeIds.add('__all__');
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

  addPage(page: Page, index?: number): void {
    if (index !== undefined) {
      this.pages = [...this.pages.slice(0, index), page, ...this.pages.slice(index)];
    } else {
      this.pages = [...this.pages, page];
    }
    this.pageChildren.set(page.id, []);
    this.changedNodeIds.add('__all__');
    this.structuralVersion++;
    this.version++;
  }

  setActivePage(pageId: string): void {
    if (!this.pageChildren.has(pageId)) return;
    this.activePageId = pageId;
    this.changedNodeIds.add('__all__');
    this.structuralVersion++;
    this.version++;
  }

  removePage(pageId: string): void {
    if (this.pages.length <= 1) return;

    const children = this.pageChildren.get(pageId);
    if (!children) return;

    // Remove all root nodes and their descendants
    for (const rootId of [...children]) {
      this.removeNode(rootId);
    }
    this.pageChildren.delete(pageId);
    this.pages = this.pages.filter((p) => p.id !== pageId);

    if (this.activePageId === pageId) {
      this.activePageId = this.pages[0]!.id;
    }

    this.changedNodeIds.add('__all__');
    this.structuralVersion++;
    this.version++;
  }

  renamePage(pageId: string, name: string): void {
    this.pages = this.pages.map((p) => (p.id === pageId ? { ...p, name } : p));
    this.changedNodeIds.add('__all__');
    this.version++;
  }

  reorderPages(newOrder: string[]): void {
    const pageMap = new Map(this.pages.map((p) => [p.id, p]));
    this.pages = newOrder.map((id) => pageMap.get(id)!).filter(Boolean);
    this.changedNodeIds.add('__all__');
    this.structuralVersion++;
    this.version++;
  }

  duplicatePage(pageId: string, idGenerator: () => string): Page | undefined {
    const children = this.pageChildren.get(pageId);
    if (!children) return undefined;

    const newPageId = idGenerator();
    const newPage: Page = {
      id: newPageId,
      name: `${this.pages.find((p) => p.id === pageId)!.name} (copy)`,
    };

    // Build ID remap: old → new
    const idMap = new Map<string, string>();
    const collectIds = (nodeId: string) => {
      idMap.set(nodeId, idGenerator());
      const node = this.nodes.get(nodeId);
      if (node && hasComponent(node, 'children')) {
        for (const childId of node.components.children.childrenIds) {
          collectIds(childId);
        }
      }
    };
    for (const rootId of children) {
      collectIds(rootId);
    }

    // Clone nodes with remapped IDs
    for (const [oldId, newId] of idMap) {
      const original = this.nodes.get(oldId)!;
      const cloned = cloneNode(original);
      cloned.id = newId;
      cloned.parentId = cloned.parentId ? (idMap.get(cloned.parentId) ?? null) : null;
      if (hasComponent(cloned, 'children')) {
        cloned.components.children = {
          ...cloned.components.children,
          childrenIds: cloned.components.children.childrenIds.map((cid) => idMap.get(cid) ?? cid),
        };
      }
      this.nodes.set(newId, cloned);
    }

    // Set up new page with remapped root IDs
    const newRootIds = children.map((id) => idMap.get(id)!);
    const pageIndex = this.pages.findIndex((p) => p.id === pageId);
    this.pages = [...this.pages.slice(0, pageIndex + 1), newPage, ...this.pages.slice(pageIndex + 1)];
    this.pageChildren.set(newPageId, newRootIds);

    this.changedNodeIds.add('__all__');
    this.structuralVersion++;
    this.version++;
    return newPage;
  }

  getRootIds(): readonly string[] {
    return this.pageChildren.get(this.activePageId) ?? [];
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

  /**
   * Returns the set of node IDs that changed since the last flush, then resets
   * the internal tracker. Structural changes (add/remove/move) produce `'__all__'`.
   *
   * @internal Single-consumer API — only DirtyTracker should call this.
   * A second consumer would steal changes and cause the renderer to miss updates.
   */
  flushChangedNodeIds(): Set<string> {
    const result = this.changedNodeIds;
    this.changedNodeIds = new Set();
    return result;
  }

  /** Walk up from parentId until a parent that accepts the child is found. Returns null for root. */
  resolveValidParent(parentId: string | null | undefined, child: BaseNode): string | null {
    let id = parentId ?? null;
    while (id) {
      const parent = this.nodes.get(id);
      if (!parent) return null;
      const currentId = id;
      if (canAcceptChild(
        parent,
        child,
        () => this.getAncestors(currentId),
        (nid) => this.getDescendants(nid),
      )) return id;
      id = parent.parentId;
    }
    return null;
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
    this.changedNodeIds.add('__all__');
    this.version++;
  }

  updateColorStyle(id: string, partial: Partial<Omit<ColorStyle, 'id'>>): void {
    const existing = this.colorStyles.get(id);
    if (!existing) return;
    this.colorStyles.set(id, { ...existing, ...partial, id });
    this.changedNodeIds.add('__all__');
    this.version++;
  }

  removeColorStyle(id: string): void {
    if (this.colorStyles.delete(id)) {
      this.changedNodeIds.add('__all__');
      this.version++;
    }
  }

  // --- Snapshot ---

  snapshot(): SceneSnapshot {
    const clonedNodes = new Map<string, BaseNode>();
    for (const [id, node] of this.nodes) {
      clonedNodes.set(id, cloneNode(node));
    }
    const clonedColorStyles = new Map(
      [...this.colorStyles].map(
        ([id, cs]) => [id, { ...cs, paint: clonePaint(cs.paint) }] as const,
      ),
    );
    const clonedPageChildren = new Map<string, string[]>(
      [...this.pageChildren].map(([id, arr]) => [id, [...arr]]),
    );
    return {
      nodes: clonedNodes,
      colorStyles: clonedColorStyles,
      pages: this.pages.map((p) => ({ ...p })),
      pageChildren: clonedPageChildren,
      activePageId: this.activePageId,
    };
  }

  restore(snapshot: SceneSnapshot, options?: { skipMigration?: boolean }): void {
    // Deep-clone nodes from snapshot via manual clone (avoids structuredClone)
    const clonedNodes = new Map<string, BaseNode>();
    for (const [id, node] of snapshot.nodes) {
      clonedNodes.set(id, cloneNode(node));
    }
    this.nodes = clonedNodes;

    // Migrate legacy fills/strokes (old hex string format → new Paint format).
    // Skippable for in-memory restores where data is already in the new format
    // (e.g. switching between cached page snapshots during a session).
    if (!options?.skipMigration) {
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
    }

    // Restore colorStyles (backwards-compatible)
    if (snapshot.colorStyles) {
      this.colorStyles = new Map(
        [...snapshot.colorStyles].map(
          ([id, cs]) => [id, { ...cs, paint: clonePaint(cs.paint) }] as const,
        ),
      );
    } else {
      this.colorStyles = new Map();
    }

    // Restore pages (backwards-compatible)
    if (snapshot.pages && snapshot.pageChildren && snapshot.activePageId) {
      this.pages = snapshot.pages.map((p) => ({ ...p }));
      this.pageChildren = new Map<string, string[]>(
        [...snapshot.pageChildren].map(([k, v]) => [k, [...v]]),
      );
      this.activePageId = snapshot.activePageId;
    } else {
      const defaultPage: Page = { id: 'page_1', name: 'Page 1' };
      this.pages = [defaultPage];
      this.pageChildren = new Map([['page_1', []]]);
      this.activePageId = 'page_1';
    }
    this.changedNodeIds.add('__all__');
    this.structuralVersion++;
    this.version++;
  }
}
