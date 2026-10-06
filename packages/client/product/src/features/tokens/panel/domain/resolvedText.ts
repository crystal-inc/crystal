/**
 * A resolved Token value as text — the ONE formatter the List tooltip and the
 * Table's Resolved column read, so the two can never describe one value two
 * ways.
 */
import { isRGBA, rgbaToHex8 } from '@repo/paint';
import type { ResolutionResult, ResolvedValue } from '@repo/engine/tokens';
import { formatResolved } from '@/features/editor/core/values/resolve/format';

export function formatResolvedValue(value: ResolvedValue): string {
  if (isRGBA(value)) return rgbaToHex8(value);
  if (Array.isArray(value)) {
    return value
      .map((part) =>
        typeof part === 'string' ? part : formatResolvedValue(part),
      )
      .join(', ');
  }
  if (typeof value === 'object' && value !== null) {
    if ('fontSize' in value) {
      const family = Array.isArray(value.fontFamily)
        ? value.fontFamily.join(', ')
        : value.fontFamily;
      return `${family} ${value.fontSize}/${value.lineHeight} ${value.fontWeight}`;
    }
    if ('blur' in value) {
      return `${value.x} ${value.y} ${value.blur} ${value.spread} ${rgbaToHex8(value.color)}`;
    }
    if ('width' in value) {
      return `${value.width} ${value.style} ${rgbaToHex8(value.color)}`;
    }
  }
  return formatResolved(value);
}

export interface ResolvedCellText {
  readonly text: string;
  readonly unresolved: boolean;
}

export function resolvedCellText(
  result: ResolutionResult<ResolvedValue>,
): ResolvedCellText {
  switch (result.kind) {
    case 'Resolved':
      return { text: formatResolvedValue(result.value), unresolved: false };
    case 'Missing':
      return { text: `Missing “${result.path}”`, unresolved: true };
    case 'Conflict':
      return { text: `Conflict at “${result.path}”`, unresolved: true };
    case 'Cycle':
      return { text: 'Reference cycle', unresolved: true };
    case 'Invalid':
      return { text: 'Invalid value', unresolved: true };
  }
}
