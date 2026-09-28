import { isRGBA, rgbaToHex8 } from '@repo/paint';
import type { ResolutionResult, ResolvedValue } from '@repo/engine/tokens';
import { formatResolved } from '@/features/editor/core/values/resolve/format';
import type { InactiveReason } from './effectiveTokens';

export const UNRESOLVED_PREFIX = 'Resolved: unresolved';

export interface PillTooltipInput {
  readonly path: string;
  readonly sourceText: string;
  readonly result: ResolutionResult<ResolvedValue>;
  readonly setName: string;
  readonly inactiveReason: InactiveReason | null;
  readonly shadowedBy: string | null;
}

function formatForTooltip(value: ResolvedValue): string {
  if (isRGBA(value)) return rgbaToHex8(value);
  if (Array.isArray(value)) {
    return value
      .map((part) => (typeof part === 'string' ? part : formatForTooltip(part)))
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

function resolvedLine(result: ResolutionResult<ResolvedValue>): string {
  switch (result.kind) {
    case 'Resolved':
      return `Resolved: ${formatForTooltip(result.value)}`;
    case 'Missing':
      return `${UNRESOLVED_PREFIX} — missing “${result.path}”`;
    case 'Conflict':
      return `${UNRESOLVED_PREFIX} — conflicting path “${result.path}”`;
    case 'Cycle':
      return `${UNRESOLVED_PREFIX} — reference cycle`;
    case 'Invalid':
      return `${UNRESOLVED_PREFIX} — invalid value`;
  }
}

/** Why a pill cannot be applied, in a sentence; `null` when it can. */
export function inactiveReasonText(
  reason: InactiveReason | null,
  setName: string,
): string | null {
  switch (reason) {
    case null:
      return null;
    case 'set-disabled':
      return `Set “${setName}” is disabled — this token can't be applied`;
    case 'set-reference-only':
      return `Set “${setName}” is reference-only — this token can't be applied`;
    case 'path-not-enabled':
      return 'This path is not available to apply';
  }
}

/** The pill's `title`. First line is ALWAYS the full path (e2e keys on it). */
export function pillTooltip(input: PillTooltipInput): string {
  const lines = [input.path];
  if (input.sourceText !== '' && input.sourceText !== input.path) {
    lines.push(`Value: ${input.sourceText}`);
  }
  const resolved = resolvedLine(input.result);
  if (resolved !== `Resolved: ${input.sourceText}`) lines.push(resolved);
  lines.push(`Set: ${input.setName}`);
  if (input.shadowedBy !== null)
    lines.push(`Overridden by set “${input.shadowedBy}”`);
  const inactive = inactiveReasonText(input.inactiveReason, input.setName);
  if (inactive !== null) lines.push(inactive);
  return lines.join('\n');
}
