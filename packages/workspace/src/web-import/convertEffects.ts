import type { WebImportLayerNode } from '@repo/api-contracts';
import type { Effect } from '@repo/paint';

type WebEffect = NonNullable<WebImportLayerNode['effects']>[number];

/** Shadows carry CSS radii; Gaussian filter values are standard deviations. */
export function convertEffects(
  effects: readonly WebEffect[] | undefined,
): Effect[] {
  if (!effects) return [];
  return effects.map((effect): Effect => {
    if ('color' in effect) {
      return {
        type: effect.type === 'inner-shadow' ? 'innerShadow' : 'dropShadow',
        visible: true,
        color: effect.color,
        offset: { ...effect.offset },
        radius: effect.blur,
        spread: effect.spread,
      };
    }
    // Render-core uses sigma = radius / 2; CSS blur() supplies sigma directly.
    return {
      type: effect.type === 'layer-blur' ? 'blur' : 'backgroundBlur',
      visible: true,
      radius: effect.blur * 2,
    };
  });
}
