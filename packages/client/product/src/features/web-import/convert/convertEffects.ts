import type { WebImportLayerNode } from '@repo/api-contracts';
import type { Effect } from '@repo/paint';

type WebEffect = NonNullable<WebImportLayerNode['effects']>[number];

/**
 * Convert captured shadows to engine `Effect[]`. The contract carries only the
 * two CSS `box-shadow` flavours (`drop-shadow` / inset `inner-shadow`); both map
 * to the engine's shadow effects with color + offset + blur (radius) + spread.
 */
export function convertEffects(effects: readonly WebEffect[] | undefined): Effect[] {
  if (!effects) return [];
  return effects.map((e) => ({
    type: e.type === 'inner-shadow' ? 'innerShadow' : 'dropShadow',
    visible: true,
    color: e.color,
    offset: { x: e.offset.x, y: e.offset.y },
    radius: e.blur,
    spread: e.spread,
  }));
}
