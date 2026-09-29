import { useMemo } from 'react';
import { resolveTokenValue } from '@repo/engine/tokens';
import { useTokenVersion } from '@/features/editor/core/tokens';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { tokenValueToSourceText } from '@/features/editor/core/values/resolve/format';
import type { EffectiveTokenEntry } from '../domain/effectiveTokens';
import { pillPreview, type PillPreview } from '../domain/pillPreview';
import { pillTooltip } from '../domain/pillTooltip';

export interface PillModel {
  readonly preview: PillPreview;
  readonly tooltip: string;
  readonly unresolved: boolean;
}

/** One pill's resolved face, re-read whenever the Token store moves. */
export function usePillModel(entry: EffectiveTokenEntry): PillModel {
  const doc = useWorkspaceDoc();
  const version = useTokenVersion();
  return useMemo(() => {
    const result = resolveTokenValue(
      entry.token.value,
      entry.token.type,
      doc.tokenStore.getFlatResolutionContext(),
    );
    return {
      preview: pillPreview(entry.token.type, result),
      tooltip: pillTooltip({
        path: entry.token.path,
        sourceText: tokenValueToSourceText(entry.token.value),
        result,
        setName: entry.setName,
        inactiveReason: entry.inactiveReason,
        shadowedBy: entry.shadowedBy,
      }),
      unresolved: result.kind !== 'Resolved',
    };
    // `version` stands in for the flat context, which is read, not subscribed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry, doc, version]);
}
