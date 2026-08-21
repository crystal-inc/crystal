import { useMemo } from 'react';
import type { TokenValue } from '@repo/engine/tokens';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useTokenVersion } from '@/features/editor/core/tokens';
import {
  resolveColorForDisplay,
  type DisplayColor,
} from '@/features/editor/core/values/resolve/resolveColorForDisplay';

/**
 * The colour a Token produces, for anything that paints a swatch.
 *
 * The store lives behind this hook exactly as it does behind `useResolvedValue`
 * — a swatch is a component and a component takes props, so the flat context is
 * read here and the resolution is the engine's.
 *
 * Returns `null` when the Token is not a colour. Re-reads on the Token store's
 * version, so switching a TokenTheme or disabling a Set repaints every swatch
 * that was reading through it.
 */
export function useResolvedColor(value: TokenValue): DisplayColor | null {
  const doc = useWorkspaceDoc();
  const version = useTokenVersion();
  return useMemo(() => {
    const context = doc.tokenStore.getFlatResolutionContext();
    return resolveColorForDisplay(value, context);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, version, doc]);
}
