import type {
  MaterializedTokenSet,
  ThemeGroup,
  TokenId,
  Theme,
} from './types';
import { NameOwnershipIndex } from './NameOwnershipIndex';

export { compareCodeUnits } from './ordering';

export interface TokenNameConflict {
  readonly kind: 'TokenNameConflict';
  readonly setId: string;
  readonly path: string;
  readonly conflictingIds: readonly TokenId[];
}

export interface TokenSetNameConflict {
  readonly kind: 'TokenSetNameConflict';
  readonly name: string;
  readonly conflictingIds: readonly string[];
}

export interface ThemeGroupNameConflict {
  readonly kind: 'ThemeGroupNameConflict';
  readonly name: string;
  readonly conflictingIds: readonly string[];
}

export interface ThemeNameConflict {
  readonly kind: 'ThemeNameConflict';
  readonly groupId: string;
  readonly name: string;
  readonly conflictingIds: readonly string[];
}

export type TokenNameConflictState =
  | TokenNameConflict
  | TokenSetNameConflict
  | ThemeGroupNameConflict
  | ThemeNameConflict;

export interface TokenConflictSource {
  readonly sets: ReadonlyMap<string, MaterializedTokenSet>;
  readonly themes: ReadonlyMap<string, Theme>;
  readonly themeGroups: ReadonlyMap<string, ThemeGroup>;
}

export interface NameConflictFailure<
  Kind extends TokenNameConflictState['kind'],
  Id extends string = string,
> {
  readonly ok: false;
  readonly reason: Kind;
  readonly conflictingIds: readonly Id[];
}

type TokenSetWriteSuccess = { readonly ok: true; readonly setId: string };
type ThemeGroupWriteSuccess = {
  readonly ok: true;
  readonly themeGroupId: string;
};
type ThemeWriteSuccess = { readonly ok: true; readonly themeId: string };

export type TokenSetCreateResult =
  | TokenSetWriteSuccess
  | NameConflictFailure<'TokenNameConflict', TokenId>
  | NameConflictFailure<'TokenSetNameConflict'>
  | InvalidTokenNameFailure;

export type TokenSetUpdateResult =
  | TokenSetWriteSuccess
  | NameConflictFailure<'TokenSetNameConflict'>
  | InvalidTokenNameFailure
  | MissingEntityFailure;

export type TokenSetWriteResult =
  | { readonly ok: true; readonly setId: string }
  | NameConflictFailure<'TokenNameConflict', TokenId>
  | NameConflictFailure<'TokenSetNameConflict'>
  | InvalidTokenNameFailure
  | MissingEntityFailure;

export type TokenSetReorderResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: 'DuplicateSet' | 'MissingSet' | 'UnknownSet';
      readonly setIds: readonly string[];
    };

export type ThemeGroupRecordCreateResult =
  | ThemeGroupWriteSuccess
  | NameConflictFailure<'ThemeGroupNameConflict'>
  | InvalidTokenNameFailure;

export type ThemeGroupRecordUpdateResult =
  | ThemeGroupWriteSuccess
  | NameConflictFailure<'ThemeGroupNameConflict'>
  | InvalidTokenNameFailure
  | MissingEntityFailure;

export type ThemeGroupRecordWriteResult =
  | ThemeGroupRecordCreateResult
  | ThemeGroupRecordUpdateResult;

export type ThemeRecordCreateResult =
  | ThemeWriteSuccess
  | NameConflictFailure<'ThemeNameConflict'>
  | InvalidTokenNameFailure;

export type ThemeRecordUpdateResult =
  | ThemeWriteSuccess
  | NameConflictFailure<'ThemeNameConflict'>
  | InvalidTokenNameFailure
  | MissingEntityFailure;

export type ThemeRecordWriteResult = ThemeRecordCreateResult | ThemeRecordUpdateResult;

export interface InvalidTokenNameFailure {
  readonly ok: false;
  readonly reason: 'InvalidName';
  readonly validationError: string;
}

export interface MissingEntityFailure {
  readonly ok: false;
  readonly reason: 'Missing';
}

/**
 * Derive every name conflict from a set of store shadows, in one pass, with no
 * incremental state.
 *
 * Production reads conflicts from `NameOwnershipIndex`, which maintains them
 * incrementally as the store changes; this is the same answer computed the
 * expensive way. Its remaining callers are the tests that hold the index to
 * that equivalence, which is the property worth having — an incremental index
 * that silently drifts from a full rebuild is the failure mode here.
 */
export function deriveNameConflicts(
  source: TokenConflictSource,
): readonly TokenNameConflictState[] {
  const index = new NameOwnershipIndex();
  index.rebuildSets(source.sets);
  index.rebuildThemes(source.themes);
  index.rebuildThemeGroups(source.themeGroups);
  return index.getConflicts();
}
