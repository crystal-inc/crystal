/**
 * Pure helpers for renaming a token and rewriting references to it. The
 * `TokenStore.renameToken` method only moves the entry within its set —
 * rewriting references across other tokens and node value sources lives in
 * the consumer layer (e.g. the product's `renameConsumers.ts`) because it needs
 * to wrap the whole rewrite in a single labeled undo transaction.
 */

import type { InvalidTokenNameFailure } from './conflicts';
import type { TokenValue, TokenNameConflictFailure } from './types';
import { replaceReference, replaceReferences } from './source/references';
import { mapSources } from './walk';

/**
 * Report returned by a rename-with-consumers operation.
 */
export interface RemapReportBase {
  readonly oldPath: string;
  readonly newPath: string;
  /** Dot-paths of tokens whose Token was rewritten. */
  readonly tokensUpdated: readonly string[];
  /** Node IDs whose `valueSources` component was rewritten. */
  readonly nodesUpdated: readonly string[];
}

export type TokenConsumerRenameFailure =
  | TokenNameConflictFailure
  | InvalidTokenNameFailure
  | {
      readonly ok: false;
      readonly reason:
        | 'TokenLocationConflict'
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
      readonly failure: TokenConsumerRenameFailure;
    });

/**
 * Rewrite every reference to `oldPath` into `newPath` within an TokenValue's
 * source strings (and composite parts and modifier value/color strings).
 *
 * Returns a new token object if any reference was changed, or the same
 * object reference if nothing changed (identity-stable for cheap diffing).
 */
export function rewriteRefsInTokenValue(
  value: TokenValue,
  oldPath: string,
  newPath: string,
): TokenValue {
  return mapSources(value, (src) => rewriteExpression(src, oldPath, newPath));
}

export function rewriteRefsInTokenValueBatch(
  value: TokenValue,
  paths: ReadonlyMap<string, string>,
): TokenValue {
  return mapSources(value, (source) => replaceReferences(source, paths));
}

export function rewriteExpression(
  expr: string,
  oldPath: string,
  newPath: string,
): string {
  return replaceReference(expr, oldPath, newPath);
}
