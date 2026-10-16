import {
  extendAffineBoxEnvelope,
  transformAffine,
} from '../../geometry/affine';
import type { FlexFlowReservation, FlexGeometry } from './types';

/**
 * Project one authored border box through its local transform exactly once.
 * The returned AABB is in the parent's axes. Paint effects and clipping are
 * deliberately absent: neither is a flow-measurement input.
 */
export function resolveTransformedFlowReservation(
  geometry: Readonly<FlexGeometry>,
): Readonly<FlexFlowReservation> {
  const { x, y, width, height } = geometry;
  if ((geometry.rotation ?? 0) % 180 === 0 && (geometry.skew ?? 0) === 0) {
    return { x, y, width, height };
  }
  const matrix = transformAffine({
    x,
    y,
    width,
    height,
    rotation: geometry.rotation ?? 0,
    ...(geometry.skew === undefined ? {} : { skew: geometry.skew }),
    ...(geometry.flipHorizontal === undefined
      ? {}
      : { flipHorizontal: geometry.flipHorizontal }),
  });
  const envelope = {
    minX: Infinity,
    minY: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
  };
  extendAffineBoxEnvelope(envelope, matrix, width, height);
  const bounds =
    envelope.minX === Infinity
      ? { x: 0, y: 0, width: 0, height: 0 }
      : {
          x: envelope.minX,
          y: envelope.minY,
          width: envelope.maxX - envelope.minX,
          height: envelope.maxY - envelope.minY,
        };
  return {
    x: Object.is(bounds.x, -0) ? 0 : bounds.x,
    y: Object.is(bounds.y, -0) ? 0 : bounds.y,
    width: Object.is(bounds.width, -0) ? 0 : bounds.width,
    height: Object.is(bounds.height, -0) ? 0 : bounds.height,
  };
}
