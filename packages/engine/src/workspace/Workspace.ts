import { SceneGraph } from '../scene/SceneGraph';
import { cloneNode } from '../nodes/clone';
import { hasComponent } from '../nodes/guards';
import { generateId } from '@repo/shared/utils/id';
import type { ViewportState } from '../geometry/types';
import type { WorkspaceSettings } from './types';
import { DEFAULT_SETTINGS, DEFAULT_CANVAS_BACKGROUND } from './defaults';
import { DEFAULT_VIEWPORT } from '../geometry/defaults';
import { ComponentRegistry } from './components/ComponentRegistry';
import { VariableBindingIndex } from './components/BindingIndex';
import { VariableStore } from '../variables/VariableStore';
import type { NodeLifecycleHooks } from './hooks';

export interface WorkspacePage {
  id: string;
  name: string;
  graph: SceneGraph;
  viewport: ViewportState;
}

export class Workspace {
  readonly id: string;
  name: string;
  readonly createdAt: number;
  updatedAt: number;
  settings: WorkspaceSettings;

  private pages: WorkspacePage[] = [];
  private activePageId: string;
  readonly componentRegistry: ComponentRegistry;
  readonly variableStore: VariableStore;
  readonly bindingIndex: VariableBindingIndex;

  constructor(options?: {
    id?: string;
    name?: string;
    settings?: WorkspaceSettings;
  }) {
    this.id = options?.id ?? generateId();
    this.name = options?.name ?? 'Untitled';
    this.createdAt = Date.now();
    this.updatedAt = this.createdAt;
    this.settings = options?.settings ?? { ...DEFAULT_SETTINGS, canvasBackground: { ...DEFAULT_CANVAS_BACKGROUND } };
    this.componentRegistry = new ComponentRegistry();
    this.variableStore = new VariableStore();
    this.bindingIndex = new VariableBindingIndex();

    // Create default page
    const defaultPage = this.createPageInternal(generateId(), 'Page 1');
    this.pages = [defaultPage];
    this.activePageId = defaultPage.id;
  }

  // --- Page CRUD ---

  getPages(): readonly WorkspacePage[] {
    return this.pages;
  }

  getPage(pageId: string): WorkspacePage | undefined {
    return this.pages.find((p) => p.id === pageId);
  }

  getActivePage(): WorkspacePage {
    return this.pages.find((p) => p.id === this.activePageId)!;
  }

  getActivePageId(): string {
    return this.activePageId;
  }

  getActiveGraph(): SceneGraph {
    return this.getActivePage().graph;
  }

  setActivePage(pageId: string): void {
    if (this.pages.some((p) => p.id === pageId)) {
      this.activePageId = pageId;
      this.touch();
    }
  }

  addPage(name?: string, index?: number): WorkspacePage {
    const page = this.createPageInternal(generateId(), name ?? `Page ${this.pages.length + 1}`);
    if (index !== undefined) {
      this.pages = [...this.pages.slice(0, index), page, ...this.pages.slice(index)];
    } else {
      this.pages = [...this.pages, page];
    }
    this.touch();
    return page;
  }

  removePage(pageId: string): boolean {
    if (this.pages.length <= 1) return false;
    const idx = this.pages.findIndex((p) => p.id === pageId);
    if (idx === -1) return false;

    this.componentRegistry.removePage(pageId);
    this.bindingIndex.removePage(pageId);
    this.pages = this.pages.filter((p) => p.id !== pageId);

    if (this.activePageId === pageId) {
      this.activePageId = this.pages[0]!.id;
    }
    this.touch();
    return true;
  }

  renamePage(pageId: string, name: string): void {
    const page = this.pages.find((p) => p.id === pageId);
    if (page) {
      page.name = name;
      this.touch();
    }
  }

  reorderPages(newOrder: string[]): void {
    const pageMap = new Map(this.pages.map((p) => [p.id, p]));
    this.pages = newOrder.map((id) => pageMap.get(id)!).filter(Boolean);
    this.touch();
  }

  duplicatePage(pageId: string): WorkspacePage | undefined {
    const source = this.pages.find((p) => p.id === pageId);
    if (!source) return undefined;

    const sourceSnap = source.graph.snapshot();
    const sourceRootIds = sourceSnap.rootIds;
    if (sourceRootIds.length === 0 && sourceSnap.nodes.size === 0) {
      // Empty page — just create a blank copy
      const pageIndex = this.pages.findIndex((p) => p.id === pageId);
      const newPage = this.createPageInternal(generateId(), `${source.name} (copy)`);
      newPage.viewport = { ...source.viewport };
      this.pages = [
        ...this.pages.slice(0, pageIndex + 1),
        newPage,
        ...this.pages.slice(pageIndex + 1),
      ];
      this.touch();
      return newPage;
    }

    // Build ID remap: old → new
    const idMap = new Map<string, string>();
    for (const [oldId] of sourceSnap.nodes) {
      idMap.set(oldId, generateId());
    }

    // Clone nodes with remapped IDs
    const newNodes = new Map<string, import('../nodes/types').BaseNode>();
    for (const [oldId, newId] of idMap) {
      const original = sourceSnap.nodes.get(oldId)!;
      const cloned = cloneNode(original);
      cloned.id = newId;
      cloned.parentId = cloned.parentId ? (idMap.get(cloned.parentId) ?? null) : null;

      if (hasComponent(cloned, 'children')) {
        cloned.components.children = {
          ...cloned.components.children,
          childrenIds: cloned.components.children.childrenIds.map((cid) => idMap.get(cid) ?? cid),
        };
      }

      // Remap component references within the same page
      if (hasComponent(cloned, 'instance')) {
        const newMainId = idMap.get(cloned.components.instance.mainComponentId);
        const newVariantId = idMap.get(cloned.components.instance.activeVariantId);
        if (newMainId) {
          cloned.components.instance = {
            ...cloned.components.instance,
            mainComponentId: newMainId,
          };
        }
        if (newVariantId) {
          cloned.components.instance = {
            ...cloned.components.instance,
            activeVariantId: newVariantId,
          };
        }
      }
      if (hasComponent(cloned, 'componentSet')) {
        const newDefaultId = idMap.get(cloned.components.componentSet.defaultVariantId);
        if (newDefaultId) {
          cloned.components.componentSet = {
            ...cloned.components.componentSet,
            defaultVariantId: newDefaultId,
          };
        }
      }

      newNodes.set(newId, cloned);
    }

    // Build new rootIds
    const newRootIds = sourceRootIds.map((id) => idMap.get(id)!);

    // Create new page and restore the cloned snapshot
    const pageIndex = this.pages.findIndex((p) => p.id === pageId);
    const newPage = this.createPageInternal(generateId(), `${source.name} (copy)`);
    newPage.viewport = { ...source.viewport };
    newPage.graph.restore({ nodes: newNodes, rootIds: newRootIds }, { skipMigration: true });

    // Rebuild indexes for the new page (restore doesn't fire hooks)
    this.componentRegistry.rebuildPage(newPage.id, newPage.graph);
    this.bindingIndex.rebuildPage(newPage.id, newPage.graph);

    this.pages = [
      ...this.pages.slice(0, pageIndex + 1),
      newPage,
      ...this.pages.slice(pageIndex + 1),
    ];
    this.touch();
    return newPage;
  }

  // --- Indexes ---

  /** Rebuild all indexes by scanning all pages. Call after hydration. */
  rebuildIndexes(): void {
    for (const page of this.pages) {
      this.componentRegistry.rebuildPage(page.id, page.graph);
      this.bindingIndex.rebuildPage(page.id, page.graph);
    }
  }

  // --- Internal ---

  /** @internal Exposed for hydration in workspace/serialization.ts */
  createPageInternal(id: string, name: string): WorkspacePage {
    const graph = new SceneGraph();
    const componentHooks = this.componentRegistry.createHooksForPage(id, () => graph);
    const bindingHooks = this.bindingIndex.createHooksForPage(id, () => graph);
    graph.setHooks(mergeHooks(componentHooks, bindingHooks));
    return { id, name, graph, viewport: { ...DEFAULT_VIEWPORT } };
  }

  private touch(): void {
    this.updatedAt = Date.now();
  }
}

/** Combine multiple hook sets into one that calls all of them. */
function mergeHooks(...hookSets: NodeLifecycleHooks[]): NodeLifecycleHooks {
  return {
    onNodeAdded: (node) => {
      for (const hooks of hookSets) hooks.onNodeAdded?.(node);
    },
    onNodeRemoved: (nodeId, node) => {
      for (const hooks of hookSets) hooks.onNodeRemoved?.(nodeId, node);
    },
    onComponentChanged: (nodeId, componentKey) => {
      for (const hooks of hookSets) hooks.onComponentChanged?.(nodeId, componentKey);
    },
  };
}
