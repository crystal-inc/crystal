import type { TextCreationDefaults } from '@repo/engine/nodes';
import {
  resolveTextCreationDefaults,
  type ResolveTextCreationDefaultsInput,
  type TextCreationDefaultsResolution,
} from './resolveTextCreationDefaults';
import { textCreationDefaultsStore } from './textCreationDefaultsStore';

export interface TextCreationDefaultsCaptureTarget {
  capture(value: TextCreationDefaults): boolean;
}

/**
 * Resolve one semantic source and atomically replace the complete sticky
 * snapshot when, and only when, all seven creation fields resolve.
 *
 * Mixed, non-text, and unresolvable sources intentionally leave the previous
 * snapshot untouched. This is a coordinator rather than a merge layer: a
 * successful source always owns the whole value.
 */
export function captureTextCreationDefaults(
  input: ResolveTextCreationDefaultsInput,
  target: TextCreationDefaultsCaptureTarget = textCreationDefaultsStore,
): TextCreationDefaultsResolution {
  const resolution = resolveTextCreationDefaults(input);
  if (resolution.status === 'resolved') {
    target.capture(resolution.value);
  }
  return resolution;
}
