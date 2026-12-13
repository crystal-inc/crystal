import { BLEND_MODES, type BlendMode } from '../types/blend';
import type { Fill } from '../types/fill';
import type { Paint } from '../types/paint';
import { EXPECTED_COLOR, parseCssColor, printCssColor } from './color';
import { firstExact } from './exact';
import {
  EXPECTED_GRADIENT,
  isCssGradient,
  parseCssGradient,
  printCssGradient,
  type CssGradientOptions,
} from './gradient';
import {
  collect,
  cssError,
  fail,
  ok,
  within,
  type CssParseResult,
} from './result';
import {
  cssPercent,
  formatCssPercent,
  roundCss,
  splitCssList,
  splitCssWords,
} from './syntax';

export const EXPECTED_FILL_LAYER = `${EXPECTED_COLOR} | ${EXPECTED_GRADIENT}`;

/** CSS spells the additive mode `plus-lighter`; the model calls it `linear-dodge`. */
const CSS_BLEND_ALIASES: Readonly<Record<string, BlendMode>> = {
  'plus-lighter': 'linear-dodge',
};

export function cssBlendMode(word: string): BlendMode | undefined {
  const lower = word.toLowerCase();
  if (CSS_BLEND_ALIASES[lower]) return CSS_BLEND_ALIASES[lower];
  return (BLEND_MODES as readonly string[]).includes(lower)
    ? (lower as BlendMode)
    : undefined;
}

export function printCssBlendMode(mode: BlendMode): string {
  return mode === 'linear-dodge' ? 'plus-lighter' : mode;
}

/** Layer modifiers written after the value: `[<opacity>%] [<blend-mode>] [hidden]`. */
export interface CssLayerModifiers {
  opacity?: number;
  blendMode?: BlendMode;
  hidden?: boolean;
}

/**
 * Peels trailing modifiers off a layer's words, leaving the value words.
 * Each modifier may appear once, in any order.
 */
export function readLayerModifiers(
  words: readonly string[],
  allow: { opacity: boolean },
): { words: string[]; modifiers: CssLayerModifiers } {
  const rest = words.slice();
  const modifiers: CssLayerModifiers = {};
  while (rest.length > 1) {
    const last = rest[rest.length - 1]!;
    if (last.toLowerCase() === 'hidden' && modifiers.hidden === undefined) {
      modifiers.hidden = true;
    } else if (cssBlendMode(last) && modifiers.blendMode === undefined) {
      modifiers.blendMode = cssBlendMode(last);
    } else if (
      allow.opacity &&
      last.endsWith('%') &&
      cssPercent(last) !== undefined &&
      modifiers.opacity === undefined
    ) {
      modifiers.opacity = cssPercent(last);
    } else break;
    rest.pop();
  }
  return { words: rest, modifiers };
}

export function printLayerModifiers(item: {
  opacity?: number;
  blendMode?: BlendMode;
  visible: boolean;
}): string {
  let text = '';
  if (item.opacity !== undefined && item.opacity !== 1)
    text += ` ${formatCssPercent(item.opacity)}`;
  if (item.blendMode !== undefined)
    text += ` ${printCssBlendMode(item.blendMode)}`;
  if (!item.visible) text += ' hidden';
  return text;
}

function parsePaint(
  text: string,
  options: CssGradientOptions,
): CssParseResult<Paint> {
  if (isCssGradient(text)) return parseCssGradient(text, options);
  const color = parseCssColor(text);
  if (color.ok) return ok({ type: 'solid', color: color.value }, color.notes);
  return fail(
    cssError(EXPECTED_FILL_LAYER, text, undefined, color.errors[0]?.hint),
  );
}

/**
 * Reads one fill layer: a colour or gradient, then optional modifiers
 * `<n>%` (the layer's opacity, separate from the colour's alpha), a blend
 * mode (`plus-lighter` is `linear-dodge`) and `hidden`.
 */
export function parseCssFillLayer(
  text: string,
  options: CssGradientOptions = {},
): CssParseResult<Fill> {
  const { words, modifiers } = readLayerModifiers(splitCssWords(text), {
    opacity: true,
  });
  if (words.length !== 1) return fail(cssError(EXPECTED_FILL_LAYER, text));
  const opacity = modifiers.opacity ?? 1;
  if (opacity < 0 || opacity > 1) {
    return fail(
      cssError('<opacity> between 0% and 100%', formatCssPercent(opacity)),
    );
  }
  const paint = parsePaint(words[0]!, options);
  if (!paint.ok) return paint;
  const fill: Fill = {
    paint: paint.value,
    opacity: roundCss(opacity),
    visible: !modifiers.hidden,
  };
  if (modifiers.blendMode) fill.blendMode = modifiers.blendMode;
  return ok(fill, paint.notes);
}

/** Model fills are bottom-to-top; CSS lists, like `background`, are top-first. */
export interface CssFillListOptions extends CssGradientOptions {
  /** Stop ids for the gradient of layer `layer` (model order). */
  readonly layerStopId?: (layer: number, stop: number) => string;
}

/**
 * Reads a comma-separated fill list, first layer on top, into model order
 * (bottom first). `none` is the empty list. Every layer is read, and all
 * diagnostics come back together.
 */
export function parseCssFills(
  text: string,
  options: CssFillListOptions = {},
): CssParseResult<Fill[]> {
  if (text.trim().toLowerCase() === 'none') return ok([]);
  const layers = splitCssList(text);
  const count = layers.length;
  const read = collect(
    layers.map((layer, i) => {
      const modelIndex = count - 1 - i;
      const stopId = options.layerStopId
        ? (stop: number) => options.layerStopId!(modelIndex, stop)
        : options.stopId;
      return within(
        `layer ${i + 1}`,
        parseCssFillLayer(layer, { ...options, stopId }),
      );
    }),
  );
  return read.ok ? ok(read.value.reverse(), read.notes) : read;
}

function paintCandidate(paint: Paint): string | null {
  if (paint.type === 'solid') return printCssColor(paint.color);
  if (paint.type === 'image' || paint.type === 'program') return null;
  return printCssGradient(paint);
}

/** Prints one fill layer exactly, or `null` (images, programs, inexact values). */
export function printCssFillLayer(fill: Fill): string | null {
  const paint = paintCandidate(fill.paint);
  if (paint === null) return null;
  return firstExact(fill, [`${paint}${printLayerModifiers(fill)}`], (text) =>
    parseCssFillLayer(text),
  );
}

/**
 * Prints model fills (bottom first) as a CSS list (top first), `none` for no
 * fills, or `null` when any layer has no exact CSS form.
 */
export function printCssFills(fills: readonly Fill[]): string | null {
  if (fills.length === 0) return 'none';
  const layers: string[] = [];
  for (const fill of fills) {
    const layer = printCssFillLayer(fill);
    if (layer === null) return null;
    layers.unshift(layer);
  }
  return layers.join(', ');
}
