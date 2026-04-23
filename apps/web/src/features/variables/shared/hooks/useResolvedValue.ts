import { useMemo } from 'react';
import type { TypedValue, VariableType } from '@repo/engine/variables';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useVariableVersion } from './useVariables';
import { tryResolveToDisplay, type ResolveResult } from '../domain/resolve';

/**
 * Resolves a TypedValue against the current flat context. Returns `null` for
 * raw values (nothing to resolve) and for expressions/references returns
 * `{ text, error }` — `error: true` when the resolver can't produce a value
 * (missing reference, disabled set, etc.).
 *
 * Re-reads when the variable store version bumps, so set-status toggles
 * and theme switches invalidate every consumer.
 */
export function useResolvedValue(value: TypedValue<VariableType>): ResolveResult | null {
  const doc = useWorkspaceDoc();
  const v = useVariableVersion();
  return useMemo(() => {
    const context = doc.variableStore.getFlatContext();
    return tryResolveToDisplay(value, context);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, v, doc]);
}
