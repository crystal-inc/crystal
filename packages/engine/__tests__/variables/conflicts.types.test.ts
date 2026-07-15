import { expectTypeOf } from 'vitest';

import type {
  VariableBatchDuplicateFailure,
  VariableBatchRenameFailure,
  VariableCollectionWriteResult,
  VariableCollectionCreateResult,
  VariableCollectionUpdateResult,
  VariableConsumerRenameFailure,
  VariableConsumerApplyInvariantFailure,
  VariableDataValidationFailure,
  VariableImportValidationFailure,
  PersistedVariableDecodeFailure,
  VariableModeWriteResult,
  VariableModeCreateResult,
  VariableModeUpdateResult,
  MaterializedVariable,
  VariableCollection,
  VariableMode,
  VariableNameConflictState,
  VariableSetWriteResult,
  VariableSetCreateResult,
  VariableSetUpdateResult,
  VariableSetPreparationFailure,
  VariableRemoveResult,
  VariableRenameResult,
  VariableWriteResult,
} from '../../src/variables';

declare const materializedVariable: MaterializedVariable;
// @ts-expect-error canonical snapshots are deeply readonly
materializedVariable.name = 'changed';
// @ts-expect-error nested canonical values are deeply readonly
materializedVariable.value.source = 'changed';
// @ts-expect-error canonical mode snapshots expose readonly fields
(null as unknown as VariableMode).name = 'changed';
// @ts-expect-error canonical mode snapshots expose readonly nested arrays
(null as unknown as VariableMode).selectedSets.push({ setId: 'set', status: 'enabled' });
// @ts-expect-error canonical collection snapshots expose readonly nested arrays
(null as unknown as VariableCollection).modeIds.push('mode');

type Reason<T> = T extends { readonly reason: infer R } ? R : never;
type Failure<T> = Extract<T, { readonly ok: false }>;

expectTypeOf<VariableNameConflictState['kind']>().toEqualTypeOf<
  | 'VariableNameConflict'
  | 'VariableSetNameConflict'
  | 'VariableCollectionNameConflict'
  | 'VariableModeNameConflict'
>();

expectTypeOf<Reason<VariableBatchRenameFailure>>().toEqualTypeOf<
  | 'VariableNameConflict'
  | 'Missing'
  | 'VariableLocationConflict'
  | 'StaleSource'
  | 'DestinationMissing'
  | 'DuplicateVariable'
  | 'InvalidName'
>();

expectTypeOf<Reason<VariableBatchDuplicateFailure>>().toEqualTypeOf<
  | 'VariableNameConflict'
  | 'Missing'
  | 'VariableLocationConflict'
  | 'DestinationMissing'
  | 'DuplicateVariable'
  | 'InvalidName'
>();

expectTypeOf<Reason<VariableConsumerRenameFailure>>().toEqualTypeOf<
  | 'VariableNameConflict'
  | 'Missing'
  | 'VariableLocationConflict'
  | 'StaleSource'
  | 'DestinationMissing'
  | 'InvalidName'
>();

expectTypeOf<Reason<Failure<VariableSetWriteResult>>>().toEqualTypeOf<
  'VariableNameConflict' | 'VariableSetNameConflict' | 'InvalidName' | 'Missing'
>();
expectTypeOf<Reason<Failure<VariableCollectionWriteResult>>>().toEqualTypeOf<
  'VariableCollectionNameConflict' | 'InvalidName' | 'Missing'
>();
expectTypeOf<Reason<Failure<VariableModeWriteResult>>>().toEqualTypeOf<
  'VariableModeNameConflict' | 'InvalidName' | 'Missing'
>();

// Per-operation contracts remain narrower than their aggregate aliases.
expectTypeOf<Reason<Failure<VariableSetCreateResult>>>().toEqualTypeOf<
  'VariableNameConflict' | 'VariableSetNameConflict' | 'InvalidName'
>();
expectTypeOf<Reason<Failure<VariableSetUpdateResult>>>().toEqualTypeOf<
  'VariableSetNameConflict' | 'InvalidName' | 'Missing'
>();
expectTypeOf<Reason<Failure<VariableCollectionCreateResult>>>().toEqualTypeOf<
  'VariableCollectionNameConflict' | 'InvalidName'
>();
expectTypeOf<Reason<Failure<VariableCollectionUpdateResult>>>().toEqualTypeOf<
  'VariableCollectionNameConflict' | 'InvalidName' | 'Missing'
>();
expectTypeOf<Reason<Failure<VariableModeCreateResult>>>().toEqualTypeOf<
  'VariableModeNameConflict' | 'InvalidName'
>();
expectTypeOf<Reason<Failure<VariableModeUpdateResult>>>().toEqualTypeOf<
  'VariableModeNameConflict' | 'InvalidName' | 'Missing'
>();
expectTypeOf<Reason<Failure<VariableWriteResult>>>().toEqualTypeOf<
  | 'VariableNameConflict'
  | 'InvalidName'
  | 'VariableLocationConflict'
  | 'StaleSource'
  | 'DestinationMissing'
>();
expectTypeOf<Reason<Failure<VariableRenameResult>>>().toEqualTypeOf<
  'VariableNameConflict' | 'InvalidName' | 'Missing' | 'VariableLocationConflict' | 'StaleSource'
>();
expectTypeOf<VariableRemoveResult['kind']>().toEqualTypeOf<
  'Found' | 'Missing' | 'VariableLocationConflict'
>();

expectTypeOf<VariableConsumerApplyInvariantFailure['stage']>().toEqualTypeOf<
  'VariableWrite' | 'VariableRename' | 'NodeWrite'
>();
expectTypeOf<VariableDataValidationFailure['reason']>().toEqualTypeOf<
  'EmptyIdentity' | 'MalformedUtf16' | 'IdentityMismatch' | 'InvalidRelation' | 'DuplicateReference'
>();
expectTypeOf<VariableSetPreparationFailure['reason']>().toEqualTypeOf<
  'VariablePathMissing' | 'IdentityAlreadyLive' | 'PreparedImportVariableInvalid'
>();
expectTypeOf<VariableImportValidationFailure['kind']>().toEqualTypeOf<
  'InvalidName' | 'NameConflict'
>();
expectTypeOf<
  PersistedVariableDecodeFailure['reason']
>().toEqualTypeOf<'InvalidPersistedVariable'>();
