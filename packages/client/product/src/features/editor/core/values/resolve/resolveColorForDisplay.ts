import { isRGBA, type RGBA } from '@repo/paint';
import {
  resolveTokenValue,
  type TokenResolutionContextInput,
  type TokenValue,
} from '@repo/engine/tokens';

/**
 * What a swatch is allowed to paint for one colour Token.
 *
 * Either a colour, or a STATED REASON there is none — never a fallback colour.
 * A swatch is read as the answer to "what colour is this?", so painting black
 * when the Token resolves to nothing is not a neutral placeholder, it is a
 * wrong answer given confidently. The reason travels with the refusal so the
 * surface can say which of the four ways it failed, and a designer can tell a
 * typo apart from a loop or a Set they switched off.
 */
export type DisplayColor =
  | { readonly kind: 'color'; readonly rgba: RGBA }
  | { readonly kind: 'unresolved'; readonly reason: string };

/**
 * The colour a Token PRODUCES, resolved against the given context.
 *
 * `null` for a Token that is not a colour — the callers are generic rows and
 * previews that hold a `TokenValue` of any type, and answering "no colour
 * question here" is different from answering "no colour".
 *
 * Resolution is the engine's, not ours: `resolveTokenValue` walks the whole
 * reference chain and applies the Token's own colour modifier, so a
 * `{primitives.color.base}` lightened by 0.35 arrives here as the lightened
 * colour rather than as the base — which is what the Token actually paints.
 */
export function resolveColorForDisplay(
  value: TokenValue,
  context: TokenResolutionContextInput,
): DisplayColor | null {
  if (value.type !== 'color') return null;

  const result = resolveTokenValue(value, 'color', context);
  switch (result.kind) {
    case 'Resolved':
      // The resolver is typed over every resolved shape, not just colour, so a
      // Token whose chain ends on a number reaches here with a number. It has
      // no colour to show either.
      return isRGBA(result.value)
        ? { kind: 'color', rgba: result.value }
        : { kind: 'unresolved', reason: 'Does not resolve to a colour' };
    case 'Missing':
      return { kind: 'unresolved', reason: `No Token named "${result.path}"` };
    case 'Conflict':
      return {
        kind: 'unresolved',
        reason: `"${result.path}" names more than one Token`,
      };
    case 'Cycle':
      return {
        kind: 'unresolved',
        reason: `Circular reference: ${result.cycle.join(' → ')}`,
      };
    case 'Invalid':
      return { kind: 'unresolved', reason: result.reason };
  }
}
