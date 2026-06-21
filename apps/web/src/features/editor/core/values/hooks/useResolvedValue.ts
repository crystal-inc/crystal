import { useMemo } from 'react';
import type { AnyVariableValue } from '@repo/engine/variables';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useVariableVersion } from '@/features/variables/shared/hooks/useVariables';
import { resolveToDisplay, type ResolveResult } from '@/features/editor/core/values/resolve/resolveSourceForDisplay';

/**
 * Resolves an AnyVariableValue against the current flat context. Returns `null` for
 * literal tokens (nothing to resolve) and for references/expressions returns
 * `{ text, error }` — `error: true` when the resolver can't produce a value
 * (missing reference, disabled set, etc.).
 *
 * Re-reads when the variable store version bumps, so set-status toggles
 * and theme switches invalidate every consumer.
 */
export function useResolvedValue(value: AnyVariableValue): ResolveResult | null {
  const doc = useWorkspaceDoc();
  const v = useVariableVersion();
  return useMemo(() => {
    const context = doc.variableStore.getFlatContext();
    return resolveToDisplay(value, context);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, v, doc]);
}
