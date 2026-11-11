import {
  isProgramEffect,
  isProgramPaint,
  type BuiltinEffect,
  type Effect,
  type Fill,
  type Stroke,
} from '@repo/paint';

/**
 * Program paints and effects have no wire encoding yet. Every path that turns a
 * node's collections into delta sections drops them here, so the delta stays
 * valid; the encoding work that supports them replaces these filters.
 */
export function withoutProgramFills(fills: readonly Fill[]): Fill[] {
  return fills.filter((fill) => !isProgramPaint(fill.paint));
}

export function withoutProgramStrokes(strokes: readonly Stroke[]): Stroke[] {
  return strokes.filter((stroke) => !isProgramPaint(stroke.paint));
}

export function withoutProgramEffects(
  effects: readonly Effect[],
): BuiltinEffect[] {
  return effects.filter(
    (effect): effect is BuiltinEffect => !isProgramEffect(effect),
  );
}
