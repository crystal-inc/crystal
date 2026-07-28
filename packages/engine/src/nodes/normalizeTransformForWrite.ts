import { roundTransform } from './roundTransform';
import { shouldWriteExactTransformByType } from './typeConfig/accessors';
import type { NodeType, TransformComponent } from './types';

/**
 * Apply the node type's transform write policy to a full or partial transform.
 *
 * Callers that preview values before SceneGraph persistence use this helper so
 * the preview and final write share the same engine-owned precision contract.
 */
export function normalizeTransformForWrite<
  T extends Partial<TransformComponent>,
>(type: NodeType, transform: T): T {
  return shouldWriteExactTransformByType(type)
    ? { ...transform }
    : roundTransform(transform);
}
