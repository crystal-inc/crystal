/**
 * Parse / serialize Tokens-Studio-compatible gradient CSS strings.
 *
 * Per Tokens Studio convention, gradients are stored as `$type: "color"`
 * with a CSS-string `$value`, e.g.
 *
 *     "linear-gradient(90deg, {colors.brand.primary} 0%, #ff0000 100%)"
 *
 * Stops can be hex, named colors, rgb/rgba, hsl, or raw `{var.ref}`
 * references. `conic-gradient` round-trips as our internal `angular` type
 * (CSS has no native `angular-gradient`); `diamond` is non-standard and
 * emitted as `--diamond-gradient(...)`.
 *
 * This module is intentionally engine-only: it converts between the CSS
 * string form (for import/export) and the engine's structured
 * `GradientValue` (for runtime resolution and rendering).
 */

import { cssToRgba, rgbaToHex, rgbaToHex8, type RGBA } from '@repo/paint';
import type { GradientValue, TypedValue } from './types';

/**
 * Parse a gradient CSS string into the engine's `GradientValue`.
 * Returns `undefined` when the input isn't a recognised gradient or any
 * individual stop fails to parse.
 */
export function parseGradientCss(css: string): GradientValue | undefined {
  const match = matchGradientHead(css.trim());
  if (!match) return undefined;

  const { kind, body } = match;
  const parts = splitTopLevel(body).map((p) => p.trim()).filter((p) => p.length > 0);

  // Linear / conic (angular) gradients may have a leading "Xdeg" angle.
  // Radial / diamond gradients don't support an angle in this simplified form.
  let angle = 0;
  let startIdx = 0;
  if ((kind === 'linear' || kind === 'angular') && parts.length > 0) {
    const angleMatch = parts[0]!.match(/^(-?\d+(?:\.\d+)?)deg$/);
    if (angleMatch) {
      angle = parseFloat(angleMatch[1]!);
      startIdx = 1;
    }
  }

  const rawStops = parts.slice(startIdx);
  if (rawStops.length === 0) return undefined;

  const stops: GradientValue['stops'] = [];
  for (let i = 0; i < rawStops.length; i++) {
    const stop = parseStop(rawStops[i]!, i, rawStops.length);
    if (!stop) return undefined;
    stops.push(stop);
  }

  const result: GradientValue = { type: kind, stops };
  if (kind === 'linear' || kind === 'angular') {
    result.angle = angle;
  }
  return result;
}

/**
 * Serialize a `GradientValue` back to a CSS-compatible string. Inverse of
 * `parseGradientCss`.
 */
export function serializeGradientCss(value: GradientValue): string {
  const fn =
    value.type === 'linear' ? 'linear-gradient'
    : value.type === 'radial' ? 'radial-gradient'
    : value.type === 'angular' ? 'conic-gradient'
    : '--diamond-gradient';

  const parts: string[] = [];
  if ((value.type === 'linear' || value.type === 'angular') && value.angle !== undefined) {
    parts.push(`${value.angle}deg`);
  }

  for (const stop of value.stops) {
    parts.push(`${serializeStopColor(stop.color)} ${formatPercent(stop.position)}`);
  }

  return `${fn}(${parts.join(', ')})`;
}

// --- Internals ---

interface GradientHead {
  kind: GradientValue['type'];
  body: string;
}

/**
 * Match the outer `kind-gradient(body)` shape. Supports the CSS native forms
 * plus our non-standard `--diamond-gradient(...)` escape hatch.
 */
function matchGradientHead(css: string): GradientHead | undefined {
  const diamond = css.match(/^--diamond-gradient\s*\(([\s\S]*)\)\s*$/i);
  if (diamond) return { kind: 'diamond', body: diamond[1]! };

  const std = css.match(/^(linear|radial|conic|angular)-gradient\s*\(([\s\S]*)\)\s*$/i);
  if (!std) return undefined;

  const name = std[1]!.toLowerCase();
  const body = std[2]!;
  const kind: GradientValue['type'] =
    name === 'linear' ? 'linear'
    : name === 'radial' ? 'radial'
    : /* conic / angular */ 'angular';
  return { kind, body };
}

/** Split on top-level commas (ignoring commas inside `()` or `{}`). */
function splitTopLevel(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(' || c === '{') depth++;
    else if (c === ')' || c === '}') depth--;
    else if (c === ',' && depth === 0) {
      out.push(s.slice(start, i));
      start = i + 1;
    }
  }
  out.push(s.slice(start));
  return out;
}

/**
 * Parse a single stop like `#ff0000 50%`, `{colors.brand} 25%`, or `red`.
 * Returns `undefined` when the color half isn't recognised.
 *
 * Limitations (documented):
 * - References inside `rgba({ref}, 0.4)` shorthand are NOT preserved — the
 *   whole stop is parsed as a concrete color. Pure `{var.ref}` works.
 * - If no explicit position is given, positions are distributed linearly
 *   across the stops.
 */
function parseStop(raw: string, index: number, total: number): GradientValue['stops'][number] | undefined {
  // Trailing position: "50%" or "0.5" (bare number).
  const posMatch = raw.match(/\s+(-?\d+(?:\.\d+)?%?)\s*$/);
  let position: number;
  let colorStr: string;
  if (posMatch) {
    const posStr = posMatch[1]!;
    position = posStr.endsWith('%') ? parseFloat(posStr) / 100 : parseFloat(posStr);
    colorStr = raw.slice(0, posMatch.index).trim();
  } else {
    position = total > 1 ? index / (total - 1) : 0;
    colorStr = raw.trim();
  }

  // Pure `{var.ref}` → reference TypedValue.
  const refMatch = colorStr.match(/^\{([^}]+)\}$/);
  if (refMatch) {
    return {
      position,
      color: { kind: 'reference', path: refMatch[1]!.trim(), expectedType: 'color' },
    };
  }

  const rgba = cssToRgba(colorStr);
  if (!rgba) return undefined;
  return {
    position,
    color: { kind: 'raw', value: rgba },
  };
}

/**
 * Serialize a stop's color TypedValue to a CSS-stringy form. Only `raw`,
 * `reference`, and `expression` round-trip cleanly; `modifier` is emitted
 * as a placeholder (`#000000`) since CSS has no syntax for color
 * operations — UI work for modifier gradient stops is tracked separately.
 */
function serializeStopColor(color: TypedValue<'color'>): string {
  switch (color.kind) {
    case 'reference':
      return `{${color.path}}`;
    case 'expression':
      return color.expr;
    case 'raw':
      return rawColorToCss(color.value as RGBA);
    case 'modifier':
      return '#000000';
  }
}

function rawColorToCss(rgba: RGBA): string {
  if (rgba.a < 1) return rgbaToHex8(rgba);
  return rgbaToHex(rgba);
}

function formatPercent(position: number): string {
  // `toFixed(4)` keeps precision for anything reasonable then trims zeros.
  const pct = position * 100;
  const rounded = Math.round(pct * 10000) / 10000;
  return `${rounded}%`;
}
