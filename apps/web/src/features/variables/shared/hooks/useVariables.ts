import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useWorkspaceStore } from '../../../editor/core/stores/workspace';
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

/**
 * Returns all variable sets as a fresh Map snapshot.
 * New Map on wsVersion change prevents React Compiler from caching stale iteration.
 */
export function useVariableSets(): ReadonlyMap<string, VariableSet> {
  const v = useVariableVersion();
  return useMemo(() => {
    const sets = useWorkspaceStore.getState().workspace?.variableStore.getSets();
    return sets ? new Map(sets) : EMPTY_MAP;
  }, [v]);
}

/**
 * Returns a single variable set by ID
 */
export function useVariableSet(setId: string): VariableSet | undefined {
  const v = useVariableVersion();
  return useMemo(() => {
    const set = useWorkspaceStore.getState().workspace?.variableStore.getSet(setId);
    if (!set) return undefined;
    return { ...set, variables: { ...set.variables } };
  }, [v, setId]);
}

/**
 * Returns all variable themes as a fresh Map snapshot.
 */
export function useVariableThemes(): ReadonlyMap<string, VariableTheme> {
  const v = useVariableVersion();
  return useMemo(() => {
    const themes = useWorkspaceStore.getState().workspace?.variableStore.getVariableThemes();
    return themes ? new Map(themes) : EMPTY_MAP;
  }, [v]);
}

/**
 * Returns all variable theme groups as a fresh Map snapshot.
 */
export function useVariableThemeGroups(): ReadonlyMap<string, VariableThemeGroup> {
  const v = useVariableVersion();
  return useMemo(() => {
    const groups = useWorkspaceStore.getState().workspace?.variableStore.getVariableThemeGroups();
    return groups ? new Map(groups) : EMPTY_MAP;
  }, [v]);
}

/**
 * Returns active themes as a fresh Map snapshot.
 */
export function useActiveVariableThemes(): ReadonlyMap<string, string> {
  const v = useVariableVersion();
  return useMemo(() => {
    const active = useWorkspaceStore.getState().workspace?.variableStore.getActiveVariableThemes();
    return active ? new Map(active) : EMPTY_MAP;
  }, [v]);
}

/**
 * Resolve a variable path to its concrete value.
 */
export function useResolvedVariable(path: string): ResolvedValue | undefined {
  const v = useVariableVersion();
  return useMemo(
    () => useWorkspaceStore.getState().workspace?.variableStore.resolve(path),
    [v, path],
  );
}

const EMPTY_MAP = new Map();
