import { mapAffineVector } from '@repo/engine/geometry';
import type { EndpointComponent } from '@repo/engine/nodes';
import type { ResolvedSceneTarget } from '@repo/engine/scene';

/** Inspector order is left → right, or top → bottom for a vertical segment. */
export function endpointPropertyKey(
  { node, worldAffine }: ResolvedSceneTarget,
  visibleEnd: keyof EndpointComponent,
): keyof EndpointComponent {
  const points = node.components.points?.points;
  const first = points?.[0];
  const last = points?.at(-1);
  if (!first || !last) return visibleEnd;
  const direction = mapAffineVector(worldAffine, {
    x: last[0] - first[0],
    y: last[1] - first[1],
  });
  // Ignore floating-point rotation residue, not a band of near-vertical angles.
  const vertical =
    Math.abs(direction.x) <=
    Number.EPSILON * 32 * Math.hypot(direction.x, direction.y);
  const reversed = vertical ? direction.y < 0 : direction.x < 0;
  return reversed ? (visibleEnd === 'start' ? 'end' : 'start') : visibleEnd;
}
