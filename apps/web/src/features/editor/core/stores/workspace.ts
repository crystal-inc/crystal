import { create } from 'zustand';
import { nanoid } from 'nanoid';
import { serializeSnapshot, deserializeSnapshot, type SceneSnapshot } from '@repo/engine/scene';
import { DEFAULT_VIEWPORT } from '@repo/engine/geometry';
import { storage } from '../storage';
import { useSceneStore } from './scene';
import { useViewportStore } from './viewport';
import { useSelectionStore } from './selection';
import { useEditingStore } from './editing';
import { useToolStore } from './tools';
import type { Workspace, Page, CanvasBackground } from '@repo/engine/workspace';

/**
 * In-memory cache of deserialized scene snapshots per page. Kept outside Zustand
 * state because mutating it should not trigger React re-renders — the scene
 * store's version counter handles reactivity.
 *
 * Switching pages reads/writes this cache instead of going through the
 * serialize/deserialize roundtrip, which is O(N) in nodes × 4 iterations.
 */
const snapshotCache = new Map<string, SceneSnapshot>();

interface WorkspaceState {
  workspace: Workspace | null;
  activePageId: string | null;
  pages: Map<string, Page>;

  loadWorkspace: (id: string) => Promise<boolean>;
  createWorkspace: (name: string) => Promise<string>;
  closeWorkspace: () => void;

  addPage: (name?: string) => void;
  removePage: (id: string) => void;
  renamePage: (id: string, name: string) => void;
  reorderPages: (newOrder: string[]) => void;
  duplicatePage: (id: string) => void;
  switchPage: (id: string) => void;

  setCanvasBackground: (partial: Partial<CanvasBackground>) => void;
  getCanvasBackground: () => CanvasBackground;

  save: () => Promise<void>;
}

function clearTransientState() {
  useSelectionStore.getState().clearSelection();
  useSelectionStore.getState().setHovered(null);
  useSelectionStore.getState().setDropTargetFrame(null);
  useSelectionStore.getState().setEditingPathId(null);
  useEditingStore.getState().exitEditing();
  useToolStore.getState().setTool('move');
}

function serializeActivePage(pageId: string, pages: Map<string, Page>): Page | null {
  const page = pages.get(pageId);
  if (!page) return null;

  const graph = useSceneStore.getState().graph;
  const { x, y, scale } = useViewportStore.getState();

  return {
    ...page,
    scene: serializeSnapshot(graph.snapshot()),
    viewport: { x, y, scale },
  };
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  workspace: null,
  activePageId: null,
  pages: new Map(),

  loadWorkspace: async (id) => {
    const ws = await storage.loadWorkspace(id);
    if (!ws) return false;

    // Load all pages in parallel
    const loadedPages = await Promise.all(ws.pageIds.map((pid) => storage.loadPage(pid)));
    const pages = new Map<string, Page>();
    for (const page of loadedPages) {
      if (page) pages.set(page.id, page);
    }

    const activePage = pages.get(ws.activePageId);
    if (!activePage) return false;

    // Clear stale cache from any previous workspace
    snapshotCache.clear();

    // Deserialize ALL pages into the in-memory cache once, so future switches
    // are O(clone) instead of O(deserialize + clone).
    for (const page of pages.values()) {
      snapshotCache.set(page.id, deserializeSnapshot(page.scene));
    }

    // Restore active page into the graph (with migration — first load from disk)
    const graph = useSceneStore.getState().graph;
    graph.restore(snapshotCache.get(ws.activePageId)!);
    useSceneStore.setState({
      version: graph.getVersion(),
      structuralVersion: graph.getStructuralVersion(),
    });
    useViewportStore.getState().setViewport(activePage.viewport);
    clearTransientState();

    set({ workspace: ws, activePageId: ws.activePageId, pages });
    return true;
  },

  createWorkspace: async (name) => {
    const wsId = nanoid();
    const pageId = nanoid();
    const now = Date.now();

    const page: Page = {
      id: pageId,
      workspaceId: wsId,
      name: 'Page 1',
      scene: { formatVersion: 1, nodes: {}, pages: [{ id: pageId, name: 'Page 1' }], pageChildren: { [pageId]: [] }, activePageId: pageId },
      viewport: { ...DEFAULT_VIEWPORT },
    };

    const workspace: Workspace = {
      id: wsId,
      name,
      createdAt: now,
      updatedAt: now,
      activePageId: pageId,
      pageIds: [pageId],
      canvasBackground: { pattern: 'dots', color: '#f5f5f5' },
    };

    await storage.saveWorkspace(workspace);
    await storage.savePage(page);

    // Fresh empty scene + populate cache so later switches hit the cache
    snapshotCache.clear();
    const emptySnapshot: SceneSnapshot = {
      nodes: new Map(),
      colorStyles: new Map(),
    };
    snapshotCache.set(pageId, emptySnapshot);

    const graph = useSceneStore.getState().graph;
    graph.restore(emptySnapshot, { skipMigration: true });
    useSceneStore.setState({
      version: graph.getVersion(),
      structuralVersion: graph.getStructuralVersion(),
    });
    useViewportStore.getState().resetViewport();
    clearTransientState();

    const pages = new Map<string, Page>();
    pages.set(pageId, page);
    set({ workspace, activePageId: pageId, pages });

    return wsId;
  },

  closeWorkspace: () => {
    snapshotCache.clear();
    set({ workspace: null, activePageId: null, pages: new Map() });
  },

  addPage: (name?) => {
    const { workspace, activePageId, pages } = get();
    if (!workspace || !activePageId) return;
    const pageName = name ?? `Page ${workspace.pageIds.length + 1}`;

    const graph = useSceneStore.getState().graph;

    // Snapshot outgoing page into cache
    snapshotCache.set(activePageId, graph.snapshot());

    const pageId = nanoid();
    const emptySnapshot: SceneSnapshot = {
      nodes: new Map(),
      colorStyles: new Map(),
    };
    snapshotCache.set(pageId, emptySnapshot);

    const page: Page = {
      id: pageId,
      workspaceId: workspace.id,
      name: pageName,
      scene: { formatVersion: 1, nodes: {}, pages: [{ id: pageId, name: pageName }], pageChildren: { [pageId]: [] }, activePageId: pageId },
      viewport: { ...DEFAULT_VIEWPORT },
    };

    const nextPages = new Map(pages);
    nextPages.set(pageId, page);
    const updatedWs = {
      ...workspace,
      activePageId: pageId,
      pageIds: [...workspace.pageIds, pageId],
      updatedAt: Date.now(),
    };

    // Restore empty scene for new page
    graph.restore(emptySnapshot, { skipMigration: true });
    useSceneStore.setState({
      version: graph.getVersion(),
      structuralVersion: graph.getStructuralVersion(),
    });
    useViewportStore.getState().resetViewport();
    clearTransientState();

    set({ workspace: updatedWs, activePageId: pageId, pages: nextPages });
  },

  removePage: (id) => {
    const { workspace, activePageId, pages } = get();
    if (!workspace || workspace.pageIds.length <= 1) return;

    const nextPages = new Map(pages);
    nextPages.delete(id);
    snapshotCache.delete(id);
    const newPageIds = workspace.pageIds.filter((pid) => pid !== id);
    const newActiveId = id === activePageId ? newPageIds[0] : activePageId!;

    if (id === activePageId) {
      const newActivePage = nextPages.get(newActiveId);
      if (newActivePage) {
        let snapshot = snapshotCache.get(newActiveId);
        if (!snapshot) {
          snapshot = deserializeSnapshot(newActivePage.scene);
          snapshotCache.set(newActiveId, snapshot);
        }
        const graph = useSceneStore.getState().graph;
        graph.restore(snapshot, { skipMigration: true });
        useSceneStore.setState({
          version: graph.getVersion(),
          structuralVersion: graph.getStructuralVersion(),
        });
        useViewportStore.getState().setViewport(newActivePage.viewport);
        clearTransientState();
      }
    }

    const updatedWs = {
      ...workspace,
      activePageId: newActiveId,
      pageIds: newPageIds,
      updatedAt: Date.now(),
    };

    set({ workspace: updatedWs, activePageId: newActiveId, pages: nextPages });
    // Delete only the removed page, not all pages
    storage.deletePage(id).catch(() => {});
  },

  renamePage: (id, name) => {
    const { pages } = get();
    const page = pages.get(id);
    if (!page) return;
    const nextPages = new Map(pages);
    const updated = { ...page, name };
    nextPages.set(id, updated);
    set({ pages: nextPages });
    storage.savePage(updated).catch(() => {});
  },

  reorderPages: (newOrder) => {
    const { workspace } = get();
    if (!workspace) return;
    // Validate that newOrder contains exactly the same IDs as current pageIds
    if (newOrder.length !== workspace.pageIds.length) return;
    const currentSet = new Set(workspace.pageIds);
    if (!newOrder.every((id) => currentSet.has(id))) return;

    const updatedWs = {
      ...workspace,
      pageIds: [...newOrder],
      updatedAt: Date.now(),
    };
    set({ workspace: updatedWs });
    storage.saveWorkspace(updatedWs).catch(() => {});
  },

  duplicatePage: (id) => {
    const { workspace, activePageId, pages } = get();
    if (!workspace) return;
    const source = pages.get(id);
    if (!source) return;

    const nextPages = new Map(pages);

    // If duplicating the active page, snapshot the live graph state first so
    // the copy reflects unsaved edits.
    if (activePageId === id) {
      const graph = useSceneStore.getState().graph;
      snapshotCache.set(id, graph.snapshot());
      const serialized = serializeActivePage(id, nextPages);
      if (serialized) nextPages.set(id, serialized);
    }

    const fresh = nextPages.get(id)!;
    const newId = nanoid();
    const copy: Page = {
      ...fresh,
      id: newId,
      name: `${fresh.name} copy`,
      scene: structuredClone(fresh.scene),
      viewport: { ...fresh.viewport },
    };
    nextPages.set(newId, copy);

    // Populate snapshot cache so a future switch to the copy is O(1)
    const sourceSnapshot = snapshotCache.get(id);
    if (sourceSnapshot) {
      snapshotCache.set(newId, structuredClone(sourceSnapshot));
    }

    const sourceIdx = workspace.pageIds.indexOf(id);
    const newPageIds = [
      ...workspace.pageIds.slice(0, sourceIdx + 1),
      newId,
      ...workspace.pageIds.slice(sourceIdx + 1),
    ];

    const updatedWs = {
      ...workspace,
      pageIds: newPageIds,
      updatedAt: Date.now(),
    };

    set({ workspace: updatedWs, pages: nextPages });
    storage.savePage(copy).catch(() => {});
    storage.saveWorkspace(updatedWs).catch(() => {});
  },

  switchPage: (id) => {
    const { activePageId, pages, workspace } = get();
    if (!workspace || id === activePageId || !pages.has(id)) return;

    const graph = useSceneStore.getState().graph;
    const nextPages = new Map(pages);

    // Snapshot outgoing page into in-memory cache (no serialize, no storage write).
    // Auto-save will persist it later.
    if (activePageId) {
      snapshotCache.set(activePageId, graph.snapshot());
      // Update viewport on the Page metadata so it's preserved on save
      const outgoing = nextPages.get(activePageId);
      if (outgoing) {
        const { x, y, scale } = useViewportStore.getState();
        nextPages.set(activePageId, { ...outgoing, viewport: { x, y, scale } });
      }
    }

    // Restore incoming page from cache (skip migration — in-memory data is
    // already in the new format). Fall back to deserializing from storage
    // form if the cache miss (shouldn't happen after loadWorkspace).
    let targetSnapshot = snapshotCache.get(id);
    if (!targetSnapshot) {
      const targetPage = nextPages.get(id)!;
      targetSnapshot = deserializeSnapshot(targetPage.scene);
      snapshotCache.set(id, targetSnapshot);
    }
    graph.restore(targetSnapshot, { skipMigration: true });
    useSceneStore.setState({
      version: graph.getVersion(),
      structuralVersion: graph.getStructuralVersion(),
    });

    const targetPage = nextPages.get(id)!;
    useViewportStore.getState().setViewport(targetPage.viewport);
    clearTransientState();

    const updatedWs = { ...workspace, activePageId: id, updatedAt: Date.now() };
    set({ workspace: updatedWs, activePageId: id, pages: nextPages });
  },

  setCanvasBackground: (partial) => {
    const { workspace } = get();
    if (!workspace) return;
    const current = workspace.canvasBackground;
    const updated = { ...workspace, canvasBackground: { ...current, ...partial }, updatedAt: Date.now() };
    set({ workspace: updated });
  },

  getCanvasBackground: () => {
    const { workspace } = get();
    return workspace!.canvasBackground;
  },

  save: async () => {
    const { workspace, activePageId, pages } = get();
    if (!workspace || !activePageId) return;

    // Snapshot the live graph into cache so it's consistent with what we persist
    const graph = useSceneStore.getState().graph;
    snapshotCache.set(activePageId, graph.snapshot());

    // Serialize active page for storage
    const updatedPage = serializeActivePage(activePageId, pages);
    if (!updatedPage) return;

    const nextPages = new Map(pages);
    nextPages.set(activePageId, updatedPage);
    const updatedWs = { ...workspace, updatedAt: Date.now() };
    set({ workspace: updatedWs, pages: nextPages });

    try {
      await storage.savePage(updatedPage);
      await storage.saveWorkspace(updatedWs);
    } catch (err) {
      console.warn('Auto-save failed, retrying...', err);
      // Retry once after 1s
      await new Promise((r) => setTimeout(r, 1000));
      try {
        await storage.savePage(updatedPage);
        await storage.saveWorkspace(updatedWs);
      } catch (retryErr) {
        console.error('Auto-save retry failed', retryErr);
      }
    }
  },
}));
