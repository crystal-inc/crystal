import type { ResolutionResult, ResolvedValue } from '@repo/engine/tokens';
import type { InactiveReason } from './effectiveTokens';
import { formatResolvedValue } from './resolvedText';

export const UNRESOLVED_PREFIX = 'Resolved: unresolved';

export interface PillTooltipInput {
  readonly path: string;
  readonly sourceText: string;
  readonly result: ResolutionResult<ResolvedValue>;
  readonly setName: string;
  readonly inactiveReason: InactiveReason | null;
  readonly shadowedBy: string | null;
}

function resolvedLine(result: ResolutionResult<ResolvedValue>): string {
  switch (result.kind) {
    case 'Resolved':
      return `Resolved: ${formatResolvedValue(result.value)}`;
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
