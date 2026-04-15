import { create } from 'zustand';
import { generateId } from '@repo/shared/utils/id';
import {
  Workspace,
  serializeWorkspace,
  hydrateWorkspace,
  type CanvasBackground,
} from '@repo/engine/workspace';
import { storage } from '../storage';
import { useSceneStore } from './scene';
import { useViewportStore } from './viewport';
import { useSelectionStore } from './selection';
import { useEditingStore } from './editing';
import { useToolStore } from './tools';

interface WorkspaceState {
  workspace: Workspace | null;
  /** Monotonic counter bumped on every structural workspace change (page add/remove/switch/reorder).
   *  Zustand selectors compare this to detect changes. */
  wsVersion: number;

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

/** Save current viewport into the active workspace page. */
function saveViewportToActivePage(workspace: Workspace) {
  const page = workspace.getActivePage();
  const { x, y, scale } = useViewportStore.getState();
  page.viewport = { x, y, scale };
}

/** Restore viewport from a workspace page. */
function restoreViewportFromPage(workspace: Workspace) {
  const page = workspace.getActivePage();
  useViewportStore.getState().setViewport(page.viewport);
}

/** Bump the scene store so it picks up the new active graph. */
function syncSceneFromWorkspace(workspace: Workspace) {
  const graph = workspace.getActiveGraph();
  useSceneStore.setState({
    graph,
    version: graph.getVersion(),
    structuralVersion: graph.getStructuralVersion(),
  });
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  workspace: null,
  wsVersion: 0,

  loadWorkspace: async (id) => {
    const wsData = await storage.loadWorkspace(id);
    if (!wsData) return false;

    // Load all pages in parallel
    const loadedPages = await Promise.all(
      wsData.pageIds.map((pid) => storage.loadPage(pid)),
    );
    const pages = loadedPages.filter(
      (p): p is NonNullable<typeof p> => p !== null,
    );

    if (pages.length === 0) return false;

    const workspace = hydrateWorkspace(wsData, pages);

    syncSceneFromWorkspace(workspace);
    restoreViewportFromPage(workspace);
    clearTransientState();

    set((s) => ({ workspace, wsVersion: s.wsVersion + 1 }));
    return true;
  },

  createWorkspace: async (name) => {
    const wsId = generateId();
    const workspace = new Workspace({ id: wsId, name });

    // Persist the initial state
    const { workspace: wsData, pages } = serializeWorkspace(workspace);
    await storage.saveWorkspace(wsData);
    for (const page of pages) {
      await storage.savePage(page);
    }

    syncSceneFromWorkspace(workspace);
    useViewportStore.getState().resetViewport();
    clearTransientState();

    set((s) => ({ workspace, wsVersion: s.wsVersion + 1 }));
    return wsId;
  },

  closeWorkspace: () => {
    set((s) => ({ workspace: null, wsVersion: s.wsVersion + 1 }));
  },

  addPage: (name?) => {
    const { workspace } = get();
    if (!workspace) return;

    // Save viewport for the page we're leaving
    saveViewportToActivePage(workspace);

    const newPage = workspace.addPage(name);
    workspace.setActivePage(newPage.id);

    syncSceneFromWorkspace(workspace);
    useViewportStore.getState().resetViewport();
    clearTransientState();

    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  removePage: (id) => {
    const { workspace } = get();
    if (!workspace) return;

    const wasActive = workspace.getActivePageId() === id;
    const removed = workspace.removePage(id);
    if (!removed) return;

    if (wasActive) {
      syncSceneFromWorkspace(workspace);
      restoreViewportFromPage(workspace);
      clearTransientState();
    }

    set((s) => ({ wsVersion: s.wsVersion + 1 }));
    storage.deletePage(id).catch(() => {});
  },

  renamePage: (id, name) => {
    const { workspace } = get();
    if (!workspace) return;

    workspace.renamePage(id, name);
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  reorderPages: (newOrder) => {
    const { workspace } = get();
    if (!workspace) return;

    workspace.reorderPages(newOrder);
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  duplicatePage: (id) => {
    const { workspace } = get();
    if (!workspace) return;

    workspace.duplicatePage(id);
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  switchPage: (id) => {
    const { workspace } = get();
    if (!workspace || id === workspace.getActivePageId()) return;
    if (!workspace.getPage(id)) return;

    // Save viewport for the page we're leaving
    saveViewportToActivePage(workspace);

    workspace.setActivePage(id);

    syncSceneFromWorkspace(workspace);
    restoreViewportFromPage(workspace);
    clearTransientState();

    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  setCanvasBackground: (partial) => {
    const { workspace } = get();
    if (!workspace) return;
    const current = workspace.settings.canvasBackground;
    workspace.settings.canvasBackground = { ...current, ...partial };
    workspace.updatedAt = Date.now();
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  getCanvasBackground: () => {
    const { workspace } = get();
    return workspace!.settings.canvasBackground;
  },

  save: async () => {
    const { workspace } = get();
    if (!workspace) return;

    // Make sure the current viewport is persisted on the active page
    saveViewportToActivePage(workspace);
    workspace.updatedAt = Date.now();

    const { workspace: wsData, pages } = serializeWorkspace(workspace);

    try {
      await storage.saveWorkspace(wsData);
      for (const page of pages) {
        await storage.savePage(page);
      }
    } catch (err) {
      console.warn('Auto-save failed, retrying...', err);
      await new Promise((r) => setTimeout(r, 1000));
      try {
        await storage.saveWorkspace(wsData);
        for (const page of pages) {
          await storage.savePage(page);
        }
      } catch (retryErr) {
        console.error('Auto-save retry failed', retryErr);
      }
    }
  },
}));
