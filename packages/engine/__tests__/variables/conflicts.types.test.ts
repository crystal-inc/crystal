import { expectTypeOf } from 'vitest';

import type {
  TokenBatchDuplicateFailure,
  TokenBatchRenameFailure,
  ThemeGroupRecordWriteResult,
  ThemeGroupRecordCreateResult,
  ThemeGroupRecordUpdateResult,
  TokenConsumerRenameFailure,
  TokenConsumerApplyInvariantFailure,
  TokenDataValidationFailure,
  PersistedTokenDecodeFailure,
  ThemeRecordWriteResult,
  ThemeRecordCreateResult,
  ThemeRecordUpdateResult,
  MaterializedToken,
  ThemeGroup,
  Theme,
  TokenNameConflictState,
  TokenSetWriteResult,
  TokenSetCreateResult,
  TokenSetUpdateResult,
  TokenSetPreparationFailure,
  TokenRemoveResult,
  TokenRenameResult,
  TokenWriteResult,
} from '../../src/variables';

declare const materializedToken: MaterializedToken;
// @ts-expect-error canonical snapshots are deeply readonly
materializedToken.name = 'changed';
// @ts-expect-error nested canonical values are deeply readonly
materializedToken.value.source = 'changed';
// @ts-expect-error canonical mode snapshots expose readonly fields
(null as unknown as Theme).name = 'changed';
// @ts-expect-error canonical mode snapshots expose readonly nested arrays
(null as unknown as Theme).sets.push({ setId: 'set', status: 'enabled' });
// @ts-expect-error canonical collection snapshots expose readonly nested arrays
(null as unknown as ThemeGroup).themeIds.push('mode');

type Reason<T> = T extends { readonly reason: infer R } ? R : never;
type Failure<T> = Extract<T, { readonly ok: false }>;

expectTypeOf<TokenNameConflictState['kind']>().toEqualTypeOf<
  | 'TokenNameConflict'
  | 'TokenSetNameConflict'
  | 'ThemeGroupNameConflict'
  | 'ThemeNameConflict'
>();

expectTypeOf<Reason<TokenBatchRenameFailure>>().toEqualTypeOf<
  | 'TokenNameConflict'
  | 'Missing'
  | 'TokenLocationConflict'
  | 'StaleSource'
  | 'DestinationMissing'
  | 'DuplicateToken'
  | 'InvalidName'
>();

expectTypeOf<Reason<TokenBatchDuplicateFailure>>().toEqualTypeOf<
  | 'TokenNameConflict'
  | 'Missing'
  | 'TokenLocationConflict'
  | 'DestinationMissing'
  | 'DuplicateToken'
  | 'InvalidName'
>();

expectTypeOf<Reason<TokenConsumerRenameFailure>>().toEqualTypeOf<
  | 'TokenNameConflict'
  | 'Missing'
  | 'TokenLocationConflict'
  | 'StaleSource'
  | 'DestinationMissing'
  | 'InvalidName'
>();

expectTypeOf<Reason<Failure<TokenSetWriteResult>>>().toEqualTypeOf<
  'TokenNameConflict' | 'TokenSetNameConflict' | 'InvalidName' | 'Missing'
>();
expectTypeOf<Reason<Failure<ThemeGroupRecordWriteResult>>>().toEqualTypeOf<
  'ThemeGroupNameConflict' | 'InvalidName' | 'Missing'
>();
expectTypeOf<Reason<Failure<ThemeRecordWriteResult>>>().toEqualTypeOf<
  'ThemeNameConflict' | 'InvalidName' | 'Missing'
>();

// Per-operation contracts remain narrower than their aggregate aliases.
expectTypeOf<Reason<Failure<TokenSetCreateResult>>>().toEqualTypeOf<
  'TokenNameConflict' | 'TokenSetNameConflict' | 'InvalidName'
>();
expectTypeOf<Reason<Failure<TokenSetUpdateResult>>>().toEqualTypeOf<
  'TokenSetNameConflict' | 'InvalidName' | 'Missing'
>();
expectTypeOf<Reason<Failure<ThemeGroupRecordCreateResult>>>().toEqualTypeOf<
  'ThemeGroupNameConflict' | 'InvalidName'
>();
expectTypeOf<Reason<Failure<ThemeGroupRecordUpdateResult>>>().toEqualTypeOf<
  'ThemeGroupNameConflict' | 'InvalidName' | 'Missing'
>();
expectTypeOf<Reason<Failure<ThemeRecordCreateResult>>>().toEqualTypeOf<
  'ThemeNameConflict' | 'InvalidName'
>();
expectTypeOf<Reason<Failure<ThemeRecordUpdateResult>>>().toEqualTypeOf<
  'ThemeNameConflict' | 'InvalidName' | 'Missing'
>();
expectTypeOf<Reason<Failure<TokenWriteResult>>>().toEqualTypeOf<
  | 'TokenNameConflict'
  | 'InvalidName'
  | 'TokenLocationConflict'
  | 'StaleSource'
  | 'DestinationMissing'
>();
expectTypeOf<Reason<Failure<TokenRenameResult>>>().toEqualTypeOf<
  'TokenNameConflict' | 'InvalidName' | 'Missing' | 'TokenLocationConflict' | 'StaleSource'
>();
expectTypeOf<TokenRemoveResult['kind']>().toEqualTypeOf<
  'Found' | 'Missing' | 'TokenLocationConflict'
>();

expectTypeOf<TokenConsumerApplyInvariantFailure['stage']>().toEqualTypeOf<
  'TokenWrite' | 'TokenRename' | 'NodeWrite'
>();
expectTypeOf<TokenDataValidationFailure['reason']>().toEqualTypeOf<
  'EmptyIdentity' | 'MalformedUtf16' | 'IdentityMismatch' | 'InvalidRelation' | 'DuplicateReference'
>();
expectTypeOf<TokenSetPreparationFailure['reason']>().toEqualTypeOf<
  'TokenPathMissing' | 'IdentityAlreadyLive' | 'PreparedImportTokenInvalid'
>();
expectTypeOf<
  PersistedTokenDecodeFailure['reason']
>().toEqualTypeOf<'InvalidPersistedToken'>();
