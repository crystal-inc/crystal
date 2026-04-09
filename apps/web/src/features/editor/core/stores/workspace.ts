import { create } from 'zustand';
import { nanoid } from 'nanoid';
import { serializeSnapshot, deserializeSnapshot } from '@repo/engine/scene';
import { DEFAULT_VIEWPORT } from '@repo/engine/geometry';
import { storage } from '../storage';
import { useSceneStore } from './scene';
import { useViewportStore } from './viewport';
import { useSelectionStore } from './selection';
import { useEditingStore } from './editing';
import { useToolStore } from './tools';
import type { Workspace, Page } from '@repo/engine/workspace';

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
  switchPage: (id: string) => void;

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

    // Load all pages
    const pages = new Map<string, Page>();
    for (const pageId of ws.pageIds) {
      const page = await storage.loadPage(pageId);
      if (page) pages.set(pageId, page);
    }

    const activePage = pages.get(ws.activePageId);
    if (!activePage) return false;

    // Restore scene and viewport
    const snapshot = deserializeSnapshot(activePage.scene);
    useSceneStore.getState().graph.restore(snapshot);
    // Bump version counters so React re-renders
    useSceneStore.setState({
      version: useSceneStore.getState().graph.getVersion(),
      structuralVersion: useSceneStore.getState().graph.getStructuralVersion(),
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
    };

    await storage.saveWorkspace(workspace);
    await storage.savePage(page);

    // Clear scene for fresh workspace
    const graph = useSceneStore.getState().graph;
    graph.restore({ nodes: new Map(), colorStyles: new Map() });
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
    set({ workspace: null, activePageId: null, pages: new Map() });
  },

  addPage: (name?) => {
    const { workspace, activePageId, pages } = get();
    if (!workspace || !activePageId) return;
    const pageName = name ?? `Page ${workspace.pageIds.length + 1}`;

    const nextPages = new Map(pages);

    // Serialize current page before adding new one
    const updatedCurrent = serializeActivePage(activePageId, nextPages);
    if (updatedCurrent) nextPages.set(activePageId, updatedCurrent);

    const pageId = nanoid();
    const page: Page = {
      id: pageId,
      workspaceId: workspace.id,
      name: pageName,
      scene: { formatVersion: 1, nodes: {}, pages: [{ id: pageId, name: pageName }], pageChildren: { [pageId]: [] }, activePageId: pageId },
      viewport: { ...DEFAULT_VIEWPORT },
    };

    nextPages.set(pageId, page);
    const updatedWs = {
      ...workspace,
      activePageId: pageId,
      pageIds: [...workspace.pageIds, pageId],
      updatedAt: Date.now(),
    };

    // Restore empty scene for new page
    const graph = useSceneStore.getState().graph;
    graph.restore({ nodes: new Map(), colorStyles: new Map() });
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
    const newPageIds = workspace.pageIds.filter((pid) => pid !== id);
    const newActiveId = id === activePageId ? newPageIds[0] : activePageId!;

    if (id === activePageId) {
      const newActivePage = nextPages.get(newActiveId);
      if (newActivePage) {
        const snapshot = deserializeSnapshot(newActivePage.scene);
        useSceneStore.getState().graph.restore(snapshot);
        useSceneStore.setState({
          version: useSceneStore.getState().graph.getVersion(),
          structuralVersion: useSceneStore.getState().graph.getStructuralVersion(),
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
    nextPages.set(id, { ...page, name });
    set({ pages: nextPages });
  },

  switchPage: (id) => {
    const { activePageId, pages, workspace } = get();
    if (!workspace || id === activePageId || !pages.has(id)) return;

    const nextPages = new Map(pages);

    // Serialize outgoing page
    if (activePageId) {
      const updatedCurrent = serializeActivePage(activePageId, nextPages);
      if (updatedCurrent) {
        nextPages.set(activePageId, updatedCurrent);
        storage.savePage(updatedCurrent);
      }
    }

    // Restore incoming page
    const targetPage = nextPages.get(id)!;
    const snapshot = deserializeSnapshot(targetPage.scene);
    useSceneStore.getState().graph.restore(snapshot);
    useSceneStore.setState({
      version: useSceneStore.getState().graph.getVersion(),
      structuralVersion: useSceneStore.getState().graph.getStructuralVersion(),
    });
    useViewportStore.getState().setViewport(targetPage.viewport);
    clearTransientState();

    const updatedWs = { ...workspace, activePageId: id, updatedAt: Date.now() };
    set({ workspace: updatedWs, activePageId: id, pages: nextPages });
  },

  save: async () => {
    const { workspace, activePageId, pages } = get();
    if (!workspace || !activePageId) return;

    // Serialize active page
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
