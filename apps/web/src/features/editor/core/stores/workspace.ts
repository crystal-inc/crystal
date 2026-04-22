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
  RemapReport,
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
import { getHistoryManager } from '@/shared/history/useHistory';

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
  renameVariable: (
    setId: string,
    oldPath: string,
    newPath: string,
    opts: { updateConsumers: boolean },
  ) => RemapReport;
  bulkRenameVariables: (
    setId: string,
    pairs: Array<{ oldPath: string; newPath: string }>,
  ) => {
    variablesUpdated: string[];
    nodesUpdated: string[];
    conflicts: Array<{ oldPath: string; newPath: string }>;
  };
  /**
   * Atomic rename-and-update — a single history entry covering both the
   * path change (with consumer rewriting) and the field updates. Used by
   * the edit modal so one Save click = one undo step.
   */
  updateVariableAtomic: (
    setId: string,
    oldPath: string,
    newPath: string,
    variable: Variable,
  ) => { conflict: boolean };

  // Variable groups (dot-path prefix operations)
  renameVariableGroup: (
    setId: string,
    oldPrefix: string,
    newPrefix: string,
  ) => { variablesUpdated: string[]; nodesUpdated: string[] };
  duplicateVariableGroup: (setId: string, prefix: string) => void;
  deleteVariableGroup: (setId: string, prefix: string) => void;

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
  clearActiveVariableMode: (collectionId: string) => void;

  // Base font size (px) for rem-unit resolution
  setBaseFontSize: (value: number) => void;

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

export const useWorkspaceStore = create<WorkspaceState>((set, get) => {
  /**
   * Wraps every variable-store mutation with the common bookkeeping:
   *
   *   1. History capture (coalescable if `coalesceKey` is provided).
   *   2. Bail out when no workspace is loaded (returns `fallback`).
   *   3. Run `fn` — free to mutate the store, call `propagateVariable*`,
   *      read whatever it needs.
   *   4. Stamp `updatedAt` and bump `wsVersion` so subscribers re-render.
   *
   * Return-less mutations call the void overload; the generic form is for
   * actions that hand back a report (rename, bulk rename, group rename).
   */
  function mutateVariables(
    label: string,
    fn: (workspace: Workspace) => void,
    opts?: { coalesceKey?: string },
  ): void;
  function mutateVariables<T>(
    label: string,
    fn: (workspace: Workspace) => T,
    opts: { fallback: T; coalesceKey?: string },
  ): T;
  function mutateVariables<T>(
    label: string,
    fn: (workspace: Workspace) => T | void,
    opts?: { fallback?: T; coalesceKey?: string },
  ): T | void {
    getHistoryManager().capture(label, opts?.coalesceKey ? { coalesceKey: opts.coalesceKey } : undefined);
    const { workspace } = get();
    if (!workspace) return opts?.fallback;
    const result = fn(workspace);
    workspace.updatedAt = Date.now();
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
    return result;
  }

  return {
  workspace: null,
  wsVersion: 0,

  loadWorkspace: async (id) => {
    getHistoryManager().clear();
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
    getHistoryManager().clear();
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

  addVariableSet: (variableSet) =>
    mutateVariables('Add variable set', (ws) => {
      ws.variableStore.addSet(variableSet);
    }),

  updateVariableSet: (id, partial) =>
    mutateVariables(
      'Rename variable set',
      (ws) => {
        ws.variableStore.updateSet(id, partial);
      },
      { coalesceKey: `rename-set:${id}` },
    ),

  removeVariableSet: (id) =>
    mutateVariables('Delete variable set', (ws) => {
      ws.variableStore.removeSet(id);
    }),

  reorderVariableSets: (newOrder) =>
    mutateVariables('Reorder variable sets', (ws) => {
      ws.variableStore.reorderSets(newOrder);
      propagateVariableModeChange(ws);
    }),

  setVariableSetStatus: (id, status) =>
    mutateVariables('Change set status', (ws) => {
      ws.variableStore.setSetStatus(id, status);
      // Manually overriding a set's status exits theme context. Stored theme
      // `selectedSets` are unchanged — re-activating from the dropdown
      // restores them (losing this override).
      ws.variableStore.clearAllActiveVariableModes();
      propagateVariableModeChange(ws);
    }),

  // ── Variables within sets ─────────────────────────────────────────

  setVariable: (setId, path, variable) =>
    mutateVariables(
      'Edit variable',
      (ws) => {
        ws.variableStore.setVariable(setId, path, variable);
        propagateVariableChange(ws, new Set([path]));
      },
      { coalesceKey: `set-variable:${setId}:${path}` },
    ),

  removeVariable: (setId, path) =>
    mutateVariables('Delete variable', (ws) => {
      ws.variableStore.removeVariable(setId, path);
      propagateVariableChange(ws, new Set([path]));
    }),

  renameVariable: (setId, oldPath, newPath, opts) =>
    mutateVariables(
      'Rename variable',
      (ws) => {
        const pages = [...ws.getPages()].map((p) => ({ id: p.id, graph: p.graph }));
        const report = ws.variableStore.renameVariable(setId, oldPath, newPath, {
          updateConsumers: opts.updateConsumers,
          pages,
        });
        // Propagate both paths so consumers that referenced either one get re-resolved.
        propagateVariableChange(ws, new Set([oldPath, newPath]));
        return report;
      },
      { fallback: { oldPath, newPath, variablesUpdated: [], nodesUpdated: [], conflict: false } },
    ),

  updateVariableAtomic: (setId, oldPath, newPath, variable) =>
    mutateVariables(
      'Edit variable',
      (ws) => {
        const pages = [...ws.getPages()].map((p) => ({ id: p.id, graph: p.graph }));
        if (oldPath !== newPath) {
          const report = ws.variableStore.renameVariable(setId, oldPath, newPath, {
            updateConsumers: true,
            pages,
          });
          if (report.conflict) return { conflict: true };
        }
        ws.variableStore.setVariable(setId, newPath, variable);
        propagateVariableChange(ws, new Set([oldPath, newPath]));
        return { conflict: false };
      },
      { fallback: { conflict: false } },
    ),

  bulkRenameVariables: (setId, pairs) =>
    mutateVariables(
      `Bulk rename ${pairs.length} variables`,
      (ws) => {
        const pages = [...ws.getPages()].map((p) => ({ id: p.id, graph: p.graph }));
        const variablesUpdated: string[] = [];
        const nodesUpdated = new Set<string>();
        const conflicts: Array<{ oldPath: string; newPath: string }> = [];
        const touchedPaths = new Set<string>();
        for (const { oldPath, newPath } of pairs) {
          if (oldPath === newPath) continue;
          const report = ws.variableStore.renameVariable(setId, oldPath, newPath, {
            updateConsumers: true,
            pages,
          });
          if (report.conflict) {
            conflicts.push({ oldPath, newPath });
            continue;
          }
          variablesUpdated.push(...report.variablesUpdated);
          for (const id of report.nodesUpdated) nodesUpdated.add(id);
          touchedPaths.add(oldPath);
          touchedPaths.add(newPath);
        }
        // ONE propagation pass + ONE wsVersion bump for the whole batch.
        propagateVariableChange(ws, touchedPaths);
        return { variablesUpdated, nodesUpdated: [...nodesUpdated], conflicts };
      },
      { fallback: { variablesUpdated: [], nodesUpdated: [], conflicts: [] } },
    ),

  // ── Variable Groups (dot-path prefix ops) ────────────────────────

  renameVariableGroup: (setId, oldPrefix, newPrefix) =>
    mutateVariables(
      `Rename group ${oldPrefix}`,
      (ws) => {
        const variableSet = ws.variableStore.getSet(setId);
        if (!variableSet) return { variablesUpdated: [], nodesUpdated: [] };
        const matching = getVariablePathsByPrefix(variableSet, oldPrefix);
        const pages = [...ws.getPages()].map((p) => ({ id: p.id, graph: p.graph }));
        const allReports: RemapReport[] = [];
        const touchedPaths = new Set<string>();
        for (const oldPath of matching) {
          const newPath = newPrefix + oldPath.slice(oldPrefix.length);
          touchedPaths.add(oldPath);
          touchedPaths.add(newPath);
          const report = ws.variableStore.renameVariable(setId, oldPath, newPath, {
            updateConsumers: true,
            pages,
          });
          allReports.push(report);
        }
        propagateVariableChange(ws, touchedPaths);
        return {
          variablesUpdated: allReports.flatMap((r) => r.variablesUpdated),
          nodesUpdated: [...new Set(allReports.flatMap((r) => r.nodesUpdated))],
        };
      },
      { fallback: { variablesUpdated: [], nodesUpdated: [] } },
    ),

  duplicateVariableGroup: (setId, prefix) =>
    mutateVariables(`Duplicate group ${prefix}`, (ws) => {
      const variableSet = ws.variableStore.getSet(setId);
      if (!variableSet) return;

      const matching = Object.entries(variableSet.variables).filter(([p]) =>
        matchesVariablePrefix(p, prefix),
      );
      // Find a unique new prefix suffix.
      let newPrefix = `${prefix}-copy`;
      let i = 1;
      while (Object.keys(variableSet.variables).some((p) => matchesVariablePrefix(p, newPrefix))) {
        i++;
        newPrefix = `${prefix}-copy-${i}`;
      }
      for (const [oldPath, variable] of matching) {
        const newPath = newPrefix + oldPath.slice(prefix.length);
        ws.variableStore.setVariable(setId, newPath, {
          ...structuredClone(variable),
          name: newPath,
        });
      }
    }),

  deleteVariableGroup: (setId, prefix) =>
    mutateVariables(`Delete group ${prefix}`, (ws) => {
      const variableSet = ws.variableStore.getSet(setId);
      if (!variableSet) return;
      const matching = getVariablePathsByPrefix(variableSet, prefix);
      for (const oldPath of matching) {
        ws.variableStore.removeVariable(setId, oldPath);
      }
      propagateVariableChange(ws, new Set(matching));
    }),

  // ── Variable Modes ───────────────────────────────────────────────

  addVariableMode: (mode) =>
    mutateVariables('Add mode', (ws) => {
      ws.variableStore.addVariableMode(mode);
    }),

  updateVariableMode: (id, partial) =>
    mutateVariables('Update mode', (ws) => {
      ws.variableStore.updateVariableMode(id, partial);
    }),

  removeVariableMode: (id) =>
    mutateVariables('Delete mode', (ws) => {
      ws.variableStore.removeVariableMode(id);
    }),

  // ── Variable Collections ─────────────────────────────────────────

  addVariableCollection: (collection) =>
    mutateVariables('Add collection', (ws) => {
      ws.variableStore.addVariableCollection(collection);
    }),

  updateVariableCollection: (id, partial) =>
    mutateVariables('Update collection', (ws) => {
      ws.variableStore.updateVariableCollection(id, partial);
    }),

  removeVariableCollection: (id) =>
    mutateVariables('Delete collection', (ws) => {
      ws.variableStore.removeVariableCollection(id);
    }),

  // ── Variable Store (bulk replace) ──────────────────────────────────

  // NOTE: `replaceVariableStore` is intentionally NOT wrapped in capture() —
  // the HistoryManager's restore() bridge calls it, and a self-capturing
  // restore path would corrupt the undo/redo stacks. Callers that want an
  // undo checkpoint (e.g. import) must call `getHistoryManager().capture()`
  // themselves before invoking this action.
  replaceVariableStore: (snapshot) => {
    const { workspace } = get();
    if (!workspace) return;
    workspace.variableStore.restore(snapshot);
    workspace.updatedAt = Date.now();
    propagateVariableModeChange(workspace);
    set((s) => ({ wsVersion: s.wsVersion + 1 }));
  },

  // ── Active modes ─────────────────────────────────────────────────

  setActiveVariableMode: (collectionId, modeId) =>
    mutateVariables('Switch mode', (ws) => {
      // Register the new active mode first, then rebuild live set statuses
      // from the union of every active mode. Any set not listed by any
      // active mode becomes `disabled` — matches Tokens Studio's rule that
      // activating a theme deactivates sets it doesn't cover.
      ws.variableStore.setActiveVariableMode(collectionId, modeId);
      ws.variableStore.applySetStatusesFromActiveModes();
      propagateVariableModeChange(ws);
    }),

  clearActiveVariableMode: (collectionId) =>
    mutateVariables('Clear mode', (ws) => {
      ws.variableStore.clearActiveVariableMode(collectionId);
      // Re-derive statuses from the remaining active modes. With zero
      // active modes left, every set ends up disabled — consistent with
      // "no theme context means nothing is picked by a theme."
      ws.variableStore.applySetStatusesFromActiveModes();
      propagateVariableModeChange(ws);
    }),

  // ── Base font size ───────────────────────────────────────────────

  setBaseFontSize: (value) =>
    mutateVariables(
      'Change base font size',
      (ws) => {
        ws.variableStore.setBaseFontSize(value);
        propagateVariableModeChange(ws);
      },
      { coalesceKey: 'base-font-size' },
    ),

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
  };
});

/** Variables whose path is exactly `prefix` or a dot-separated descendant. */
function matchesVariablePrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(prefix + '.');
}

/** Paths from `variableSet` that fall under `prefix` (group ops). */
function getVariablePathsByPrefix(variableSet: VariableSet, prefix: string): string[] {
  return Object.keys(variableSet.variables).filter((p) => matchesVariablePrefix(p, prefix));
}
