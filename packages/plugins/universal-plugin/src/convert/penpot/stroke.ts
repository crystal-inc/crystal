import type {
  Stroke as PenpotHostStroke,
  StrokeCap as PenpotStrokeCap,
} from '@penpot/plugin-types';
import { type Stroke, type StrokeCap, stroke } from '../../stroke';
import type { ConversionResult } from '../HostConverter';
import type { DegradeDetail } from '../../degrade';
import { Unavailable } from '../../errors';
import { neutralHexToPenpot, penpotColorToNeutralHex } from './color';
import { neutralDashToPenpotStyle } from './strokeDash';

export type { PenpotHostStroke };

/** Neutral align → penpot `strokeAlignment`. Total 1:1. */
function neutralAlignToPenpot(
  align: NonNullable<Stroke['align']>,
): NonNullable<PenpotHostStroke['strokeAlignment']> {
  switch (align) {
    case 'inside':
      return 'inner';
    case 'outside':
      return 'outer';
    case 'center':
      return 'center';
  }
}

/** Penpot `strokeAlignment` → neutral align. Total 1:1. */
function penpotAlignToNeutral(
  align: NonNullable<PenpotHostStroke['strokeAlignment']>,
): NonNullable<Stroke['align']> {
  switch (align) {
    case 'inner':
      return 'inside';
    case 'outer':
      return 'outside';
    case 'center':
      return 'center';
  }
}

/**
 * Neutral dash cap → penpot cap. `round`/`square` map 1:1; `butt` (flat) has no
 * penpot cap enum value. It IS penpot's capless default, so it maps to `undefined`
 * (omit the cap), which reads back as `butt`.
 */
function neutralCapToPenpot(cap: StrokeCap): PenpotStrokeCap | undefined {
  switch (cap) {
    case 'round':
      return 'round';
    case 'square':
      return 'square';
    case 'butt':
      return undefined;
  }
}

/**
 * Penpot cap → neutral dash cap. `round`/`square` map 1:1. Penpot's arrow / marker
 * caps (`line-arrow` / `triangle-arrow` / `square-marker` / `circle-marker` /
 * `diamond-marker`) have NO neutral shape → typed {@link Unavailable} (the
 * never-silent read degrade).
 */
function penpotCapToNeutral(cap: PenpotStrokeCap): StrokeCap {
  switch (cap) {
    case 'round':
      return 'round';
    case 'square':
      return 'square';
    case 'line-arrow':
    case 'triangle-arrow':
    case 'square-marker':
    case 'circle-marker':
    case 'diamond-marker':
      throw new Unavailable(
        'stroke',
        'penpot',
        `neutral stroke has no cap equivalent for penpot "${cap}"`,
      );
  }
}

/**
 * Neutral {@link Stroke} → a native penpot `Stroke`, in the uniform
 * {@link ConversionResult} envelope. The neutral color's alpha + the paint-level
 * `opacity` fold into penpot's single `strokeOpacity` (the same fold
 * {@link import('./paint').convertPaintToPenpot}'s solid case does). `align` defaults
 * to `center`. Dash `pattern` degrades to penpot's `strokeStyle` ENUM via
 * {@link neutralDashToPenpotStyle}; an arbitrary interval (or a non-zero `dashPhase`
 * penpot carries none of) reports a `strokeDash` {@link DegradeDetail}: the loss is
 * REPORTED, never a silent reshape. `dashCap` sets both start/end caps (penpot has
 * separate ends; the neutral model has one).
 */
export function convertStrokeToPenpot(
  s: Stroke,
): ConversionResult<PenpotHostStroke> {
  const { fillColor, fillOpacity } = neutralHexToPenpot(s.color);
  const dash = neutralDashToPenpotStyle(s.dashPattern, s.width);
  // Penpot has ONE `strokeWidth`: a genuinely per-side stroke collapses to the max
  // side (matching crystal's `strokeScalarWidth` reduction), reported as a loud degrade.
  const perSide = s.perSideWidth;
  const perSideLoss = perSide !== undefined && !sidesAllEqual(perSide);
  const strokeWidth = perSide !== undefined ? maxSide(perSide) : s.width;
  const out: PenpotHostStroke = {
    strokeColor: fillColor,
    strokeOpacity: fillOpacity * (s.opacity ?? 1),
    strokeWidth,
    strokeAlignment: neutralAlignToPenpot(s.align ?? 'center'),
    strokeStyle: dash.style,
  };
  const dashed = dash.style !== 'solid';
  if (dashed && s.dashCap !== undefined) {
    const cap = neutralCapToPenpot(s.dashCap);
    if (cap !== undefined) {
      out.strokeCapStart = cap;
      out.strokeCapEnd = cap;
    }
  }
  const degrades: DegradeDetail[] = [];
  // Penpot's strokeStyle enum carries no dash PHASE: a non-zero one is a reported loss.
  const phaseLost = s.dashPhase !== undefined && s.dashPhase !== 0;
  if (!dash.exact || phaseLost) {
    degrades.push({
      field: 'strokeDash',
      from: { dashPattern: s.dashPattern, dashPhase: s.dashPhase },
      to: out.strokeStyle,
      reason:
        "penpot dash is a 'strokeStyle' preset; the exact interval/phase was not preserved",
    });
  }
  if (perSideLoss) {
    degrades.push({
      field: 'perSideStrokeWidth',
      from: { ...perSide },
      to: strokeWidth,
      reason:
        'per-side stroke width collapsed to uniform: penpot has no individual stroke widths',
    });
  }
  return { value: out, degrades };
}

/** The widest painted side: the uniform scalar a per-side stroke collapses to (crystal's `strokeScalarWidth`). */
function maxSide(w: {
  top: number;
  right: number;
  bottom: number;
  left: number;
}): number {
  return Math.max(w.top, w.right, w.bottom, w.left);
}

/** True when all four sides carry the same width (an effectively-uniform per-side weight: no loss). */
function sidesAllEqual(w: {
  top: number;
  right: number;
  bottom: number;
  left: number;
}): boolean {
  return w.top === w.right && w.right === w.bottom && w.bottom === w.left;
}

/** Resolve a single neutral dash cap from penpot's separate start/end caps. */
function resolveNeutralCap(
  start: PenpotStrokeCap | undefined,
  end: PenpotStrokeCap | undefined,
): StrokeCap | undefined {
  if (start === undefined && end === undefined) return undefined;
  // Any asymmetry (differing caps, or one side absent) has no single-cap neutral shape.
  if (start === undefined || end === undefined || start !== end) {
    throw new Unavailable(
      'stroke',
      'penpot',
      'neutral stroke has one cap; penpot start/end caps differ',
    );
  }
  return penpotCapToNeutral(start);
}

/**
 * Inverse of {@link convertStrokeToPenpot}: a native penpot `Stroke` back to neutral.
 * The penpot color + `strokeOpacity` fold into a `#rrggbb(aa)` hex; `strokeAlignment`
 * maps 1:1; the canonical `dashed`/`dotted` preset reconstructs the neutral interval
 * array (`[width*2, width]` / `[0, width*2]`), and `dotted` always reads as round
 * dots, as the `.penpot` importer reads it.
 *
 * Loud degrades (never-silent: the neutral SOLID-color `Stroke` can't hold this):
 * - a gradient-painted stroke (`strokeColorGradient`);
 * - `strokeStyle` `mixed` / `none` / `svg`;
 * - an arrow / marker cap, asymmetric start/end caps, or any cap on a non-dashed stroke;
 * - a stroke with neither a solid color nor a gradient.
 */
export function convertStrokeToNeutral(hs: PenpotHostStroke): Stroke {
  if (hs.strokeColorGradient !== undefined) {
    throw new Unavailable(
      'stroke',
      'penpot',
      'neutral stroke is solid-color only; cannot read a penpot gradient stroke',
    );
  }
  if (hs.strokeColor === undefined) {
    throw new Unavailable(
      'stroke',
      'penpot',
      'penpot stroke has neither a solid color nor a gradient',
    );
  }
  const style = hs.strokeStyle ?? 'solid';
  if (style === 'mixed' || style === 'none' || style === 'svg') {
    throw new Unavailable(
      'stroke',
      'penpot',
      `neutral stroke cannot represent penpot strokeStyle "${style}"`,
    );
  }
  const width = hs.strokeWidth ?? 1;
  const dashed = style === 'dashed' || style === 'dotted';
  const cap = resolveNeutralCap(hs.strokeCapStart, hs.strokeCapEnd);
  if (cap !== undefined && !dashed) {
    throw new Unavailable(
      'stroke',
      'penpot',
      'neutral stroke has no line-cap for a non-dashed penpot stroke',
    );
  }
  const dashPattern =
    style === 'dashed'
      ? [width * 2, width]
      : style === 'dotted'
        ? [0, width * 2]
        : undefined;
  return stroke({
    color: penpotColorToNeutralHex(hs.strokeColor, hs.strokeOpacity ?? 1),
    width,
    align: penpotAlignToNeutral(hs.strokeAlignment ?? 'center'),
    ...(dashPattern ? { dashPattern } : {}),
    // Penpot draws `dotted` as round dots whatever its caps say, and a
    // zero-length dash without a round cap draws nothing.
    ...(style === 'dotted'
      ? { dashCap: 'round' as const }
      : dashPattern && cap !== undefined
        ? { dashCap: cap }
        : {}),
  });
}
