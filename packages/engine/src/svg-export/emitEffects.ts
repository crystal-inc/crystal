import { rgbaToHex, type Effect } from '@repo/paint';
import { assertNever } from '../utils/assert';
import { fmt } from './format';
import type { SerializeContext } from './context';

const DEFAULT_SHADOW_COLOR = { r: 0, g: 0, b: 0, a: 0.25 } as const;

/** Skia/CSS blur radius → SVG feGaussianBlur stdDeviation (≈ radius / 2). */
function stdDev(radius: number, precision: number): string {
  return fmt(Math.max(radius, 0) / 2, precision);
}

function dropShadowPrimitive(e: Effect, precision: number): string {
  const c = e.color ?? DEFAULT_SHADOW_COLOR;
  const dx = fmt(e.offset?.x ?? 0, precision);
  const dy = fmt(e.offset?.y ?? 0, precision);
  return `<feDropShadow dx="${dx}" dy="${dy}" stdDeviation="${stdDev(e.radius, precision)}" flood-color="${rgbaToHex(c)}" flood-opacity="${fmt(c.a, precision)}"/>`;
}

function innerShadowPrimitives(e: Effect, precision: number): string {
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
 * The filter region is widened (-50%/200%) so shadows and blurs aren't clipped.
 */
export function emitEffectsFilter(
  effects: readonly Effect[],
  ctx: SerializeContext,
): string | null {
  const prims: string[] = [];
  for (const e of effects) {
    if (!e.visible) continue;
    switch (e.type) {
      case 'dropShadow':
        prims.push(dropShadowPrimitive(e, ctx.precision));
        break;
      case 'blur':
        prims.push(`<feGaussianBlur stdDeviation="${stdDev(e.radius, ctx.precision)}"/>`);
        break;
      case 'innerShadow':
        prims.push(innerShadowPrimitives(e, ctx.precision));
        break;
      case 'backgroundBlur':
        ctx.addDegradation('backdrop-unsupported', 'backgroundBlur has no SVG equivalent');
        break;
      default:
        // A new effect type must state its SVG mapping — or say it has none, as
        // backgroundBlur does. Falling through silently would drop it from the
        // export with no error anywhere.
        assertNever(e.type);
    }
  }
  if (prims.length === 0) return null;
  const id = ctx.nextId('filter');
  ctx.defs.push(
    `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%">${prims.join('')}</filter>`,
  );
  return `url(#${id})`;
}
