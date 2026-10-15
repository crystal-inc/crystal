import { roundTransform } from './roundTransform';
import { shouldWriteExactTransformByType } from './typeConfig/accessors';
import type { NodeType, TransformComponent } from './types';
import { wrapSignedDegrees } from '../geometry/affine';

/**
 * Apply the node type's transform write policy to a full or partial transform.
 *
 * Callers that preview values before SceneGraph persistence use this helper so
 * the preview and final write share the same engine-owned precision contract.
 */
export function normalizeTransformForWrite<
  T extends Partial<TransformComponent>,
>(
  type: NodeType,
  transform: T,
  options?: { readonly preserveFractionalTransform?: boolean },
): T {
  const normalized = shouldWriteExactTransformByType(type)
    ? { ...transform }
    : roundTransform(transform);
  if (options?.preserveFractionalTransform) {
    normalized.x = transform.x;
    normalized.y = transform.y;
    normalized.width = transform.width;
    normalized.height = transform.height;
  }
  if (normalized.rotation !== undefined) {
    if (!Number.isFinite(normalized.rotation)) {
      throw new Error('Transform rotation must be finite');
    }
    normalized.rotation = wrapSignedDegrees(normalized.rotation);
  }
  return normalized;
}
