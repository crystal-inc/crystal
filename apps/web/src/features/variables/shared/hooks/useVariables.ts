import { useCallback, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useWorkspaceStore } from '@/features/editor/core/stores/workspace';
import type { Workspace } from '@repo/engine/workspace';
import type {
  VariableSet,
  VariableMode,
  VariableCollection,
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
      setVariable: s.setVariable,
      removeVariable: s.removeVariable,
      addVariableMode: s.addVariableMode,
      updateVariableMode: s.updateVariableMode,
      removeVariableMode: s.removeVariableMode,
      addVariableCollection: s.addVariableCollection,
      updateVariableCollection: s.updateVariableCollection,
      removeVariableCollection: s.removeVariableCollection,
      setActiveVariableMode: s.setActiveVariableMode,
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
  const selector = useCallback(
    (ws: Workspace) => {
      const set = ws.variableStore.getSet(setId);
      if (!set) return undefined;
      return { ...set, variables: { ...set.variables } };
    },
    [setId],
  );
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

export type SetStatus = 'enabled' | 'source' | 'disabled';

/**
 * Resolves each set's effective status from the currently-active modes.
 *
 * Walks every active mode's `selectedSets` and produces a flat
 * `Map<setId, SetStatus>`. If multiple active modes configure the same set
 * with different statuses, the last one wins (mirrors cascade resolution).
 * Sets not referenced by any active mode are omitted from the result.
 *
 * Returns an empty Map when no modes are active — callers should treat that
 * as "no mode-driven status to display".
 */
export function useSetStatuses(): ReadonlyMap<string, SetStatus> {
  const selector = useCallback((ws: Workspace) => {
    const active = ws.variableStore.getActiveVariableModes();
    if (active.size === 0) return new Map<string, SetStatus>();
    const modes = ws.variableStore.getVariableModes();
    const statuses = new Map<string, SetStatus>();
    for (const modeId of active.values()) {
      const mode = modes.get(modeId);
      if (!mode) continue;
      for (const cfg of mode.selectedSets) {
        statuses.set(cfg.setId, cfg.status);
      }
    }
    return statuses;
  }, []);
  return useWorkspaceSnapshot(selector) ?? EMPTY_SET_STATUSES;
}


const EMPTY_MAP = new Map();
const EMPTY_SET_STATUSES: ReadonlyMap<string, SetStatus> = new Map();
