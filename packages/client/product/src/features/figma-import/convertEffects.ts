import type { FigmaEffect } from './parseFigFile';
import type { BuiltinEffect, EffectType, RGBA } from '@repo/paint';
import { convertBlendMode } from './convertBlendMode';
import type { PushWarning } from './importWarnings';

// engine supports exactly these 4 effect types
const effectTypeMap: Record<string, EffectType> = {
  DROP_SHADOW: 'dropShadow',
  INNER_SHADOW: 'innerShadow',
  FOREGROUND_BLUR: 'blur',
  BACKGROUND_BLUR: 'backgroundBlur',
};

function convertColor(
  color: { r: number; g: number; b: number; a: number } | undefined,
): RGBA | undefined {
  if (!color) return undefined;
  return { r: color.r, g: color.g, b: color.b, a: color.a };
}

export function convertEffects(
  effects: FigmaEffect[] | undefined,
  push?: PushWarning,
): BuiltinEffect[] {
  if (!effects) return [];

  const result: BuiltinEffect[] = [];
  for (const e of effects) {
    const type = effectTypeMap[e.type ?? ''];
    if (!type) {
      // Effect type outside the engine's 4 (drop/inner shadow, layer/background
      // blur) — e.g. a noise/texture effect, or a future type. Surface the drop.
      push?.(
        'Effect',
        `"${e.type ?? 'Unknown'}" effect isn't supported and was dropped`,
      );
      continue;
    }

    const effect: BuiltinEffect = {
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

    // Per-effect blend mode (Figma's DropShadowEffect/InnerShadowEffect.blendMode).
    // Only set a non-default — omitted means the renderer's 'normal' (SrcOver).
    // convertBlendMode surfaces a warning for anything with no engine equivalent
    // (e.g. LINEAR_BURN) instead of dropping it silently.
    const blendMode = convertBlendMode(e.blendMode, push);
    if (blendMode !== 'normal') effect.blendMode = blendMode;

    result.push(effect);
  }
  return result;
}
