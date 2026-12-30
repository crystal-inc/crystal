import type { RGBA } from './types/rgba';
import type {
  ColorStop,
  GradientTransform,
  Paint,
  SolidPaint,
  LinearGradientPaint,
  RadialGradientPaint,
  AngularGradientPaint,
  DiamondGradientPaint,
  ImagePaint,
} from './types/paint';
import type { Fill } from './types/fill';
import type { Stroke } from './types/stroke';
import type { Effect } from './types/effect';
import type { ImageAdjustments } from './types/imageAdjustments';
import type { ProgramInputValue, ProgramPaint } from './types/program';
import { sideValueEqual } from '@repo/shared';

/**
 * Field-by-field structural equality on RGBA channels.
 * Faster and clearer than JSON.stringify; tolerant of key ordering.
 */
export function equalRGBA(a: RGBA, b: RGBA): boolean {
  return a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;
}

function equalStops(a: readonly ColorStop[], b: readonly ColorStop[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i]!.position !== b[i]!.position) return false;
    if (!equalRGBA(a[i]!.color, b[i]!.color)) return false;
  }
  return true;
}

function equalPoint(
  a: { x: number; y: number },
  b: { x: number; y: number },
): boolean {
  return a.x === b.x && a.y === b.y;
}

/**
 * Structural equality on the optional gradient `transform`. Both-absent is
 * equal; one-present-one-absent is not; both-present compares component-wise
 * so a changed orientation is never mistaken for an unchanged gradient (the
 * renderer's diff relies on this to re-bake a re-oriented gradient).
 */
function equalTransform(
  a: GradientTransform | undefined,
  b: GradientTransform | undefined,
): boolean {
  if (a === undefined || b === undefined) return a === b;
  return (
    a[0] === b[0] &&
    a[1] === b[1] &&
    a[2] === b[2] &&
    a[3] === b[3] &&
    a[4] === b[4] &&
    a[5] === b[5]
  );
}

function equalImageAdjustments(
  a: ImageAdjustments | undefined,
  b: ImageAdjustments | undefined,
): boolean {
  if (a === undefined || b === undefined) return a === b;
  return (
    a.exposure === b.exposure &&
    a.contrast === b.contrast &&
    a.saturation === b.saturation &&
    a.temperature === b.temperature &&
    a.tint === b.tint &&
    a.highlights === b.highlights &&
    a.shadows === b.shadows
  );
}

/**
 * Structural equality on Paint values. Dispatches on `type` first, then
 * compares the shape-specific fields. Two paints of different types are
 * never equal even when one is a single-stop gradient that visually matches
 * a solid color: equality here is on the data model, not on appearance.
 */
export function equalPaint(a: Paint, b: Paint): boolean {
  if (a.type !== b.type) return false;
  switch (a.type) {
    case 'solid':
      return equalRGBA(a.color, (b as SolidPaint).color);
    case 'linear-gradient': {
      const bb = b as LinearGradientPaint;
      return (
        a.angle === bb.angle &&
        equalStops(a.stops, bb.stops) &&
        equalTransform(a.transform, bb.transform)
      );
    }
    case 'radial-gradient': {
      const bb = b as RadialGradientPaint;
      return (
        equalPoint(a.center, bb.center) &&
        equalPoint(a.radius, bb.radius) &&
        equalStops(a.stops, bb.stops) &&
        equalTransform(a.transform, bb.transform)
      );
    }
    case 'angular-gradient': {
      const bb = b as AngularGradientPaint;
      return (
        a.angle === bb.angle &&
        equalPoint(a.center, bb.center) &&
        equalStops(a.stops, bb.stops) &&
        equalTransform(a.transform, bb.transform)
      );
    }
    case 'diamond-gradient': {
      const bb = b as DiamondGradientPaint;
      return (
        equalPoint(a.center, bb.center) &&
        equalPoint(a.radius, bb.radius) &&
        equalStops(a.stops, bb.stops) &&
        equalTransform(a.transform, bb.transform)
      );
    }
    case 'image': {
      const bb = b as ImagePaint;
      return (
        a.imageHash === bb.imageHash &&
        a.scaleMode === bb.scaleMode &&
        a.tileScale === bb.tileScale &&
        (a.scaling ?? 'smooth') === (bb.scaling ?? 'smooth') &&
        equalTransform(a.cropTransform, bb.cropTransform) &&
        equalImageAdjustments(a.adjustments, bb.adjustments)
      );
    }
    case 'program': {
      const bb = b as ProgramPaint;
      return (
        a.programId === bb.programId && equalProgramInputs(a.inputs, bb.inputs)
      );
    }
  }
}

/**
 * Structural equality on Fill values. `referenceId` is intentionally ignored.
 * It is the item's identity, not part of what the fill looks like.
 * Two fills with different `referenceId` but otherwise identical fields are
 * considered the same fill for purposes like "select all with same fill".
 */
export function equalFill(a: Fill, b: Fill): boolean {
  if (a.opacity !== b.opacity) return false;
  if (a.visible !== b.visible) return false;
  if (a.blendMode !== b.blendMode) return false;
  return equalPaint(a.paint, b.paint);
}

/**
 * Structural equality on Stroke values. As with `equalFill`, `referenceId`
 * is ignored.
 */
export function equalStroke(a: Stroke, b: Stroke): boolean {
  if (!sideValueEqual(a.weight, b.weight)) return false;
  if (a.opacity !== b.opacity) return false;
  if (a.visible !== b.visible) return false;
  if (a.position !== b.position) return false;
  if (a.blendMode !== b.blendMode) return false;
  // Dash: a change here re-tessellates the stroke, so it's part of identity.
  // Absent and empty patterns are both "solid", so they compare equal.
  if ((a.dashCap ?? 'butt') !== (b.dashCap ?? 'butt')) return false;
  if ((a.dashOffset ?? 0) !== (b.dashOffset ?? 0)) return false;
  if (!equalDashPattern(a.dashPattern, b.dashPattern)) return false;
  return equalPaint(a.paint, b.paint);
}

/** Structural equality on an effect's rendered fields. `referenceId` is the
 * item's identity, so it does not participate in visible equality. */
export function equalEffect(a: Effect, b: Effect): boolean {
  if (a.type !== b.type) return false;
  if (a.visible !== b.visible) return false;
  if (a.type === 'program' || b.type === 'program') {
    if (a.type !== 'program' || b.type !== 'program') return false;
    return (
      a.programId === b.programId && equalProgramInputs(a.inputs, b.inputs)
    );
  }
  if (a.radius !== b.radius) return false;
  if ((a.spread ?? 0) !== (b.spread ?? 0)) return false;
  if ((a.blendMode ?? 'normal') !== (b.blendMode ?? 'normal')) return false;
  if (!equalOptionalRGBA(a.color, b.color)) return false;
  return equalOptionalPoint(a.offset, b.offset);
}

function equalProgramInputs(
  a: Readonly<Record<string, ProgramInputValue>>,
  b: Readonly<Record<string, ProgramInputValue>>,
): boolean {
  const ak = Object.keys(a);
  if (ak.length !== Object.keys(b).length) return false;
  for (const k of ak) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    const x = a[k]!;
    const y = b[k]!;
    if (typeof x === 'object' || typeof y === 'object') {
      if (
        typeof x !== 'object' ||
        typeof y !== 'object' ||
        x.length !== y.length
      )
        return false;
      for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
    } else if (x !== y) return false;
  }
  return true;
}

function equalOptionalRGBA(a: RGBA | undefined, b: RGBA | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return equalRGBA(a, b);
}

function equalOptionalPoint(
  a: { x: number; y: number } | undefined,
  b: { x: number; y: number } | undefined,
): boolean {
  if (a === undefined || b === undefined) return a === b;
  return equalPoint(a, b);
}

function equalDashPattern(
  a: readonly number[] | undefined,
  b: readonly number[] | undefined,
): boolean {
  const al = a?.length ?? 0;
  const bl = b?.length ?? 0;
  if (al !== bl) return false;
  for (let i = 0; i < al; i++) {
    if (a![i] !== b![i]) return false;
  }
  return true;
}
