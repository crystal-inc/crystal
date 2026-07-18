import {
  resolveVariableValue,
  hasParts,
  hasSource,
  type AnyVariableValue,
  type VariableType,
  type VariableResolutionContextInput,
} from '@repo/engine/variables';
import { formatResolved, hasRefOrExpression } from './format';

export interface ResolveResult {
  text: string;
  error: boolean;
}

/**
 * Return true when a token has a source that contains references or expressions,
 * meaning it needs resolution to display a concrete value.
 */
function valueNeedsResolution(value: AnyVariableValue): boolean {
  if (hasParts(value)) return false;
  if (hasSource(value)) return hasRefOrExpression(value.source);
  return false;
}

/** Resolve an AnyVariableValue for display. Returns formatted text + error flag, or null if no resolution needed. */
export function resolveToDisplay(
  value: AnyVariableValue,
  context: VariableResolutionContextInput,
): ResolveResult | null {
  if (!valueNeedsResolution(value)) return null;
  const result = resolveVariableValue(value, value.type, context);
  if (result.kind !== 'Resolved') return { text: 'unresolved', error: true };
  return { text: formatResolved(result.value), error: false };
}

/** Resolve raw text (with potential {refs}) for preview hints. Returns null if no resolution needed. */
export function resolveRawTextToDisplay(
  text: string,
  variableType: VariableType,
  context: VariableResolutionContextInput,
): ResolveResult | null {
  if (!hasRefOrExpression(text)) return null;

  // Build a synthetic value for the text and attempt resolution
  const syntheticValue = { type: variableType, source: text } as AnyVariableValue;
  const result = resolveVariableValue(syntheticValue, variableType, context);
  if (result.kind !== 'Resolved') return { text: 'unresolved', error: true };

  return { text: formatResolved(result.value), error: false };
}
