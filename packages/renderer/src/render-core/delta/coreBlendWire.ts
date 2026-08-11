import { getParentingConfigByType, NODE_TYPES } from '@repo/engine/nodes';
import type { BlendMode } from '@repo/paint';
import { BLEND_MODES, KINDS_V2 } from '../generated/deltaLayoutV2';

export const CONTAINER_WIRE_KINDS: ReadonlySet<number> = new Set(
  NODE_TYPES.filter(
    (type) => getParentingConfigByType(type).acceptsChildren,
  ).map((type) => KINDS_V2[type]),
);

export function coreBlendMode(kind: number, blendMode: BlendMode): number {
  return blendMode === 'normal' && CONTAINER_WIRE_KINDS.has(kind)
    ? BLEND_MODES['pass-through']
    : BLEND_MODES[blendMode];
}
