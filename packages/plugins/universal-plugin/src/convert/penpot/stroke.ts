import type { Stroke as PenpotHostStroke, StrokeCap as PenpotStrokeCap } from '@penpot/plugin-types';
import { type Stroke, type StrokeCap, stroke } from '../../stroke';
import { Unavailable } from '../../errors';
import { neutralHexToPenpot, penpotColorToNeutralHex } from './color';
import { neutralDashToPenpotStyle } from './strokeDash';

export type { PenpotHostStroke };

/**
 * ONE penpot stroke, reified as the host `Stroke` PLUS a converter-boundary loss
 * report.
 *
 * Unlike Figma (no single stroke object — {@link import('../figma/stroke').FigmaStroke}
 * reifies scattered node props), penpot HAS a native `Stroke` interface, so `stroke`
 * is that shape verbatim. `exact` rides alongside because the neutral `Stroke.dashPattern`
 * is a rich interval array while penpot has only a `strokeStyle` ENUM — an arbitrary
 * pattern (or a non-zero `dashPhase`) degrades to the nearest preset and REPORTS the loss
 * here, mirroring {@link neutralDashToPenpotStyle}'s `exact` and the gradient-shear report.
 * Never a silent reshape.
 */
export interface PenpotStroke {
  stroke: PenpotHostStroke;
  /** `false` when a neutral dash pattern / phase degraded to penpot's nearest `strokeStyle` preset. */
  exact: boolean;
}

/** Neutral align → penpot `strokeAlignment`. Total 1:1. */
function neutralAlignToPenpot(align: NonNullable<Stroke['align']>): NonNullable<PenpotHostStroke['strokeAlignment']> {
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
function penpotAlignToNeutral(align: NonNullable<PenpotHostStroke['strokeAlignment']>): NonNullable<Stroke['align']> {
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
 * penpot cap enum value — it IS penpot's capless default, so it maps to `undefined`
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
      throw new Unavailable('stroke', 'penpot', `neutral stroke has no cap equivalent for penpot "${cap}"`);
  }
}

/**
 * Neutral {@link Stroke} → {@link PenpotStroke}. The neutral color's alpha + the
 * paint-level `opacity` fold into penpot's single `strokeOpacity` (the same fold
 * {@link import('./paint').convertPaintToPenpot}'s solid case does). `align` defaults
 * to `center`. Dash `pattern` degrades to penpot's `strokeStyle` ENUM via
 * {@link neutralDashToPenpotStyle}, reporting the loss on `exact`; a non-zero
 * `dashPhase` (penpot carries none) also forces `exact: false`. `dashCap` sets both
 * start/end caps (penpot has separate ends; the neutral model has one).
 */
export function convertStrokeToPenpot(s: Stroke): PenpotStroke {
  const { fillColor, fillOpacity } = neutralHexToPenpot(s.color);
  const dash = neutralDashToPenpotStyle(s.dashPattern, s.width);
  const out: PenpotHostStroke = {
    strokeColor: fillColor,
    strokeOpacity: fillOpacity * (s.opacity ?? 1),
    strokeWidth: s.width,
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
  // Penpot's strokeStyle enum carries no dash PHASE — a non-zero one is a reported loss.
  const phaseLost = s.dashPhase !== undefined && s.dashPhase !== 0;
  return { stroke: out, exact: dash.exact && !phaseLost };
}

/** Resolve a single neutral dash cap from penpot's separate start/end caps. */
function resolveNeutralCap(
  start: PenpotStrokeCap | undefined,
  end: PenpotStrokeCap | undefined,
): StrokeCap | undefined {
  if (start === undefined && end === undefined) return undefined;
  // Any asymmetry (differing caps, or one side absent) has no single-cap neutral shape.
  if (start === undefined || end === undefined || start !== end) {
    throw new Unavailable('stroke', 'penpot', 'neutral stroke has one cap; penpot start/end caps differ');
  }
  return penpotCapToNeutral(start);
}

/**
 * Inverse of {@link convertStrokeToPenpot}: a {@link PenpotStroke} back to neutral.
 * The penpot color + `strokeOpacity` fold into a `#rrggbb(aa)` hex; `strokeAlignment`
 * maps 1:1; the canonical `dashed`/`dotted` preset reconstructs the neutral interval
 * array (`[width*2, width]` / `[0, width*2]`).
 *
 * Loud degrades (never-silent — the neutral SOLID-color `Stroke` can't hold this):
 * - a gradient-painted stroke (`strokeColorGradient`);
 * - `strokeStyle` `mixed` / `none` / `svg`;
 * - an arrow / marker cap, asymmetric start/end caps, or any cap on a non-dashed stroke;
 * - a stroke with neither a solid color nor a gradient.
 */
export function convertStrokeToNeutral(ps: PenpotStroke): Stroke {
  const hs = ps.stroke;
  if (hs.strokeColorGradient !== undefined) {
    throw new Unavailable('stroke', 'penpot', 'neutral stroke is solid-color only; cannot read a penpot gradient stroke');
  }
  if (hs.strokeColor === undefined) {
    throw new Unavailable('stroke', 'penpot', 'penpot stroke has neither a solid color nor a gradient');
  }
  const style = hs.strokeStyle ?? 'solid';
  if (style === 'mixed' || style === 'none' || style === 'svg') {
    throw new Unavailable('stroke', 'penpot', `neutral stroke cannot represent penpot strokeStyle "${style}"`);
  }
  const width = hs.strokeWidth ?? 1;
  const dashed = style === 'dashed' || style === 'dotted';
  const cap = resolveNeutralCap(hs.strokeCapStart, hs.strokeCapEnd);
  if (cap !== undefined && !dashed) {
    throw new Unavailable('stroke', 'penpot', 'neutral stroke has no line-cap for a non-dashed penpot stroke');
  }
  const dashPattern = style === 'dashed' ? [width * 2, width] : style === 'dotted' ? [0, width * 2] : undefined;
  return stroke({
    color: penpotColorToNeutralHex(hs.strokeColor, hs.strokeOpacity ?? 1),
    width,
    align: penpotAlignToNeutral(hs.strokeAlignment ?? 'center'),
    ...(dashPattern ? { dashPattern } : {}),
    ...(dashPattern && cap !== undefined ? { dashCap: cap } : {}),
  });
}
