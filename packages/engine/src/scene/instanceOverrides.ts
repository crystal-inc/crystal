import type { BaseNode } from '../nodes/types';
import { TRANSFORM_HEIGHT, TRANSFORM_WIDTH } from './keys';

const INSTANCE_SIZE_SOURCE_KEYS = [TRANSFORM_WIDTH, TRANSFORM_HEIGHT] as const;

function hasExplicitSizeSource(node: BaseNode): boolean {
  const sources = node.components.valueSources?.sources;
  return (
    sources !== undefined &&
    INSTANCE_SIZE_SOURCE_KEYS.some((key) => sources[key] !== undefined)
  );
}

/**
 * Whether the concrete instance box is still owned by its current variant.
 * Position is placement; explicit width/height ownership survives even when
 * its resolved number happens to equal the variant.
 */
export function isInstanceSizedLike(
  instance: BaseNode,
  variant: BaseNode,
): boolean {
  if (hasExplicitSizeSource(instance)) return false;
  const own = instance.components.transform;
  const theirs = variant.components.transform;
  return own.width === theirs.width && own.height === theirs.height;
}
