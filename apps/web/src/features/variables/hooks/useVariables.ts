import { useShallow } from 'zustand/react/shallow';
import { useWorkspaceStore } from '../../editor/core/stores/workspace';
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
 * Returns all variable sets. Re-renders when wsVersion changes.
 */
export function useVariableSets(): ReadonlyMap<string, VariableSet> {
  return useWorkspaceStore((s) => {
    void s.wsVersion;
    return s.workspace?.variableStore.getSets() ?? new Map();
  });
}

/**
 * Returns a single variable set by ID. Re-renders when wsVersion changes.
 */
export function useVariableSet(setId: string): VariableSet | undefined {
  return useWorkspaceStore((s) => {
    void s.wsVersion;
    return s.workspace?.variableStore.getSet(setId);
  });
}

/**
 * Returns all variable themes. Re-renders when wsVersion changes.
 */
export function useVariableThemes(): ReadonlyMap<string, VariableTheme> {
  return useWorkspaceStore((s) => {
    void s.wsVersion;
    return s.workspace?.variableStore.getVariableThemes() ?? new Map();
  });
}

/**
 * Returns all variable theme groups. Re-renders when wsVersion changes.
 */
export function useVariableThemeGroups(): ReadonlyMap<string, VariableThemeGroup> {
  return useWorkspaceStore((s) => {
    void s.wsVersion;
    return s.workspace?.variableStore.getVariableThemeGroups() ?? new Map();
  });
}

/**
 * Returns active themes map (groupId -> themeId). Re-renders when wsVersion changes.
 */
export function useActiveVariableThemes(): ReadonlyMap<string, string> {
  return useWorkspaceStore((s) => {
    void s.wsVersion;
    return s.workspace?.variableStore.getActiveVariableThemes() ?? new Map();
  });
}

/**
 * Resolve a variable path to its concrete value.
 * Re-renders when wsVersion changes (which includes variable mutations).
 */
export function useResolvedVariable(path: string): ResolvedValue | undefined {
  return useWorkspaceStore((s) => {
    void s.wsVersion;
    return s.workspace?.variableStore.resolve(path);
  });
}
