/**
 * Pure helpers for renaming a variable and rewriting references to it. The
 * `VariableStore.renameVariable` method only moves the entry within its set —
 * rewriting references across other variables and node value sources lives in
 * the consumer layer (e.g. the product's `renameConsumers.ts`) because it needs
 * to wrap the whole rewrite in a single labeled undo transaction.
 */

import type { InvalidVariableNameFailure } from './conflicts';
import type { AnyVariableValue, VariableNameConflictFailure } from './types';
import { replaceReference, replaceReferences } from './source/references';
import { mapSources } from './walk';

/**
 * Report returned by a rename-with-consumers operation.
 */
export interface RemapReportBase {
  readonly oldPath: string;
  readonly newPath: string;
  /** Dot-paths of variables whose Token was rewritten. */
  readonly variablesUpdated: readonly string[];
  /** Node IDs whose `valueSources` component was rewritten. */
  readonly nodesUpdated: readonly string[];
}

export type VariableConsumerRenameFailure =
  | VariableNameConflictFailure
  | InvalidVariableNameFailure
  | {
      readonly ok: false;
      readonly reason:
        | 'VariableLocationConflict'
        | 'Missing'
        | 'StaleSource'
        | 'DestinationMissing';
    };

export type RemapReport =
  | (RemapReportBase & {
      readonly conflict: false;
    })
  | (RemapReportBase & {
      readonly conflict: true;
      readonly failure: VariableConsumerRenameFailure;
    });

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

export function rewriteRefsInVariableValueBatch(
  value: AnyVariableValue,
  paths: ReadonlyMap<string, string>,
): AnyVariableValue {
  return mapSources(value, (source) => replaceReferences(source, paths));
}

export function rewriteExpression(expr: string, oldPath: string, newPath: string): string {
  return replaceReference(expr, oldPath, newPath);
}
