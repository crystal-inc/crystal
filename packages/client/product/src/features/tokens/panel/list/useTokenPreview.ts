import { useMemo } from 'react';
import {
  resolveTokenValue,
  type Token,
  type TokenResolutionContextInput,
} from '@repo/engine/tokens';
import { useTokenVersion } from '@/features/editor/core/tokens';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { pillPreview, type PillPreview } from '../domain/pillPreview';

/** One Token's resolved preview, re-read whenever the Token store moves. */
export function useTokenPreview(
  token: Token,
  context?: TokenResolutionContextInput,
): PillPreview {
  const doc = useWorkspaceDoc();
  const version = useTokenVersion();
  return useMemo(
    () =>
      pillPreview(
        token.type,
        resolveTokenValue(
          token.value,
          token.type,
          context ?? doc.tokenStore.getFlatResolutionContext(),
        ),
      ),
    // `version` stands in for the flat context, which is read, not subscribed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [token, context, doc, version],
  );
}
