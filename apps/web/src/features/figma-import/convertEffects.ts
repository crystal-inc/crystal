import { generateId } from '@repo/shared/utils/id';
import type { FigmaEffect } from './parseFigFile';
import type { Effect, EffectType, RGBA } from '@repo/paint';

const effectTypeMap: Record<string, EffectType> = {
  DROP_SHADOW: 'dropShadow',
  INNER_SHADOW: 'innerShadow',
  FOREGROUND_BLUR: 'blur',
  BACKGROUND_BLUR: 'backgroundBlur',
};

function convertColor(color: { r: number; g: number; b: number; a: number } | undefined): RGBA | undefined {
  if (!color) return undefined;
  return { r: color.r, g: color.g, b: color.b, a: color.a };
}

export function convertEffects(effects: FigmaEffect[] | undefined): Effect[] {
  if (!effects) return [];

  const result: Effect[] = [];
  for (const e of effects) {
    const type = effectTypeMap[e.type ?? ''];
    if (!type) continue;

    const effect: Effect = {
      id: generateId(),
      type,
      visible: e.visible !== false,
      radius: e.radius ?? 0,
    };

    const color = convertColor(e.color);
    if (color) effect.color = color;

    if (e.offset) {
      effect.offset = { x: e.offset.x, y: e.offset.y };
    }

    if (e.spread != null) {
      effect.spread = e.spread;
    }

    result.push(effect);
  }
  return result;
}
