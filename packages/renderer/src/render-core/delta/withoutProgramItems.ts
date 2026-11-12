import {
  isProgramEffect,
  isProgramPaint,
  type BuiltinEffect,
  type Effect,
  type Fill,
  type Stroke,
} from '@repo/paint';

/**
 * Program paints and effects have no wire encoding yet. Every producer that
 * turns fills, strokes or effects into delta data drops them here: node
 * sections, instance override sections and text span fills (the node default
 * and any `fills` mark). The encoding work that supports them replaces these
 * filters.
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
