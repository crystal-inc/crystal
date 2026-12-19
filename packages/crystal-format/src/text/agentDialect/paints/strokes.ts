import type { Stroke, StrokeCap, StrokeWeight } from '@repo/paint';
import { perSideValue, uniformValue } from '@repo/shared';
import type { CrystalAttrValue } from '../../../model/types';

/**
 * The stroke attributes that apply to EVERY item of a node's stroke list in the agent
 * dialect: `strokeWidth` (1–4 widths in CSS order, top right bottom left), `strokeAlign`,
 * `strokeDash` (SVG `stroke-dasharray`) and `strokeCap` (the dash cap). In v1 the first two
 * only go with `stroke="#hex"`; `strokeDash` and `strokeCap` are the dialect's own.
 */
export interface StrokeCompanions {
  weight?: StrokeWeight;
  position?: Stroke['position'];
  dashPattern?: number[];
  dashCap?: StrokeCap;
}

export const STROKE_COMPANION_ATTRS = [
  'strokeWidth',
  'strokeAlign',
  'strokeDash',
  'strokeCap',
] as const;

/** Attribute names only the dialect reads. */
export const AGENT_STROKE_ATTRS: readonly string[] = [
  'strokeDash',
  'strokeCap',
];

const EXPECTED: Readonly<
  Record<(typeof STROKE_COMPANION_ATTRS)[number], string>
> = {
  strokeWidth: '1 to 4 widths in px, e.g. "0 0 1 0"',
  strokeAlign: 'inside | outside | center',
  strokeDash: 'dash and gap lengths in px, e.g. "4 2", or "none"',
  strokeCap: 'butt | round | square',
};

const LENGTH = /^(\d+(?:\.\d*)?|\.\d+)(px)?$/i;

function lengths(text: string): number[] | undefined {
  const words = text
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean);
  if (words.length === 0) return undefined;
  const values: number[] = [];
  for (const word of words) {
    const match = LENGTH.exec(word);
    if (!match) return undefined;
    values.push(Number(match[1]));
  }
  return values;
}

/** CSS box order: 1 → all, 2 → vertical horizontal, 3 → top horizontal bottom, 4 → each. */
function sides(values: readonly number[]) {
  const [top, right = top, bottom = top, left = right] = values as [
    number,
    number?,
    number?,
    number?,
  ];
  return { top, right, bottom, left };
}

export type CompanionError = {
  readonly attr: string;
  readonly expected: string;
  readonly got: string;
};

function refused(attr: keyof typeof EXPECTED, value: CrystalAttrValue) {
  return {
    attr,
    expected: EXPECTED[attr],
    got: typeof value === 'string' ? value : JSON.stringify(value),
  };
}

/**
 * Reads the companions `attrs` carries. One width is a uniform weight; two to four are
 * per-side, even when equal, so the text says exactly which the model holds.
 */
export function readStrokeCompanions(
  attrs: Readonly<Record<string, CrystalAttrValue>>,
): { companions: StrokeCompanions; errors: CompanionError[] } {
  const companions: StrokeCompanions = {};
  const errors: CompanionError[] = [];
  const width = attrs.strokeWidth;
  if (width !== undefined) {
    if (typeof width === 'number' && Number.isFinite(width) && width >= 0)
      companions.weight = uniformValue(width);
    else if (typeof width === 'string' && lengths(width) !== undefined) {
      const values = lengths(width)!;
      if (values.length > 4) errors.push(refused('strokeWidth', width));
      else
        companions.weight =
          values.length === 1
            ? uniformValue(values[0]!)
            : perSideValue(sides(values));
    } else errors.push(refused('strokeWidth', width));
  }
  const align = attrs.strokeAlign;
  if (align !== undefined) {
    if (align === 'inside' || align === 'outside' || align === 'center')
      companions.position = align;
    else errors.push(refused('strokeAlign', align));
  }
  const dash = attrs.strokeDash;
  if (dash !== undefined) {
    if (typeof dash === 'string' && dash.trim().toLowerCase() === 'none')
      companions.dashPattern = [];
    else if (typeof dash === 'string' && lengths(dash) !== undefined)
      companions.dashPattern = lengths(dash)!;
    else if (
      Array.isArray(dash) &&
      dash.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)
    )
      companions.dashPattern = [...(dash as number[])];
    else errors.push(refused('strokeDash', dash));
  }
  const cap = attrs.strokeCap;
  if (cap !== undefined) {
    if (cap === 'butt' || cap === 'round' || cap === 'square')
      companions.dashCap = cap;
    else errors.push(refused('strokeCap', cap));
  }
  return { companions, errors };
}

/**
 * `stroke` with the companions applied. `strokeDash="none"` is a solid stroke: no pattern
 * (and no cap or phase, which only shape dashes).
 */
export function withStrokeCompanions(
  stroke: Stroke,
  companions: StrokeCompanions,
): Stroke {
  const next: Stroke = { ...stroke };
  if (companions.weight !== undefined) next.weight = companions.weight;
  if (companions.position !== undefined) next.position = companions.position;
  if (companions.dashPattern !== undefined) {
    if (companions.dashPattern.length === 0) {
      delete next.dashPattern;
      delete next.dashOffset;
      if (companions.dashCap === undefined) delete next.dashCap;
    } else next.dashPattern = companions.dashPattern;
  }
  if (companions.dashCap !== undefined) next.dashCap = companions.dashCap;
  return next;
}

function shortestSides(weight: Extract<StrokeWeight, { kind: 'per-side' }>) {
  const { top, right, bottom, left } = weight.values;
  // Never one value: one width reads as a uniform weight.
  if (left === right && bottom === top) return `${top} ${right}`;
  if (left === right) return `${top} ${right} ${bottom}`;
  return `${top} ${right} ${bottom} ${left}`;
}

/**
 * The companion attributes every stroke in `strokes` shares, each left out at its default,
 * or `null` when the items differ in any of them or carry a dash phase (no attribute says it).
 */
export function printStrokeCompanions(
  strokes: readonly Stroke[],
): Record<string, CrystalAttrValue> | null {
  const first = strokes[0];
  if (!first) return {};
  const key = (s: Stroke) =>
    JSON.stringify([s.weight, s.position, s.dashPattern, s.dashCap]);
  if (strokes.some((s) => key(s) !== key(first) || s.dashOffset !== undefined))
    return null;
  const out: Record<string, CrystalAttrValue> = {};
  if (first.weight.kind === 'uniform') {
    if (first.weight.value !== 1) out.strokeWidth = first.weight.value;
  } else out.strokeWidth = shortestSides(first.weight);
  if (first.position !== 'center') out.strokeAlign = first.position;
  if (first.dashPattern !== undefined) {
    // An empty pattern is a solid stroke the model still states; no spelling keeps it.
    if (first.dashPattern.length === 0) return null;
    out.strokeDash = first.dashPattern.join(' ');
  }
  if (first.dashCap !== undefined) out.strokeCap = first.dashCap;
  return out;
}
