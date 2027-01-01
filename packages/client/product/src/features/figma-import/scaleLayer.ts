/**
 * What Figma's Scale tool does to the layers of a component.
 *
 * An instance stores one factor for all it shows. Its own root and the boxes
 * Figma resolved are stored scaled; everything else on the layers inside (line
 * widths, radii, effects, text sizes, padding) is stored as in the component,
 * also where the instance changes it. Factors of nested instances multiply.
 */
import { SCALED_FIELDS } from './layerFields';
import type {
  FigmaEffect,
  FigmaNodeChange,
  FigmaNumberValue,
  FigmaTextData,
  FigmaVector,
} from './parseFigFile';

/** Every field the tool gives another value. */
export const SCALED_LAYER_FIELDS = [
  ...SCALED_FIELDS,
  'effects',
  'lineHeight',
  'letterSpacing',
  'size',
  'transform',
] as const;

export function scaleFactorOf({ symbolData }: FigmaNodeChange): number {
  const factor = symbolData?.uniformScaleFactor ?? 1;
  return Number.isFinite(factor) && factor > 0 ? factor : 1;
}

/** Everything the tool scales but the box. */
export function scaleStyle<Fields extends Partial<FigmaNodeChange>>(
  fields: Fields,
  factor: number,
): Fields {
  if (factor === 1) return fields;
  const scaled: Partial<FigmaNodeChange> = { ...fields };
  for (const field of SCALED_FIELDS)
    if (scaled[field] != null)
      scaled[field] = scaleNumbers(scaled[field], factor) as never;
  const { effects, lineHeight, letterSpacing, textData } = fields;
  if (effects)
    scaled.effects = effects.map((effect) => scaleEffect(effect, factor));
  if (lineHeight) scaled.lineHeight = scaleLength(lineHeight, factor);
  if (letterSpacing) scaled.letterSpacing = scaleLength(letterSpacing, factor);
  if (textData) scaled.textData = scaleText(textData, factor);
  return scaled as Fields;
}

/** Size and place. */
export function scaleBox(
  { size, transform }: Pick<FigmaNodeChange, 'size' | 'transform'>,
  factor: number,
): Pick<FigmaNodeChange, 'size' | 'transform'> {
  return {
    ...(size && { size: scaleNumbers(size, factor) as FigmaVector }),
    ...(transform && {
      transform: {
        ...transform,
        m02: times(transform.m02, factor),
        m12: times(transform.m12, factor),
      },
    }),
  };
}

export function scaleLayer<Fields extends Partial<FigmaNodeChange>>(
  layer: Fields,
  factor: number,
): Fields {
  return factor === 1
    ? layer
    : { ...scaleStyle(layer, factor), ...scaleBox(layer, factor) };
}

/** The parts of a text with a style of their own. */
export function scaleText(text: FigmaTextData, factor: number): FigmaTextData {
  if (factor === 1 || !text.styleOverrideTable?.length) return text;
  return {
    ...text,
    styleOverrideTable: text.styleOverrideTable.map((style) =>
      scaleStyle(style, factor),
    ),
  };
}

/** Figma stores the result in single precision. */
const times = (value: number, factor: number) => Math.fround(value * factor);

function scaleNumbers(value: unknown, factor: number): unknown {
  if (typeof value === 'number') return times(value, factor);
  if (Array.isArray(value))
    return value.map((item) => scaleNumbers(item, factor));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      scaleNumbers(item, factor),
    ]),
  );
}

function scaleEffect(effect: FigmaEffect, factor: number): FigmaEffect {
  const scaled = { ...effect };
  for (const field of ['radius', 'offset', 'spread'] as const)
    if (scaled[field] != null)
      scaled[field] = scaleNumbers(scaled[field], factor) as never;
  return scaled;
}

/** A length that is a share of the font size grows with it. */
function scaleLength(
  length: FigmaNumberValue,
  factor: number,
): FigmaNumberValue {
  return length.units === 'PIXELS'
    ? { ...length, value: times(length.value, factor) }
    : length;
}
