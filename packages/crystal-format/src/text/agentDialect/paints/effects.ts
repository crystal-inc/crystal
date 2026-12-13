import {
  parseCssEffect,
  parseCssEffects,
  printCssEffect,
  splitCssList,
  type CssDiagnostic,
  type CssNote,
  type Effect,
} from '@repo/paint';
import { canonicalModel, printCanonical } from './exact';

/**
 * `effects` in the agent dialect: a comma-separated list in model order, each item a
 * `box-shadow` (`inset` for an inner shadow), `blur(<px>)` or `backdrop-blur(<px>)`, then a
 * blend mode (shadows) and `hidden`. Every number is the inspector's (the `@repo/paint` codecs).
 * A whole-value `effects="{token}"` stays the v1 composite reference.
 */
export function readEffects(
  text: string,
):
  | { ok: true; value: readonly Effect[]; notes: readonly CssNote[] }
  | { ok: false; errors: readonly CssDiagnostic[] } {
  const tokens = splitCssList(text)
    .map((item, index) => ({ item: item.trim(), index }))
    .filter(({ item }) => item.startsWith('{'));
  if (tokens.length > 0)
    return {
      ok: false,
      errors: tokens.map(({ item, index }) => ({
        expected:
          '[inset] <x> <y> [<blur> [<spread>]] <color> | blur(<px>) | backdrop-blur(<px>)',
        got: item,
        at: `effect ${index + 1}`,
        hint: 'an effect Token stands for the whole list: effects="{token}"',
      })),
    };
  const read = parseCssEffects(text);
  return read.ok
    ? { ok: true, value: canonicalModel(read.value), notes: read.notes }
    : read;
}

/**
 * Effects (model order) as the dialect's list, `none` when empty, or `null` when an item has
 * no exact spelling (a program effect, a value past the text's precision) or carries an
 * identity only its source can give back (`withIdentity` false).
 */
export function printEffects(
  effects: readonly Effect[],
  withIdentity: boolean,
): string | null {
  if (effects.length === 0) return 'none';
  const items: string[] = [];
  for (const effect of effects) {
    if (effect.referenceId !== undefined && !withIdentity) return null;
    const { referenceId: _referenceId, ...item } = effect;
    const text = printCanonical(item as Effect, printCssEffect, parseCssEffect);
    if (text === null) return null;
    items.push(text);
  }
  return items.join(', ');
}
