import type { TextCreationProperties } from '@repo/engine/nodes';
import {
  resolveTextCreationProperties,
  type ResolveTextCreationPropertiesInput,
  type TextCreationPropertiesResolution,
} from './resolveTextCreationProperties';
import { creationPropertyMemory } from '@/features/editor/core/creation-property-memory/creationPropertyMemory';

export interface TextCreationPropertiesCaptureTarget {
  capture(type: 'text', value: TextCreationProperties): boolean;
}

const defaultCaptureTarget: TextCreationPropertiesCaptureTarget = {
  capture: (type, value) => creationPropertyMemory.capture(type, value),
};

/**
 * Resolve one semantic source and atomically replace the complete sticky
 * snapshot when, and only when, all seven creation fields resolve.
 *
 * Mixed, non-text, and unresolvable sources intentionally leave the previous
 * snapshot untouched. This is a coordinator rather than a merge layer: a
 * successful source always owns the whole value.
 */
export function captureTextCreationProperties(
  input: ResolveTextCreationPropertiesInput,
  target: TextCreationPropertiesCaptureTarget = defaultCaptureTarget,
): TextCreationPropertiesResolution {
  const resolution = resolveTextCreationProperties(input);
  if (resolution.status === 'resolved') {
    target.capture('text', resolution.value);
  }
  return resolution;
}
