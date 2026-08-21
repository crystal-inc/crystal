import {
  resolveTokenValue,
  hasParts,
  hasSource,
  type TokenValue,
  type TokenSourceGrammar,
  type TokenResolutionContextInput,
} from '@repo/engine/tokens';
import { formatResolved, hasRefOrExpression } from './format';

export interface ResolveResult {
  text: string;
  error: boolean;
}

/**
 * Return true when a token has a source that contains references or expressions,
 * meaning it needs resolution to display a concrete value.
 */
function valueNeedsResolution(value: TokenValue): boolean {
  if (hasParts(value)) return false;
  if (hasSource(value)) return hasRefOrExpression(value.source);
  return false;
}

/** Resolve an TokenValue for display. Returns formatted text + error flag, or null if no resolution needed. */
export function resolveToDisplay(
  value: TokenValue,
  context: TokenResolutionContextInput,
): ResolveResult | null {
  if (!valueNeedsResolution(value)) return null;
  const result = resolveTokenValue(value, value.type, context);
  if (result.kind !== 'Resolved') return { text: 'unresolved', error: true };
  return { text: formatResolved(result.value), error: false };
}

/** Resolve raw text (with potential {refs}) for preview hints. Returns null if no resolution needed. */
export function resolveRawTextToDisplay(
  text: string,
  tokenType: TokenSourceGrammar,
  context: TokenResolutionContextInput,
): ResolveResult | null {
  if (!hasRefOrExpression(text)) return null;

  // Build a synthetic value for the text and attempt resolution
  const syntheticValue = { type: tokenType, source: text } as TokenValue;
  const result = resolveTokenValue(
    syntheticValue,
    syntheticValue.type,
    context,
  );
  if (result.kind !== 'Resolved') return { text: 'unresolved', error: true };

  return { text: formatResolved(result.value), error: false };
}
