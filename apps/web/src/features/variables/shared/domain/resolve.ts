import {
  resolveVariableValue,
  type AnyVariableValue,
  type VariableType,
  type Variable,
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
  // Composite with inline parts — no external resolution needed
  if ('parts' in value && value.parts !== undefined) return false;
  // Primitive or composite-with-source: check if source has refs/expressions
  if ('source' in value && value.source !== undefined) {
    return hasRefOrExpression(value.source);
  }
  return false;
}

/** Resolve an AnyVariableValue for display. Returns formatted text + error flag, or null if no resolution needed. */
export function resolveToDisplay(
  value: AnyVariableValue,
  context: ReadonlyMap<string, Variable>,
): ResolveResult | null {
  if (!valueNeedsResolution(value)) return null;
  const result = resolveVariableValue(value, value.type, context);
  if (result === undefined) return { text: 'unresolved', error: true };
  return { text: formatResolved(result), error: false };
}

/** Resolve raw text (with potential {refs}) for preview hints. Returns null if no resolution needed. */
export function resolveRawTextToDisplay(
  text: string,
  variableType: VariableType,
  context: ReadonlyMap<string, Variable>,
): ResolveResult | null {
  if (!hasRefOrExpression(text)) return null;

  // Build a synthetic value for the text and attempt resolution
  const syntheticValue = { type: variableType, source: text } as AnyVariableValue;
  const result = resolveVariableValue(syntheticValue, variableType, context);
  if (result === undefined) return { text: 'unresolved', error: true };

  return { text: formatResolved(result), error: false };
}
