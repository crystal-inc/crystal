import { useMemo } from 'react';
import type { TokenValue } from '@repo/engine/variables';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useTokenVersion } from '@/features/editor/core/variables';
import { resolveToDisplay, type ResolveResult } from '@/features/editor/core/values/resolve/resolveSourceForDisplay';

/**
 * Resolves an TokenValue against the current flat context. Returns `null` for
 * literal tokens (nothing to resolve) and for references/expressions returns
 * `{ text, error }` — `error: true` when the resolver can't produce a value
 * (missing reference, disabled set, etc.).
 *
 * Re-reads when the token store version bumps, so set-status toggles
 * and theme switches invalidate every consumer.
 */
export function useResolvedValue(value: TokenValue): ResolveResult | null {
  const doc = useWorkspaceDoc();
  const v = useTokenVersion();
  return useMemo(() => {
    const context = doc.tokenStore.getFlatContext();
    return resolveToDisplay(value, context);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, v, doc]);
}
