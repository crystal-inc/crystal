import { useMemo } from 'react';
import { collectReferencedPaths, type Variable } from '@repo/engine/variables';
import { useWorkspaceStore } from '@/features/editor/core/stores/workspace';
import { useVariableVersion } from './useVariables';

/**
 * Returns true when this variable references any path that doesn't exist
 * in the current workspace's flat context.
 *
 * Complements the `useIsUnresolved` check in VariableRow — this one catches
 * the "target doesn't exist at all" case directly, without needing to run
 * the full resolver.
 */
export function useIsRefBroken(variable: Variable): boolean {
  const v = useVariableVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- variable/version capture is the dep contract
  return useMemo(() => {
    const ws = useWorkspaceStore.getState().workspace;
    if (!ws) return false;
    const paths = collectReferencedPaths(variable.value);
    if (paths.length === 0) return false;
    const ctx = ws.variableStore.getFlatContext();
    return paths.some((p) => !ctx.has(p));
  }, [variable, v]);
}
