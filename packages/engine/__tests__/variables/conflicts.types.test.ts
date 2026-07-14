import { expectTypeOf } from 'vitest';

import type {
  VariableBatchDuplicateFailure,
  VariableBatchRenameFailure,
  VariableCollectionWriteResult,
  VariableCollectionCreateResult,
  VariableCollectionRestoreResult,
  VariableCollectionUpdateResult,
  VariableConsumerRenameFailure,
  VariableConsumerApplyInvariantFailure,
  VariableDataValidationFailure,
  VariableImportValidationFailure,
  PersistedVariableDecodeFailure,
  VariableModeWriteResult,
  VariableModeCreateResult,
  VariableModeRestoreResult,
  VariableModeUpdateResult,
  VariableNameConflictState,
  VariableSetWriteResult,
  VariableSetCreateResult,
  VariableSetRestoreResult,
  VariableSetUpdateResult,
  VariableSetPreparationFailure,
  VariableRemoveResult,
  VariableRenameResult,
  VariableWriteResult,
} from '../../src/variables';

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

// Per-operation contracts intentionally stay narrower than the legacy
// aggregate aliases above.
expectTypeOf<Reason<Failure<VariableSetCreateResult>>>().toEqualTypeOf<
  'VariableNameConflict' | 'VariableSetNameConflict' | 'InvalidName'
>();
expectTypeOf<Reason<Failure<VariableSetRestoreResult>>>().toEqualTypeOf<
  'VariableNameConflict' | 'InvalidName'
>();
expectTypeOf<Reason<Failure<VariableSetUpdateResult>>>().toEqualTypeOf<
  'VariableSetNameConflict' | 'InvalidName' | 'Missing'
>();
expectTypeOf<Reason<Failure<VariableCollectionCreateResult>>>().toEqualTypeOf<
  'VariableCollectionNameConflict' | 'InvalidName'
>();
expectTypeOf<Reason<Failure<VariableCollectionRestoreResult>>>().toEqualTypeOf<'InvalidName'>();
expectTypeOf<Reason<Failure<VariableCollectionUpdateResult>>>().toEqualTypeOf<
  'VariableCollectionNameConflict' | 'InvalidName' | 'Missing'
>();
expectTypeOf<Reason<Failure<VariableModeCreateResult>>>().toEqualTypeOf<
  'VariableModeNameConflict' | 'InvalidName'
>();
expectTypeOf<Reason<Failure<VariableModeRestoreResult>>>().toEqualTypeOf<'InvalidName'>();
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
  'LegacyVariableShape' | 'IdentityAlreadyLive' | 'PreparedImportVariableInvalid'
>();
expectTypeOf<VariableImportValidationFailure['kind']>().toEqualTypeOf<
  'InvalidName' | 'NameConflict'
>();
expectTypeOf<
  PersistedVariableDecodeFailure['reason']
>().toEqualTypeOf<'InvalidPersistedVariable'>();
