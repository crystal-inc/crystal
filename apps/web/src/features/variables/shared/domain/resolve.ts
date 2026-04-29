import {
  resolveToken,
  type AnyToken,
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
function tokenNeedsResolution(token: AnyToken): boolean {
  // Composite with inline parts — no external resolution needed
  if ('parts' in token && token.parts !== undefined) return false;
  // Primitive or composite-with-source: check if source has refs/expressions
  if ('source' in token && token.source !== undefined) {
    return hasRefOrExpression(token.source);
  }
  return false;
}

/** Resolve an AnyToken for display. Returns formatted text + error flag, or null if no resolution needed. */
export function resolveToDisplay(
  token: AnyToken,
  context: ReadonlyMap<string, Variable>,
): ResolveResult | null {
  if (!tokenNeedsResolution(token)) return null;
  const result = resolveToken(token, token.type, context);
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

  // Build a synthetic token for the text and attempt resolution
  const syntheticToken = { type: variableType, source: text } as AnyToken;
  const result = resolveToken(syntheticToken, variableType, context);
  if (result === undefined) return { text: 'unresolved', error: true };

  return { text: formatResolved(result), error: false };
}
