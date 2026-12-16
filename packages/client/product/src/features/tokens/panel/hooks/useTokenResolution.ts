import { useMemo } from 'react';
import {
  resolveTokenValue,
  type TokenResolutionContextInput,
  type TokenType,
  type TokenValue,
} from '@repo/engine/tokens';
import { useTokenVersion } from '@/features/editor/core/tokens';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';

/** The editor, list and picker resolve both literal values and aliases against the current theme. */
export function useTokenResolution(
  value: TokenValue,
  type: TokenType,
  context?: TokenResolutionContextInput,
) {
  const doc = useWorkspaceDoc();
  const version = useTokenVersion();
  return useMemo(
    () =>
      resolveTokenValue(
        value,
        type,
        context ?? doc.tokenStore.getFlatResolutionContext(),
      ),
    // The document exposes its resolution context through the token version.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [value, type, context, doc, version],
  );
}
