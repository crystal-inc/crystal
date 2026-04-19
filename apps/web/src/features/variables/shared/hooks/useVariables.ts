import { useCallback, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useWorkspaceStore } from '@/features/editor/core/stores/workspace';
import type { Workspace } from '@repo/engine/workspace';
import type {
  VariableSet,
  VariableTheme,
  VariableThemeGroup,
  ResolvedValue,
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
      addVariableTheme: s.addVariableTheme,
      updateVariableTheme: s.updateVariableTheme,
      removeVariableTheme: s.removeVariableTheme,
      addVariableThemeGroup: s.addVariableThemeGroup,
      updateVariableThemeGroup: s.updateVariableThemeGroup,
      removeVariableThemeGroup: s.removeVariableThemeGroup,
      setActiveVariableTheme: s.setActiveVariableTheme,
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
 * Returns all variable themes as a fresh Map snapshot.
 */
export function useVariableThemes(): ReadonlyMap<string, VariableTheme> {
  const selector = useCallback(
    (ws: Workspace) => new Map(ws.variableStore.getVariableThemes()),
    [],
  );
  return useWorkspaceSnapshot(selector) ?? EMPTY_MAP;
}

/**
 * Returns all variable theme groups as a fresh Map snapshot.
 */
export function useVariableThemeGroups(): ReadonlyMap<string, VariableThemeGroup> {
  const selector = useCallback(
    (ws: Workspace) => new Map(ws.variableStore.getVariableThemeGroups()),
    [],
  );
  return useWorkspaceSnapshot(selector) ?? EMPTY_MAP;
}

/**
 * Returns active themes as a fresh Map snapshot.
 */
export function useActiveVariableThemes(): ReadonlyMap<string, string> {
  const selector = useCallback(
    (ws: Workspace) => new Map(ws.variableStore.getActiveVariableThemes()),
    [],
  );
  return useWorkspaceSnapshot(selector) ?? EMPTY_MAP;
}

/**
 * Resolve a variable path to its concrete value.
 */
export function useResolvedVariable(path: string): ResolvedValue | undefined {
  const selector = useCallback(
    (ws: Workspace) => ws.variableStore.resolve(path),
    [path],
  );
  return useWorkspaceSnapshot(selector);
}

const EMPTY_MAP = new Map();
