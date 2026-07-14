import type { VariableCollection, VariableId, VariableMode, VariableSet } from './types';
import { NameOwnershipIndex } from './NameOwnershipIndex';

export { compareCodeUnits } from './ordering';

export interface VariableNameConflict {
  readonly kind: 'VariableNameConflict';
  readonly setId: string;
  readonly path: string;
  readonly conflictingIds: readonly VariableId[];
}

export interface VariableSetNameConflict {
  readonly kind: 'VariableSetNameConflict';
  readonly name: string;
  readonly conflictingIds: readonly string[];
}

export interface VariableCollectionNameConflict {
  readonly kind: 'VariableCollectionNameConflict';
  readonly name: string;
  readonly conflictingIds: readonly string[];
}

export interface VariableModeNameConflict {
  readonly kind: 'VariableModeNameConflict';
  readonly group: string;
  readonly name: string;
  readonly conflictingIds: readonly string[];
}

export type VariableNameConflictState =
  | VariableNameConflict
  | VariableSetNameConflict
  | VariableCollectionNameConflict
  | VariableModeNameConflict;

export interface VariableConflictSource {
  readonly sets: ReadonlyMap<string, VariableSet>;
  readonly modes: ReadonlyMap<string, VariableMode>;
  readonly collections: ReadonlyMap<string, VariableCollection>;
}

export interface NameConflictFailure<
  Kind extends VariableNameConflictState['kind'],
  Id extends string = string,
> {
  readonly ok: false;
  readonly reason: Kind;
  readonly conflictingIds: readonly Id[];
}

type VariableSetWriteSuccess = { readonly ok: true; readonly setId: string };
type VariableCollectionWriteSuccess = {
  readonly ok: true;
  readonly collectionId: string;
};
type VariableModeWriteSuccess = { readonly ok: true; readonly modeId: string };

export type VariableSetCreateResult =
  | VariableSetWriteSuccess
  | NameConflictFailure<'VariableNameConflict', VariableId>
  | NameConflictFailure<'VariableSetNameConflict'>
  | InvalidVariableNameFailure;

export type VariableSetRestoreResult =
  | VariableSetWriteSuccess
  | NameConflictFailure<'VariableNameConflict', VariableId>
  | InvalidVariableNameFailure;

export type VariableSetUpdateResult =
  | VariableSetWriteSuccess
  | NameConflictFailure<'VariableSetNameConflict'>
  | InvalidVariableNameFailure
  | MissingEntityFailure;

export type VariableSetWriteResult =
  | { readonly ok: true; readonly setId: string }
  | NameConflictFailure<'VariableNameConflict', VariableId>
  | NameConflictFailure<'VariableSetNameConflict'>
  | InvalidVariableNameFailure
  | MissingEntityFailure;

export type VariableCollectionCreateResult =
  | VariableCollectionWriteSuccess
  | NameConflictFailure<'VariableCollectionNameConflict'>
  | InvalidVariableNameFailure;

export type VariableCollectionRestoreResult =
  | VariableCollectionWriteSuccess
  | InvalidVariableNameFailure;

export type VariableCollectionUpdateResult =
  | VariableCollectionWriteSuccess
  | NameConflictFailure<'VariableCollectionNameConflict'>
  | InvalidVariableNameFailure
  | MissingEntityFailure;

export type VariableCollectionWriteResult =
  | VariableCollectionCreateResult
  | VariableCollectionUpdateResult;

export type VariableModeCreateResult =
  | VariableModeWriteSuccess
  | NameConflictFailure<'VariableModeNameConflict'>
  | InvalidVariableNameFailure;

export type VariableModeRestoreResult = VariableModeWriteSuccess | InvalidVariableNameFailure;

export type VariableModeUpdateResult =
  | VariableModeWriteSuccess
  | NameConflictFailure<'VariableModeNameConflict'>
  | InvalidVariableNameFailure
  | MissingEntityFailure;

export type VariableModeWriteResult = VariableModeCreateResult | VariableModeUpdateResult;

export interface InvalidVariableNameFailure {
  readonly ok: false;
  readonly reason: 'InvalidName';
  readonly validationError: string;
}

export interface MissingEntityFailure {
  readonly ok: false;
  readonly reason: 'Missing';
}

/**
 * The one canonical conflict derivation. It consumes immutable store shadows,
 * returns context-only values, and never persists a competing source of truth.
 */
export function deriveNameConflicts(
  source: VariableConflictSource,
): readonly VariableNameConflictState[] {
  const index = new NameOwnershipIndex();
  index.rebuildSets(source.sets);
  index.rebuildModes(source.modes);
  index.rebuildCollections(source.collections);
  return index.getConflicts();
}
