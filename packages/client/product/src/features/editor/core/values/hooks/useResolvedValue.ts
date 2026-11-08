import { useMemo } from 'react';
import type { TokenValue } from '@repo/engine/tokens';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useTokenVersion } from '@/features/editor/core/tokens';
import {
  resolveToDisplay,
  type ResolveResult,
} from '@/features/editor/core/values/resolve/resolveSourceForDisplay';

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
    // The FLAT RESOLUTION context, not the bare flat map: it carries this
    // document's base font size, so `1rem` reads here as whatever the canvas
    // will write. A bare map has no document to ask and silently measured
    // against 16.
    const context = doc.tokenStore.getFlatResolutionContext();
    return resolveToDisplay(value, context);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, v, doc]);
}
