import type { RGBA } from '../types/rgba';
import { parseCssColor, printCssColor } from './color';
import {
  collect,
  cssError,
  fail,
  ok,
  within,
  type CssParseResult,
} from './result';
import {
  cssAngle,
  cssPercent,
  formatCssPercent,
  roundCss,
  splitCssWords,
} from './syntax';

/** A stop on the gradient line, `position` in line units (0 = start, 1 = end). */
export interface LineStop {
  readonly position: number;
  readonly color: RGBA;
}

/** Linear, radial and diamond stops take percentages; conic stops also take angles. */
export type StopPositionKind = 'percent' | 'percent-or-angle';

const EXPECTED_STOP = '<color> [<position> [<position>]]';

function readPosition(word: string, kind: StopPositionKind) {
  const percent = cssPercent(word);
  if (percent !== undefined) return percent;
  if (kind === 'percent-or-angle') {
    const degrees = cssAngle(word);
    if (degrees !== undefined) return degrees / 360;
  }
  return undefined;
}

function looksLikeLength(word: string) {
  return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:px|em|rem)$/i.test(word);
}

function parseStop(
  item: string,
  kind: StopPositionKind,
): CssParseResult<{ color: RGBA; positions: number[] }> {
  const words = splitCssWords(item);
  const expected =
    kind === 'percent' ? EXPECTED_STOP : `${EXPECTED_STOP} (% or angle)`;
  if (words.length === 0) return fail(cssError(expected, item));
  if (words.length === 1 && readPosition(words[0]!, kind) !== undefined) {
    return fail(
      cssError(
        expected,
        item,
        undefined,
        'interpolation hints are not supported',
      ),
    );
  }
  if (words.length > 3) return fail(cssError(expected, item));
  const positions: number[] = [];
  for (const word of words.slice(1)) {
    const position = readPosition(word, kind);
    if (position === undefined) {
      return fail(
        cssError(
          kind === 'percent' ? '<percentage>' : '<percentage> | <angle>',
          word,
          undefined,
          looksLikeLength(word)
            ? 'stop positions are fractions of the gradient: use percentages'
            : undefined,
        ),
      );
    }
    positions.push(position);
  }
  const color = parseCssColor(words[0]!);
  if (!color.ok) return color;
  return ok({ color: color.value, positions }, color.notes);
}

/**
 * Reads the stop list of a gradient and resolves positions as CSS Images 4
 * does: a missing first/last position is 0%/100%, a position below an
 * earlier one is raised to it, and runs of missing positions are spaced
 * evenly. Positions may lie outside 0–1 here; the caller maps them onto the
 * model's line.
 */
export function parseStops(
  items: readonly string[],
  kind: StopPositionKind,
): CssParseResult<LineStop[]> {
  if (items.length < 2) {
    return fail(
      cssError('at least two colour stops', items.join(', ') || '(none)'),
    );
  }
  const read = collect(
    items.map((item, i) => within(`stop ${i + 1}`, parseStop(item, kind))),
  );
  if (!read.ok) return read;
  const raw: { color: RGBA; position?: number }[] = [];
  for (const { color, positions } of read.value) {
    if (positions.length === 0) raw.push({ color });
    else for (const position of positions) raw.push({ color, position });
  }
  raw[0]!.position ??= 0;
  raw[raw.length - 1]!.position ??= 1;
  let floor = -Infinity;
  for (const stop of raw) {
    if (stop.position === undefined) continue;
    stop.position = Math.max(floor, stop.position);
    floor = stop.position;
  }
  for (let i = 0; i < raw.length; i++) {
    if (raw[i]!.position !== undefined) continue;
    let end = i;
    while (raw[end]!.position === undefined) end++;
    const from = raw[i - 1]!.position!;
    const to = raw[end]!.position!;
    for (let j = i; j < end; j++)
      raw[j]!.position = from + ((to - from) * (j - i + 1)) / (end - i + 1);
  }
  return ok(
    raw.map((s) => ({ position: s.position!, color: s.color })),
    read.notes,
  );
}

const sameRgb = (a: RGBA, b: RGBA) => a.r === b.r && a.g === b.g && a.b === b.b;

/**
 * CSS interpolates stops in premultiplied alpha; the renderer interpolates
 * straight colour. The two agree everywhere except next to a fully
 * transparent stop, whose colour is invisible in CSS but tints the ramp in
 * straight interpolation. Giving each transparent stop its visible
 * neighbour's colour (and splitting a lone one between two different
 * neighbours into a hard pair) makes the straight ramp equal the CSS one.
 * Idempotent, so a printed result reads back unchanged.
 */
export function matchPremultipliedRamp(stops: readonly LineStop[]): LineStop[] {
  const out: LineStop[] = [];
  let i = 0;
  while (i < stops.length) {
    if (stops[i]!.color.a !== 0) {
      out.push(stops[i]!);
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < stops.length && stops[j + 1]!.color.a === 0) j++;
    const before = i > 0 ? stops[i - 1]!.color : undefined;
    const after = j + 1 < stops.length ? stops[j + 1]!.color : undefined;
    const clear = (rgb: RGBA): RGBA => ({ r: rgb.r, g: rgb.g, b: rgb.b, a: 0 });
    if (i === j && before && after && !sameRgb(before, after)) {
      const position = stops[i]!.position;
      out.push({ position, color: clear(before) });
      out.push({ position, color: clear(after) });
    } else {
      const run = stops.slice(i, j + 1).map((s) => ({ ...s }));
      if (before) run[0]!.color = clear(before);
      if (after) run[run.length - 1]!.color = clear(after);
      out.push(...run);
    }
    i = j + 1;
  }
  return out;
}

function lerpColor(a: RGBA, b: RGBA, t: number): RGBA {
  const mix = (x: number, y: number) => roundCss(x + (y - x) * t);
  return {
    r: mix(a.r, b.r),
    g: mix(a.g, b.g),
    b: mix(a.b, b.b),
    a: mix(a.a, b.a),
  };
}

/** Straight-interpolated colour of the ramp at `t`, clamped at both ends. */
function colorAt(stops: readonly LineStop[], t: number): RGBA {
  const after = stops.findIndex((s) => s.position > t);
  if (after === 0) return stops[0]!.color;
  if (after < 0) return stops[stops.length - 1]!.color;
  const a = stops[after - 1]!;
  const b = stops[after]!;
  return lerpColor(
    a.color,
    b.color,
    (t - a.position) / (b.position - a.position),
  );
}

/**
 * The renderer clamps stop positions to 0–1. Stops outside that range are
 * replaced by the ramp's colour at the boundary, which draws the same
 * picture (both sides clamp, and interpolation inside is linear).
 */
export function clipStops(stops: readonly LineStop[]): LineStop[] {
  if (stops.every((s) => s.position >= 0 && s.position <= 1))
    return stops.slice();
  const inside = stops.filter((s) => s.position >= 0 && s.position <= 1);
  const out = inside.slice();
  if (stops[0]!.position < 0 && inside[0]?.position !== 0)
    out.unshift({ position: 0, color: colorAt(stops, 0) });
  if (
    stops[stops.length - 1]!.position > 1 &&
    inside[inside.length - 1]?.position !== 1
  )
    out.push({ position: 1, color: colorAt(stops, 1) });
  // Every stop but at most one beyond an end: one colour fills the line,
  // still written as the two stops a gradient is read with.
  if (out.length < 2) {
    return [
      { position: 0, color: colorAt(stops, 0) },
      { position: 1, color: colorAt(stops, 1) },
    ];
  }
  return out;
}

/** Evenly spaced positions CSS gives a list that names none. */
function autoPositions(count: number): number[] {
  return Array.from({ length: count }, (_, i) =>
    roundCss(count === 1 ? 0 : i / (count - 1)),
  );
}

/**
 * Prints stops as `color [position]`, leaving every position out when they
 * are exactly the evenly spaced ones CSS would infer. `null` when a colour
 * cannot be printed exactly.
 */
export function printStops(
  stops: readonly { position: number; color: RGBA }[],
): string | null {
  const auto = autoPositions(stops.length);
  const implicit = stops.every((s, i) => s.position === auto[i]);
  const parts: string[] = [];
  for (const stop of stops) {
    const color = printCssColor(stop.color);
    if (color === null) return null;
    parts.push(
      implicit ? color : `${color} ${formatCssPercent(stop.position)}`,
    );
  }
  return parts.join(', ');
}
