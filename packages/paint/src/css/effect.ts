import type { BuiltinEffect, Effect } from '../types/effect';
import type { RGBA } from '../types/rgba';
import { parseCssColor, printCssColor } from './color';
import { firstExact, requireFinite } from './exact';
import { printLayerModifiers, readLayerModifiers } from './fill';
import {
  collect,
  cssError,
  fail,
  ok,
  within,
  type CssNote,
  type CssParseResult,
} from './result';
import {
  cssDimension,
  cssFunction,
  cssPx,
  formatCssPx,
  roundCss,
  splitCssList,
  splitCssWords,
} from './syntax';

export const EXPECTED_EFFECT =
  '[inset] <x> <y> [<blur> [<spread>]] <color> | blur(<px>) | backdrop-blur(<px>)';

const EXPECTED_SHADOW = '[inset] <x> <y> [<blur> [<spread>]] <color>';

/**
 * `blur()` takes the Gaussian standard deviation, as CSS `filter: blur()`
 * does; the model's blur `radius` is twice that (the renderer draws with
 * sigma = radius / 2). Shadows keep CSS's blur radius 1:1. Same rule as the
 * web importer's `convertEffects`.
 */
const BLUR_RADIUS_PER_CSS_PX = 2;

function parseBlur(
  type: 'blur' | 'backgroundBlur',
  name: string,
  inner: string,
  hidden: boolean,
): CssParseResult<BuiltinEffect> {
  const px = cssPx(inner);
  if (px === undefined || px < 0) {
    return fail(cssError(`${name}(<px>)`, `${name}(${inner})`));
  }
  return ok({
    type,
    visible: !hidden,
    radius: roundCss(px * BLUR_RADIUS_PER_CSS_PX),
  });
}

function parseShadow(
  words: readonly string[],
  hidden: boolean,
  blendMode: BuiltinEffect['blendMode'],
): CssParseResult<BuiltinEffect> {
  const source = words.join(' ');
  let inset = false;
  let color: RGBA | undefined;
  let notes: readonly CssNote[] = [];
  const lengths: number[] = [];
  for (const word of words) {
    if (word.toLowerCase() === 'inset' && !inset) {
      inset = true;
      continue;
    }
    if (cssDimension(word)) {
      const px = cssPx(word);
      if (px === undefined) {
        return fail(cssError('<length> in px', word));
      }
      lengths.push(px);
      continue;
    }
    if (color !== undefined) return fail(cssError(EXPECTED_SHADOW, source));
    const read = parseCssColor(word);
    if (!read.ok) return fail(...read.errors);
    color = read.value;
    notes = read.notes;
  }
  if (lengths.length < 2 || lengths.length > 4 || color === undefined) {
    return fail(
      cssError(
        EXPECTED_SHADOW,
        source,
        undefined,
        color === undefined && lengths.length >= 2
          ? 'a shadow names its colour'
          : undefined,
      ),
    );
  }
  const [x, y, blur, spread] = lengths as [number, number, number?, number?];
  if (blur !== undefined && blur < 0) {
    return fail(cssError('<blur> of 0 or more', formatCssPx(blur)));
  }
  const effect: BuiltinEffect = {
    type: inset ? 'innerShadow' : 'dropShadow',
    visible: !hidden,
    color,
    offset: { x: roundCss(x), y: roundCss(y) },
    radius: roundCss(blur ?? 0),
  };
  if (spread !== undefined) effect.spread = roundCss(spread);
  if (blendMode) effect.blendMode = blendMode;
  return ok(effect, notes);
}

/**
 * Reads one effect: a `box-shadow` item (`inset` makes an inner shadow),
 * `blur(<px>)` or `backdrop-blur(<px>)`, then optional modifiers: a blend
 * mode (shadows only) and `hidden`.
 */
export function parseCssEffect(text: string): CssParseResult<Effect> {
  return requireFinite(readEffect(text), text);
}

function readEffect(text: string): CssParseResult<Effect> {
  const { words, modifiers } = readLayerModifiers(splitCssWords(text), {
    opacity: false,
  });
  if (words.length === 0) return fail(cssError(EXPECTED_EFFECT, text));
  const fn = words.length === 1 ? cssFunction(words[0]!) : undefined;
  if (fn && (fn.name === 'blur' || fn.name === 'backdrop-blur')) {
    if (modifiers.blendMode) {
      return fail(
        cssError(
          `${fn.name}(<px>) [hidden]`,
          text,
          undefined,
          'only shadows take a blend mode',
        ),
      );
    }
    return parseBlur(
      fn.name === 'blur' ? 'blur' : 'backgroundBlur',
      fn.name,
      fn.inner,
      modifiers.hidden ?? false,
    );
  }
  const shadow = parseShadow(
    words,
    modifiers.hidden ?? false,
    modifiers.blendMode,
  );
  if (shadow.ok) return shadow;
  // A lone unknown word is more likely a misspelt effect than a shadow.
  if (words.length === 1) return fail(cssError(EXPECTED_EFFECT, text));
  return shadow;
}

/** Reads a comma-separated effect list, in model order, with every diagnostic. */
export function parseCssEffects(text: string): CssParseResult<Effect[]> {
  if (text.trim().toLowerCase() === 'none') return ok([]);
  return collect(
    splitCssList(text).map((item, i) =>
      within(`effect ${i + 1}`, parseCssEffect(item)),
    ),
  );
}

function shadowCandidates(effect: BuiltinEffect): string[] {
  if (!effect.color || !effect.offset) return [];
  const color = printCssColor(effect.color);
  if (color === null) return [];
  const inset = effect.type === 'innerShadow' ? 'inset ' : '';
  const x = formatCssPx(effect.offset.x);
  const y = formatCssPx(effect.offset.y);
  const blur = formatCssPx(effect.radius);
  const tail = printLayerModifiers(effect);
  const forms = [
    `${x} ${y}`,
    `${x} ${y} ${blur}`,
    ...(effect.spread === undefined
      ? []
      : [`${x} ${y} ${blur} ${formatCssPx(effect.spread)}`]),
  ];
  return forms.map((lengths) => `${inset}${lengths} ${color}${tail}`);
}

function candidates(effect: Effect): string[] {
  switch (effect.type) {
    case 'program':
      return [];
    case 'blur':
    case 'backgroundBlur': {
      const name = effect.type === 'blur' ? 'blur' : 'backdrop-blur';
      const px = formatCssPx(effect.radius / BLUR_RADIUS_PER_CSS_PX, 5);
      return [
        `${name}(${px === '0' ? '0' : px})${printLayerModifiers(effect)}`,
      ];
    }
    default:
      return shadowCandidates(effect);
  }
}

/** Prints one effect exactly, shortest form first, or `null` (programs, inexact values). */
export function printCssEffect(effect: Effect): string | null {
  return firstExact(effect, candidates(effect), parseCssEffect);
}

/** Prints an effect list, `none` when empty, or `null` when any item has no exact form. */
export function printCssEffects(effects: readonly Effect[]): string | null {
  if (effects.length === 0) return 'none';
  const items: string[] = [];
  for (const effect of effects) {
    const item = printCssEffect(effect);
    if (item === null) return null;
    items.push(item);
  }
  return items.join(', ');
}
