/**
 * Pure helpers for renaming a variable and rewriting references to it. The
 * `VariableStore.renameVariable` method only moves the entry within its set —
 * rewriting references across other variables and node value sources lives in
 * the consumer layer (e.g. `apps/web/.../renameConsumers.ts`) because it needs
 * to wrap the whole rewrite in a single labeled undo transaction.
 */

import type { AnyVariableValue } from './types';
import { replaceReference } from './source/references';
import { mapSources } from './walk';

/**
 * Report returned by a rename-with-consumers operation.
 */
export interface RemapReport {
  oldPath: string;
  newPath: string;
  /** Dot-paths of variables whose Token was rewritten. */
  variablesUpdated: string[];
  /** Node IDs whose `valueSources` component was rewritten. */
  nodesUpdated: string[];
  /** True when newPath already existed in the same set — rename is aborted. */
  conflict: boolean;
}

/**
 * Rewrite every reference to `oldPath` into `newPath` within an AnyVariableValue's
 * source strings (and composite parts and modifier value/color strings).
 *
 * Returns a new token object if any reference was changed, or the same
 * object reference if nothing changed (identity-stable for cheap diffing).
 */
export function rewriteRefsInVariableValue(
  value: AnyVariableValue,
  oldPath: string,
  newPath: string,
): AnyVariableValue {
  return mapSources(value, (src) => rewriteExpression(src, oldPath, newPath));
}

export function rewriteExpression(expr: string, oldPath: string, newPath: string): string {
  return replaceReference(expr, oldPath, newPath);
}
