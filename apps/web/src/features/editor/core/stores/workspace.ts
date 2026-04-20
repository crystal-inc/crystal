import { create } from 'zustand';
import { generateId } from '@repo/shared/utils/id';
import {
  Workspace,
  serializeWorkspace,
  hydrateWorkspace,
  type CanvasBackground,
} from '@repo/engine/workspace';
import type {
  VariableSet,
  VariableMode,
  VariableCollection,
  VariableStoreSnapshot,
  Variable,
  BindingTarget,
  SetStatus,
} from '@repo/engine/variables';
import {
  propagateVariableChange,
  propagateVariableModeChange,
  parseBindingTargetKey,
} from '@repo/engine/variables';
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

  // Variable Sets
  addVariableSet: (set: VariableSet) => void;
  updateVariableSet: (id: string, partial: Partial<Omit<VariableSet, 'id'>>) => void;
  removeVariableSet: (id: string) => void;
  reorderVariableSets: (newOrder: string[]) => void;
  setVariableSetStatus: (id: string, status: SetStatus) => void;

  // Variables within sets
  setVariable: (setId: string, path: string, variable: Variable) => void;
  removeVariable: (setId: string, path: string) => void;

  // Variable Modes
  addVariableMode: (mode: VariableMode) => void;
  updateVariableMode: (id: string, partial: Partial<Omit<VariableMode, 'id'>>) => void;
  removeVariableMode: (id: string) => void;

  // Variable Collections
  addVariableCollection: (collection: VariableCollection) => void;
  updateVariableCollection: (id: string, partial: Partial<Omit<VariableCollection, 'id'>>) => void;
  removeVariableCollection: (id: string) => void;

  // Variable Store (bulk replace)
  replaceVariableStore: (snapshot: VariableStoreSnapshot) => void;

  // Active modes
  setActiveVariableMode: (collectionId: string, modeId: string) => void;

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

/**
 * Second-pass `dimension` → subtype migration using real binding sites as hints.
 *
 * `deserializeVariableStore` runs a graph-less first pass that promotes
 * variables with explicit scope tags; everything else falls back to `spacing`.
 * Here we walk every page's scene graph, collect each variable path's
 * BindingTargets, and let `migrateLegacyDimensions` refine the fallback cases
 * (e.g. a `dimension` variable bound to `cornerRadius` gets promoted to
 * `borderRadius`). The pass is idempotent — variables already promoted off
 * `dimension` are skipped.
 */
function migrateLegacyDimensionsFromGraph(workspace: Workspace) {
  const bindingsByPath = new Map<string, BindingTarget[]>();
  for (const page of workspace.getPages()) {
    for (const [, node] of page.graph.getAllNodes()) {
      const bindings = node.components.variableBindings?.bindings;
      if (!bindings) continue;
      for (const [targetKey, binding] of Object.entries(bindings)) {
        try {
          const target = parseBindingTargetKey(targetKey);
          const list = bindingsByPath.get(binding.variablePath) ?? [];
          list.push(target);
          bindingsByPath.set(binding.variablePath, list);
        } catch {
          // Unknown binding-target key — skip. Migration will fall back to
          // `spacing` if no other hints exist for this path.
        }
      }
    }
  }
  workspace.variableStore.migrateLegacyDimensions(
    (path) => bindingsByPath.get(path) ?? [],
  );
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
    migrateLegacyDimensionsFromGraph(workspace);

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

  // ── Variable Sets ──────────────────────────────────────────────────

  addVariableSet: (variableSet) => {
    const { workspace } = get();
    if (!workspace) return;
    workspace.variableStore.addSet(variableSet);
    workspace.updatedAt = Date.now();
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  updateVariableSet: (id, partial) => {
    const { workspace } = get();
    if (!workspace) return;
    workspace.variableStore.updateSet(id, partial);
    workspace.updatedAt = Date.now();
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  removeVariableSet: (id) => {
    const { workspace } = get();
    if (!workspace) return;
    workspace.variableStore.removeSet(id);
    workspace.updatedAt = Date.now();
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  reorderVariableSets: (newOrder) => {
    const { workspace } = get();
    if (!workspace) return;
    workspace.variableStore.reorderSets(newOrder);
    propagateVariableModeChange(workspace);
    workspace.updatedAt = Date.now();
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  setVariableSetStatus: (id, status) => {
    const { workspace } = get();
    if (!workspace) return;
    workspace.variableStore.setSetStatus(id, status);
    propagateVariableModeChange(workspace);
    workspace.updatedAt = Date.now();
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  // ── Variables within sets ─────────────────────────────────────────

  setVariable: (setId, path, variable) => {
    const { workspace } = get();
    if (!workspace) return;
    workspace.variableStore.setVariable(setId, path, variable);
    propagateVariableChange(workspace, new Set([path]));
    workspace.updatedAt = Date.now();
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  removeVariable: (setId, path) => {
    const { workspace } = get();
    if (!workspace) return;
    workspace.variableStore.removeVariable(setId, path);
    propagateVariableChange(workspace, new Set([path]));
    workspace.updatedAt = Date.now();
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  // ── Variable Modes ───────────────────────────────────────────────

  addVariableMode: (mode) => {
    const { workspace } = get();
    if (!workspace) return;
    workspace.variableStore.addVariableMode(mode);
    workspace.updatedAt = Date.now();
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  updateVariableMode: (id, partial) => {
    const { workspace } = get();
    if (!workspace) return;
    workspace.variableStore.updateVariableMode(id, partial);
    workspace.updatedAt = Date.now();
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  removeVariableMode: (id) => {
    const { workspace } = get();
    if (!workspace) return;
    workspace.variableStore.removeVariableMode(id);
    workspace.updatedAt = Date.now();
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  // ── Variable Collections ─────────────────────────────────────────

  addVariableCollection: (collection) => {
    const { workspace } = get();
    if (!workspace) return;
    workspace.variableStore.addVariableCollection(collection);
    workspace.updatedAt = Date.now();
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  updateVariableCollection: (id, partial) => {
    const { workspace } = get();
    if (!workspace) return;
    workspace.variableStore.updateVariableCollection(id, partial);
    workspace.updatedAt = Date.now();
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  removeVariableCollection: (id) => {
    const { workspace } = get();
    if (!workspace) return;
    workspace.variableStore.removeVariableCollection(id);
    workspace.updatedAt = Date.now();
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  // ── Variable Store (bulk replace) ──────────────────────────────────

  replaceVariableStore: (snapshot) => {
    const { workspace } = get();
    if (!workspace) return;
    workspace.variableStore.restore(snapshot);
    workspace.updatedAt = Date.now();
    propagateVariableModeChange(workspace);
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  // ── Active modes ─────────────────────────────────────────────────

  setActiveVariableMode: (collectionId, modeId) => {
    const { workspace } = get();
    if (!workspace) return;

    // Mode-as-preset: mirror the new mode's selectedSets into live setStatuses.
    // Keeps the cascade source-of-truth in the live store + enables "Modified"
    // detection (compare live state vs mode snapshot).
    const mode = workspace.variableStore.getVariableModes().get(modeId);
    if (mode) {
      for (const cfg of mode.selectedSets) {
        workspace.variableStore.setSetStatus(cfg.setId, cfg.status);
      }
    }

    workspace.variableStore.setActiveVariableMode(collectionId, modeId);
    propagateVariableModeChange(workspace);
    workspace.updatedAt = Date.now();
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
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
