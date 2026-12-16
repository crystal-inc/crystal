import { useMemo } from 'react';
import { isRGBA } from '@repo/paint';
import { useTokenResolution } from '../hooks/useTokenResolution';
import { tokenValueToSourceText } from '@/features/editor/core/values/resolve/format';
import type { EffectiveTokenEntry } from '../domain/effectiveTokens';
import { pillPreview, type PillPreview } from '../domain/pillPreview';
import { formatResolvedValue } from '../domain/resolvedText';
import { pillTooltip } from '../domain/pillTooltip';

export interface PillModel {
  readonly preview: PillPreview;
  readonly tooltip: string;
  readonly colorHex: string | null;
  readonly unresolved: boolean;
}

/** One pill's resolved face, re-read whenever the Token store moves. */
export function usePillModel(entry: EffectiveTokenEntry): PillModel {
  const result = useTokenResolution(entry.token.value, entry.token.type);
  return useMemo(() => {
    const color =
      result.kind === 'Resolved' && isRGBA(result.value) ? result.value : null;
    return {
      colorHex: color ? formatResolvedValue(color).toUpperCase() : null,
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
  }, [entry, result]);
}
