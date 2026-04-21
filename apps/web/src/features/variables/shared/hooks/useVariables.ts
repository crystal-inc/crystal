import { useCallback, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useWorkspaceStore } from '@/features/editor/core/stores/workspace';
import type { Workspace } from '@repo/engine/workspace';
import type {
  VariableSet,
  VariableMode,
  VariableCollection,
  SetStatus as EngineSetStatus,
} from '@repo/engine/variables';

/**
 * Returns stable action references for variable CRUD.
 * Never triggers re-renders (actions are stable function refs).
 */
export function useVariableActions() {
  return useWorkspaceStore(
    useShallow((s) => ({
      addVariableSet: s.addVariableSet,
      updateVariableSet: s.updateVariableSet,
      removeVariableSet: s.removeVariableSet,
      reorderVariableSets: s.reorderVariableSets,
      setVariableSetStatus: s.setVariableSetStatus,
      setVariable: s.setVariable,
      removeVariable: s.removeVariable,
      renameVariable: s.renameVariable,
      bulkRenameVariables: s.bulkRenameVariables,
      renameVariableGroup: s.renameVariableGroup,
      duplicateVariableGroup: s.duplicateVariableGroup,
      deleteVariableGroup: s.deleteVariableGroup,
      addVariableMode: s.addVariableMode,
      updateVariableMode: s.updateVariableMode,
      removeVariableMode: s.removeVariableMode,
      addVariableCollection: s.addVariableCollection,
      updateVariableCollection: s.updateVariableCollection,
      removeVariableCollection: s.removeVariableCollection,
      setActiveVariableMode: s.setActiveVariableMode,
      setBaseFontSize: s.setBaseFontSize,
    })),
  );
}

/**
 * Subscribe to wsVersion (primitive) to trigger re-renders on variable mutations.
 * Returns the current version — useMemo deps use this to create fresh snapshots.
 */
export function useVariableVersion(): number {
  return useWorkspaceStore((s) => s.wsVersion);
}

// ---------------------------------------------------------------------------
// Generic snapshot helper
// ---------------------------------------------------------------------------

/**
 * Creates a memoized snapshot from the current workspace, re-computed whenever
 * wsVersion changes. Returns `undefined` when no workspace is loaded.
 */
function useWorkspaceSnapshot<T>(selector: (ws: Workspace) => T): T | undefined {
  const v = useVariableVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- selector must be stable at callsite
  return useMemo(() => {
    const ws = useWorkspaceStore.getState().workspace;
    if (!ws) return undefined;
    return selector(ws);
  }, [v, selector]);
}

// ---------------------------------------------------------------------------
// Public hooks
// ---------------------------------------------------------------------------

/**
 * Subscribes to the workspace's base font size (px). Re-renders whenever
 * wsVersion bumps — acceptable because this drives a single numeric input
 * in the Variable Manager header.
 */
const selectBaseFontSize = (ws: Workspace) => ws.variableStore.getBaseFontSize();
export function useBaseFontSize(): [number, (v: number) => void] {
  const value = useWorkspaceSnapshot(selectBaseFontSize) ?? 16;
  const { setBaseFontSize } = useVariableActions();
  return [value, setBaseFontSize];
}

/**
 * Returns all variable sets as a fresh Map snapshot.
 * New Map on wsVersion change prevents React Compiler from caching stale iteration.
 */
export function useVariableSets(): ReadonlyMap<string, VariableSet> {
  const selector = useCallback(
    (ws: Workspace) => new Map(ws.variableStore.getSets()),
    [],
  );
  return useWorkspaceSnapshot(selector) ?? EMPTY_MAP;
}

/**
 * Returns a single variable set by ID
 */
export function useVariableSet(setId: string): VariableSet | undefined {
  // Return the set reference directly — callers memoize grouping by
  // `[set, searchQuery, ...]` so the wsVersion bump is what invalidates
  // them. Re-cloning 500 variables every unrelated mutation (mode switch,
  // set-status toggle, etc.) was pure waste.
  const selector = useCallback((ws: Workspace) => ws.variableStore.getSet(setId), [setId]);
  return useWorkspaceSnapshot(selector);
}

/**
 * Returns all variable modes as a fresh Map snapshot.
 */
export function useVariableModes(): ReadonlyMap<string, VariableMode> {
  const selector = useCallback(
    (ws: Workspace) => new Map(ws.variableStore.getVariableModes()),
    [],
  );
  return useWorkspaceSnapshot(selector) ?? EMPTY_MAP;
}

/**
 * Returns all variable collections as a fresh Map snapshot.
 */
export function useVariableCollections(): ReadonlyMap<string, VariableCollection> {
  const selector = useCallback(
    (ws: Workspace) => new Map(ws.variableStore.getVariableCollections()),
    [],
  );
  return useWorkspaceSnapshot(selector) ?? EMPTY_MAP;
}

/**
 * Returns active modes as a fresh Map snapshot.
 */
export function useActiveVariableModes(): ReadonlyMap<string, string> {
  const selector = useCallback(
    (ws: Workspace) => new Map(ws.variableStore.getActiveVariableModes()),
    [],
  );
  return useWorkspaceSnapshot(selector) ?? EMPTY_MAP;
}

export type SetStatus = EngineSetStatus;

/**
 * Returns the authoritative display order of variable sets from the store.
 * Mirrors cascade resolution order — later sets override earlier ones.
 */
export function useSetOrder(): readonly string[] {
  const selector = useCallback(
    (ws: Workspace) => [...ws.variableStore.getSetOrder()],
    [],
  );
  return useWorkspaceSnapshot(selector) ?? EMPTY_ARRAY;
}

/**
 * Returns the live per-set status map, read directly from VariableStore.
 *
 * The store is the source of truth — when a mode becomes active, mode-apply
 * writes into the live `setStatuses` via `setSetStatus()`. Until then the
 * defaults (`enabled` for every set) are returned.
 */
export function useSetStatuses(): ReadonlyMap<string, SetStatus> {
  const selector = useCallback((ws: Workspace) => {
    const statuses = new Map<string, SetStatus>();
    for (const setId of ws.variableStore.getSetOrder()) {
      statuses.set(setId, ws.variableStore.getSetStatus(setId));
    }
    return statuses;
  }, []);
  return useWorkspaceSnapshot(selector) ?? EMPTY_SET_STATUSES;
}


/**
 * Detects whether live setStatuses have drifted from the active mode's
 * `selectedSets` preset. Returns `{ modified, activeModeId, save, revert }`:
 *  - `modified` — true if any set the active mode knows about has a
 *    different live status than the mode's recorded config
 *  - `save` — overwrite the active mode's `selectedSets` with the current
 *    live state (keeps the existing set list, refreshes each status)
 *  - `revert` — re-apply the active mode's `selectedSets` to live
 *
 * Only checks the first active collection's mode for now — multi-collection
 * dirty detection is a follow-up.
 */
export function useIsModeModified(): {
  modified: boolean;
  activeModeId: string | null;
  save: () => void;
  revert: () => void;
} {
  // Snapshot selector reads the three relevant pieces of state. Any change
  // to setStatuses, activeModes, or the mode definition itself triggers
  // recomputation via wsVersion.
  const snapshot = useWorkspaceSnapshot((ws) => {
    const active = ws.variableStore.getActiveVariableModes();
    // For simplicity take the first collection's active mode. Multi-collection
    // comparison gets handled once a user asks.
    const entry = [...active.entries()][0];
    if (!entry) return { modified: false, activeModeId: null };
    const [, modeId] = entry;
    const mode = ws.variableStore.getVariableModes().get(modeId);
    if (!mode) return { modified: false, activeModeId: modeId };
    for (const cfg of mode.selectedSets) {
      const live = ws.variableStore.getSetStatus(cfg.setId);
      if (live !== cfg.status) {
        return { modified: true, activeModeId: modeId };
      }
    }
    return { modified: false, activeModeId: modeId };
  });

  const { setVariableSetStatus, updateVariableMode } = useVariableActions();

  const save = useCallback(() => {
    const ws = useWorkspaceStore.getState().workspace;
    if (!ws || !snapshot?.activeModeId) return;
    const mode = ws.variableStore.getVariableModes().get(snapshot.activeModeId);
    if (!mode) return;
    const newSelectedSets = mode.selectedSets.map((cfg) => ({
      setId: cfg.setId,
      status: ws.variableStore.getSetStatus(cfg.setId),
    }));
    updateVariableMode(snapshot.activeModeId, { selectedSets: newSelectedSets });
  }, [snapshot?.activeModeId, updateVariableMode]);

  const revert = useCallback(() => {
    const ws = useWorkspaceStore.getState().workspace;
    if (!ws || !snapshot?.activeModeId) return;
    const mode = ws.variableStore.getVariableModes().get(snapshot.activeModeId);
    if (!mode) return;
    for (const cfg of mode.selectedSets) {
      setVariableSetStatus(cfg.setId, cfg.status);
    }
  }, [snapshot?.activeModeId, setVariableSetStatus]);

  return {
    modified: snapshot?.modified ?? false,
    activeModeId: snapshot?.activeModeId ?? null,
    save,
    revert,
  };
}

const EMPTY_MAP = new Map();
const EMPTY_ARRAY: readonly string[] = [];
const EMPTY_SET_STATUSES: ReadonlyMap<string, SetStatus> = new Map();
