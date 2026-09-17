import { hashCanonicalJsonValue, type CanonicalJsonValue } from '@repo/shared';

const MAX_EFFECTS = 10_000;
const MAX_CAUSAL_TRANSACTIONS = 256;
const MAX_ID_LENGTH = 512;
const SHA256 = /^sha256:[0-9a-f]{64}$/;

export interface CausalInverseArtifactRefV1 {
  readonly artifactId: string;
  readonly artifactHash: string;
}

export interface CausalInverseOriginalEffectV1 {
  readonly effectId: string;
  readonly targetKind: 'ENTITY' | 'PROPERTY' | 'RESOURCE_EDGE';
  readonly targetId: string;
  readonly baseValueHash: string | null;
  readonly committedValueHash: string | null;
  readonly reversible: boolean;
  readonly tombstoneHash: string | null;
  readonly identityMappingHash: string | null;
}

export interface CausalInverseHeadObservationV1 {
  readonly effectId: string;
  readonly currentValueHash: string | null;
  readonly lastWriterKind:
    | 'ORIGINAL_TRANSACTION'
    | 'HUMAN'
    | 'AGENT'
    | 'UNKNOWN';
  readonly lastWriterTransactionId: string | null;
  readonly causalTransactionIds: readonly string[];
  readonly tombstoneHash: string | null;
  readonly identityMappingHash: string | null;
}

export interface CausalInverseSourceOperationV1 {
  readonly effectId: string;
  readonly fromValueHash: string | null;
  readonly toValueHash: string | null;
  readonly tombstoneHash: string | null;
  readonly identityMappingHash: string | null;
  readonly operationArtifactRef: CausalInverseArtifactRefV1;
  /** Canonical body loaded from the owner-scoped source inverse artifact. */
  readonly operation: CanonicalJsonValue;
}

export interface CausalInverseSourceArtifactBodyV1 {
  readonly schemaVersion: 1;
  readonly artifactId: string;
  readonly originalTransactionId: string;
  readonly operations: readonly CausalInverseSourceOperationV1[];
}

export interface CausalInverseSourceArtifactV1 extends CausalInverseSourceArtifactBodyV1 {
  readonly artifactHash: string;
}

export interface MaterializedCausalInverseOperationV1 {
  readonly effectId: string;
  readonly fromValueHash: string | null;
  readonly toValueHash: string | null;
  readonly tombstoneHash: string | null;
  readonly identityMappingHash: string | null;
  readonly operationArtifactRef: CausalInverseArtifactRefV1;
}

export interface MaterializedCausalInverseArtifactV1 {
  readonly artifactId: string;
  readonly artifactHash: string;
  readonly sourceInverseArtifactId: string;
  readonly sourceInverseArtifactHash: string;
  readonly originalTransactionId: string;
  readonly originalTransactionHash: string;
  readonly baseHeadHash: string;
  readonly integrityReceiptId: string;
  readonly operations: readonly MaterializedCausalInverseOperationV1[];
}

export interface CausalInverseClassificationV1 {
  readonly affectedEffectIds: readonly string[];
  readonly alreadyReversedEffectIds: readonly string[];
  readonly preservedEffectIds: readonly string[];
  readonly conflictingEffectIds: readonly string[];
  readonly irreversibleEffectIds: readonly string[];
  readonly residualEffectIds: readonly string[];
}

export interface CausalInverseDerivationInputV1 {
  readonly original: Readonly<{
    transactionId: string;
    transactionHash: string;
    existingRollbackTransactionId: string | null;
    effects: readonly CausalInverseOriginalEffectV1[];
  }>;
  readonly currentHead: Readonly<{
    stateHash: string;
    observationReceiptId: string;
    observations: readonly CausalInverseHeadObservationV1[];
  }>;
  readonly sourceInverseArtifact: CausalInverseSourceArtifactV1;
  readonly derivedArtifactId: string;
  readonly integrityReceiptId: string;
}

export type CausalInverseDerivationResultV1 =
  | Readonly<{
      kind: 'DERIVED';
      artifact: MaterializedCausalInverseArtifactV1;
      classification: CausalInverseClassificationV1;
    }>
  | Readonly<{
      kind: 'CONFLICT';
      preservedEffectIds: readonly string[];
      conflictingEffectIds: readonly string[];
    }>
  | Readonly<{
      kind: 'IMPOSSIBLE';
      irreversibleEffectIds: readonly string[];
    }>
  | Readonly<{
      kind: 'INDETERMINATE';
      reconciliationId: string;
      reason:
        | 'AUTHORITATIVE_OBSERVATION_INCOMPLETE'
        | 'SOURCE_INVERSE_INTEGRITY_MISMATCH';
    }>
  | Readonly<{
      kind: 'ALREADY_REVERSED';
      rollbackTransactionId: string;
    }>;

export class CausalInverseContractError extends Error {
  readonly code = 'CAUSAL_INVERSE_CONTRACT_INVALID' as const;

  constructor(message: string) {
    super(message);
    this.name = 'CausalInverseContractError';
  }
}

function fail(message: string): never {
  throw new CausalInverseContractError(message);
}

function assertId(value: string | null, label: string): void {
  if (value !== null && (value.length === 0 || value.length > MAX_ID_LENGTH)) {
    fail(`${label} must be a bounded non-empty identity`);
  }
}

function assertDigest(value: string | null, label: string): void {
  if (value !== null && !SHA256.test(value)) {
    fail(`${label} must be a lowercase sha256 digest`);
  }
}

function assertUniqueBounded(
  values: readonly string[],
  label: string,
  maximum = MAX_EFFECTS,
): void {
  if (values.length > maximum || new Set(values).size !== values.length) {
    fail(`${label} must be unique and bounded`);
  }
  for (const value of values) assertId(value, label);
}

function sourceArtifactPreimage(
  input: CausalInverseSourceArtifactBodyV1,
): CanonicalJsonValue {
  return {
    schemaVersion: input.schemaVersion,
    artifactId: input.artifactId,
    originalTransactionId: input.originalTransactionId,
    operations: input.operations.map((operation) => ({
      effectId: operation.effectId,
      fromValueHash: operation.fromValueHash,
      toValueHash: operation.toValueHash,
      tombstoneHash: operation.tombstoneHash,
      identityMappingHash: operation.identityMappingHash,
      operationArtifactRef: {
        artifactId: operation.operationArtifactRef.artifactId,
        artifactHash: operation.operationArtifactRef.artifactHash,
      },
      operation: operation.operation,
    })),
  };
}

export function hashCausalInverseSourceArtifact(
  input: CausalInverseSourceArtifactBodyV1,
): string {
  return hashCanonicalJsonValue(sourceArtifactPreimage(input));
}

function immutableOperation(
  source: CausalInverseSourceOperationV1,
): MaterializedCausalInverseOperationV1 {
  return Object.freeze({
    effectId: source.effectId,
    fromValueHash: source.fromValueHash,
    toValueHash: source.toValueHash,
    tombstoneHash: source.tombstoneHash,
    identityMappingHash: source.identityMappingHash,
    operationArtifactRef: Object.freeze({ ...source.operationArtifactRef }),
  });
}

function indeterminate(
  input: CausalInverseDerivationInputV1,
  authority: 'SOURCE' | 'HEAD',
): Extract<CausalInverseDerivationResultV1, { kind: 'INDETERMINATE' }> {
  return Object.freeze({
    kind: 'INDETERMINATE',
    reconciliationId:
      authority === 'SOURCE'
        ? input.integrityReceiptId
        : input.currentHead.observationReceiptId,
    reason:
      authority === 'SOURCE'
        ? 'SOURCE_INVERSE_INTEGRITY_MISMATCH'
        : 'AUTHORITATIVE_OBSERVATION_INCOMPLETE',
  });
}

function validateContract(input: CausalInverseDerivationInputV1): void {
  assertId(input.original.transactionId, 'original.transactionId');
  assertDigest(input.original.transactionHash, 'original.transactionHash');
  assertId(
    input.original.existingRollbackTransactionId,
    'original.existingRollbackTransactionId',
  );
  assertDigest(input.currentHead.stateHash, 'currentHead.stateHash');
  assertId(
    input.currentHead.observationReceiptId,
    'currentHead.observationReceiptId',
  );
  assertId(input.derivedArtifactId, 'derivedArtifactId');
  assertId(input.integrityReceiptId, 'integrityReceiptId');
  assertId(
    input.sourceInverseArtifact.artifactId,
    'sourceInverseArtifact.artifactId',
  );
  assertDigest(
    input.sourceInverseArtifact.artifactHash,
    'sourceInverseArtifact.artifactHash',
  );

  const effectIds = input.original.effects.map(({ effectId }) => effectId);
  const observationIds = input.currentHead.observations.map(
    ({ effectId }) => effectId,
  );
  const operationIds = input.sourceInverseArtifact.operations.map(
    ({ effectId }) => effectId,
  );
  if (effectIds.length === 0) fail('original effects must not be empty');
  assertUniqueBounded(effectIds, 'original.effects');
  assertUniqueBounded(observationIds, 'currentHead.observations');
  assertUniqueBounded(operationIds, 'sourceInverseArtifact.operations');

  for (const effect of input.original.effects) {
    assertId(effect.targetId, `${effect.effectId}.targetId`);
    assertDigest(effect.baseValueHash, `${effect.effectId}.baseValueHash`);
    assertDigest(
      effect.committedValueHash,
      `${effect.effectId}.committedValueHash`,
    );
    assertDigest(effect.tombstoneHash, `${effect.effectId}.tombstoneHash`);
    assertDigest(
      effect.identityMappingHash,
      `${effect.effectId}.identityMappingHash`,
    );
    if (effect.baseValueHash === null && effect.committedValueHash === null) {
      fail(`${effect.effectId} has no before or committed value`);
    }
  }

  for (const observation of input.currentHead.observations) {
    assertDigest(
      observation.currentValueHash,
      `${observation.effectId}.currentValueHash`,
    );
    assertId(
      observation.lastWriterTransactionId,
      `${observation.effectId}.lastWriterTransactionId`,
    );
    assertDigest(
      observation.tombstoneHash,
      `${observation.effectId}.tombstoneHash`,
    );
    assertDigest(
      observation.identityMappingHash,
      `${observation.effectId}.identityMappingHash`,
    );
    assertUniqueBounded(
      observation.causalTransactionIds,
      `${observation.effectId}.causalTransactionIds`,
      MAX_CAUSAL_TRANSACTIONS,
    );
  }
}

function sourceIntegrityValid(input: CausalInverseDerivationInputV1): boolean {
  const source = input.sourceInverseArtifact;
  if (
    source.schemaVersion !== 1 ||
    source.originalTransactionId !== input.original.transactionId ||
    source.artifactHash !== hashCausalInverseSourceArtifact(source)
  ) {
    return false;
  }
  const effects = new Map(
    input.original.effects.map((effect) => [effect.effectId, effect]),
  );
  const expectedOperationIds = input.original.effects
    .filter(({ reversible }) => reversible)
    .map(({ effectId }) => effectId);
  if (
    source.operations.length !== expectedOperationIds.length ||
    source.operations.some(
      ({ effectId }) => !expectedOperationIds.includes(effectId),
    )
  ) {
    return false;
  }
  return source.operations.every((operation) => {
    const effect = effects.get(operation.effectId);
    return (
      effect?.reversible === true &&
      operation.fromValueHash === effect.committedValueHash &&
      operation.toValueHash === effect.baseValueHash &&
      operation.tombstoneHash === effect.tombstoneHash &&
      operation.identityMappingHash === effect.identityMappingHash &&
      SHA256.test(operation.operationArtifactRef.artifactHash) &&
      operation.operationArtifactRef.artifactHash ===
        hashCanonicalJsonValue(operation.operation)
    );
  });
}

/**
 * Materializes a hash-closed three-way inverse without mutating WorkspaceDoc.
 * The caller supplies authoritative base/result facts, the current live head,
 * and the content-addressed inverse captured by the original transaction.
 */
export function deriveCausalInverse(
  input: CausalInverseDerivationInputV1,
): CausalInverseDerivationResultV1 {
  validateContract(input);
  if (!sourceIntegrityValid(input)) return indeterminate(input, 'SOURCE');

  const observations = new Map(
    input.currentHead.observations.map((observation) => [
      observation.effectId,
      observation,
    ]),
  );
  if (
    observations.size !== input.original.effects.length ||
    input.original.effects.some(({ effectId }) => !observations.has(effectId))
  ) {
    return indeterminate(input, 'HEAD');
  }
  const operations = new Map(
    input.sourceInverseArtifact.operations.map((operation) => [
      operation.effectId,
      operation,
    ]),
  );
  const affected: string[] = [];
  const alreadyReversed: string[] = [];
  const preserved: string[] = [];
  const conflicting: string[] = [];
  const irreversible: string[] = [];
  const selected: MaterializedCausalInverseOperationV1[] = [];

  for (const effect of input.original.effects) {
    const observation = observations.get(effect.effectId)!;
    if (
      observation.lastWriterKind === 'UNKNOWN' ||
      observation.lastWriterTransactionId === null
    ) {
      return indeterminate(input, 'HEAD');
    }
    if (!effect.reversible) {
      irreversible.push(effect.effectId);
      continue;
    }
    if (observation.currentValueHash === effect.baseValueHash) {
      alreadyReversed.push(effect.effectId);
      continue;
    }
    const laterWriter =
      observation.lastWriterKind !== 'ORIGINAL_TRANSACTION' ||
      observation.lastWriterTransactionId !== input.original.transactionId;
    if (laterWriter) {
      if (observation.lastWriterKind === 'HUMAN') {
        preserved.push(effect.effectId);
      } else {
        conflicting.push(effect.effectId);
      }
      continue;
    }
    if (
      observation.currentValueHash !== effect.committedValueHash ||
      !observation.causalTransactionIds.includes(
        input.original.transactionId,
      ) ||
      observation.tombstoneHash !== effect.tombstoneHash ||
      observation.identityMappingHash !== effect.identityMappingHash
    ) {
      conflicting.push(effect.effectId);
      continue;
    }
    const operation = operations.get(effect.effectId);
    if (!operation) return indeterminate(input, 'SOURCE');
    affected.push(effect.effectId);
    selected.push(immutableOperation(operation));
  }

  if (affected.length === 0) {
    if (
      alreadyReversed.length === input.original.effects.length &&
      input.original.existingRollbackTransactionId !== null
    ) {
      return Object.freeze({
        kind: 'ALREADY_REVERSED',
        rollbackTransactionId: input.original.existingRollbackTransactionId,
      });
    }
    if (preserved.length > 0 || conflicting.length > 0) {
      return Object.freeze({
        kind: 'CONFLICT',
        preservedEffectIds: Object.freeze([...preserved]),
        conflictingEffectIds: Object.freeze([...conflicting]),
      });
    }
    if (irreversible.length > 0) {
      return Object.freeze({
        kind: 'IMPOSSIBLE',
        irreversibleEffectIds: Object.freeze([...irreversible]),
      });
    }
    return indeterminate(input, 'HEAD');
  }

  const residual = [...preserved, ...conflicting, ...irreversible];
  const artifactPreimage = {
    artifactId: input.derivedArtifactId,
    sourceInverseArtifactId: input.sourceInverseArtifact.artifactId,
    sourceInverseArtifactHash: input.sourceInverseArtifact.artifactHash,
    originalTransactionId: input.original.transactionId,
    originalTransactionHash: input.original.transactionHash,
    baseHeadHash: input.currentHead.stateHash,
    integrityReceiptId: input.integrityReceiptId,
    operations: selected,
  };
  const artifact = Object.freeze({
    ...artifactPreimage,
    artifactHash: hashCanonicalJsonValue(
      artifactPreimage as unknown as CanonicalJsonValue,
    ),
  });
  return Object.freeze({
    kind: 'DERIVED',
    artifact,
    classification: Object.freeze({
      affectedEffectIds: Object.freeze([...affected]),
      alreadyReversedEffectIds: Object.freeze([...alreadyReversed]),
      preservedEffectIds: Object.freeze([...preserved]),
      conflictingEffectIds: Object.freeze([...conflicting]),
      irreversibleEffectIds: Object.freeze([...irreversible]),
      residualEffectIds: Object.freeze(residual),
    }),
  });
}
