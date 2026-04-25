import type { Variable } from '../types';
import { inferFromScopes, DEFAULT_SUBTYPE } from './dimension-split';

/**
 * DTCG / Token Studio represents every length with the generic type
 * `dimension`, relying on Figma-style scope tags (`FONT_SIZE`,
 * `BORDER_RADIUS`, …) to tell consumers what the value is for. Our internal
 * variable system has first-class subtypes instead (`fontSize`,
 * `borderRadius`, …). When importing a DTCG file, this helper promotes each
 * generic `dimension` variable to the matching subtype based on its scope
 * tags — falling back to `spacing` when no tag is present.
 *
 * Non-dimension variables pass through unchanged. Scope tags are stripped
 * from the output — the subtype now carries the semantic.
 */
export function specializeDTCGDimension(variable: Variable): Variable {
  if (variable.type !== 'dimension') return variable;

  const fromScope = inferFromScopes(variable.scopes);
  const { scopes: _scopes, ...rest } = variable;
  return { ...rest, type: fromScope ?? DEFAULT_SUBTYPE };
}
