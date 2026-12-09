import {
  isProgramEffect,
  rgbaToHex,
  type BuiltinEffect,
  type Effect,
} from '@repo/paint';
import { assertNever } from '../utils/assert';
import { fmt } from './format';
import type { SerializeContext } from './context';

const DEFAULT_SHADOW_COLOR = { r: 0, g: 0, b: 0, a: 0.25 } as const;

/** Skia/CSS blur radius → SVG feGaussianBlur stdDeviation (≈ radius / 2). */
function stdDev(radius: number, precision: number): string {
  return fmt(Math.max(radius, 0) / 2, precision);
}

function dropShadowPrimitive(e: BuiltinEffect, precision: number): string {
  const c = e.color ?? DEFAULT_SHADOW_COLOR;
  const dx = fmt(e.offset?.x ?? 0, precision);
  const dy = fmt(e.offset?.y ?? 0, precision);
  return `<feDropShadow dx="${dx}" dy="${dy}" stdDeviation="${stdDev(e.radius, precision)}" flood-color="${rgbaToHex(c)}" flood-opacity="${fmt(c.a, precision)}"/>`;
}

function innerShadowPrimitives(e: BuiltinEffect, precision: number): string {
  const c = e.color ?? DEFAULT_SHADOW_COLOR;
  const dx = fmt(e.offset?.x ?? 0, precision);
  const dy = fmt(e.offset?.y ?? 0, precision);
  // Standard SVG inner-shadow recipe: offset+blur the source alpha, subtract it
  // from the shape to get the inner region, flood it with the shadow color, and
  // composite over the source graphic.
  return (
    `<feOffset dx="${dx}" dy="${dy}" in="SourceAlpha" result="isOff"/>` +
    `<feGaussianBlur stdDeviation="${stdDev(e.radius, precision)}" in="isOff" result="isBlur"/>` +
    `<feComposite operator="out" in="SourceAlpha" in2="isBlur" result="isInv"/>` +
    `<feFlood flood-color="${rgbaToHex(c)}" flood-opacity="${fmt(c.a, precision)}" result="isCol"/>` +
    `<feComposite operator="in" in="isCol" in2="isInv" result="isShadow"/>` +
    `<feComposite operator="over" in="isShadow" in2="SourceGraphic"/>`
  );
}

/**
 * Build an SVG `<filter>` for a node's effects and return its `url(#id)`
 * reference (applied to the node's group), or `null` when no effect maps.
 *
 *  - `dropShadow` → `feDropShadow`
 *  - `innerShadow` → offset/blur/composite recipe
 *  - `blur` → `feGaussianBlur`
 *  - `backgroundBlur` → no SVG equivalent → `backdrop-unsupported` (dropped)
 *
 * Ordinary subtree export keeps its percentage padding. Region export supplies
 * source-graphic bounds so filters cannot pre-clip descendants before cropping.
 */
export function emitEffectsFilter(
  effects: readonly Effect[],
  ctx: SerializeContext,
  bounds?: EffectBounds,
): string | null {
  const prims: string[] = [];
  for (const e of effects) {
    if (!e.visible) continue;
    if (isProgramEffect(e)) {
      ctx.addDegradation(
        'program-unsupported',
        'program effect has no SVG equivalent',
      );
      continue;
    }
    // The never-silent tightening is scoped to document-region export.
    // Ordinary subtree SVG reporting is an established public behavior and the
    // ticket explicitly requires it to remain unchanged.
    if (bounds && (e.spread ?? 0) !== 0) {
      ctx.addDegradation(
        'effect-property-unsupported',
        `${e.type} spread is not represented in SVG`,
      );
    }
    if (bounds && e.blendMode && e.blendMode !== 'normal') {
      ctx.addDegradation(
        'blend-mode-unsupported',
        `${e.type} effect blend mode "${e.blendMode}" is not represented in SVG`,
      );
    }
    switch (e.type) {
      case 'dropShadow':
        prims.push(dropShadowPrimitive(e, ctx.precision));
        break;
      case 'blur':
        prims.push(
          `<feGaussianBlur stdDeviation="${stdDev(e.radius, ctx.precision)}"/>`,
        );
        break;
      case 'innerShadow':
        prims.push(innerShadowPrimitives(e, ctx.precision));
        break;
      case 'backgroundBlur':
        ctx.addDegradation(
          'backdrop-unsupported',
          'backgroundBlur has no SVG equivalent',
        );
        break;
      default:
        // A new effect type must state its SVG mapping — or say it has none, as
        // backgroundBlur does. Falling through silently would drop it from the
        // export with no error anywhere.
        assertNever(e);
    }
  }
  if (prims.length === 0) return null;
  const id = ctx.nextId('filter');
  const region = bounds
    ? effectRegion(effects, bounds, ctx.precision)
    : 'x="-50%" y="-50%" width="200%" height="200%"';
  ctx.defs.push(`<filter id="${id}" ${region}>${prims.join('')}</filter>`);
  return `url(#${id})`;
}

export interface EffectBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Conservatively expand a source-graphic box through the emitted filter chain.
 * Each primitive consumes the previous primitive's result, so later effects
 * expand the already-expanded box rather than the original node rectangle.
 */
export function expandEffectBounds(
  effects: readonly Effect[],
  bounds: EffectBounds,
): EffectBounds {
  let minX = bounds.x;
  let minY = bounds.y;
  let maxX = bounds.x + bounds.width;
  let maxY = bounds.y + bounds.height;
  for (const effect of effects) {
    if (!effect.visible || isProgramEffect(effect)) continue;
    const blurPad = Math.max(effect.radius, 0) * 1.5;
    if (effect.type === 'blur') {
      minX -= blurPad;
      minY -= blurPad;
      maxX += blurPad;
      maxY += blurPad;
      continue;
    }
    if (effect.type === 'dropShadow') {
      const dx = effect.offset?.x ?? 0;
      const dy = effect.offset?.y ?? 0;
      // Spread is reported as omitted by emitEffectsFilter. Keeping its reach in
      // the conservative box avoids introducing a second clipping error if SVG
      // support is added without changing the region calculation.
      const pad = blurPad + Math.max(effect.spread ?? 0, 0);
      const source = { minX, minY, maxX, maxY };
      minX = Math.min(source.minX, source.minX + dx - pad);
      minY = Math.min(source.minY, source.minY + dy - pad);
      maxX = Math.max(source.maxX, source.maxX + dx + pad);
      maxY = Math.max(source.maxY, source.maxY + dy + pad);
    }
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function effectRegion(
  effects: readonly Effect[],
  bounds: EffectBounds,
  precision: number,
): string {
  const expanded = expandEffectBounds(effects, bounds);
  return `filterUnits="userSpaceOnUse" x="${fmt(expanded.x, precision)}" y="${fmt(expanded.y, precision)}" width="${fmt(expanded.width, precision)}" height="${fmt(expanded.height, precision)}"`;
}
