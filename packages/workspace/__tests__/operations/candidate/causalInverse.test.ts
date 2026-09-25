import { it } from '@fast-check/vitest';
import { hashCanonicalJsonValue, type CanonicalJsonValue } from '@repo/shared';
import fc from 'fast-check';
import { describe, expect } from 'vitest';
import {
  deriveCausalInverse,
  hashCausalInverseSourceArtifact,
  type CausalInverseDerivationInputV1,
  type CausalInverseSourceOperationV1,
} from '../../../src/operations/candidate/causalInverse';

const digest = (value: CanonicalJsonValue): string =>
  hashCanonicalJsonValue(value);

function sourceOperation(
  effectId: string,
  fromValueHash: string,
  toValueHash: string,
): CausalInverseSourceOperationV1 {
  const operation = {
    kind: 'restore-canonical-value',
    effectId,
    toValueHash,
  } as const;
  return {
    effectId,
    fromValueHash,
    toValueHash,
    tombstoneHash: null,
    identityMappingHash: null,
    operationArtifactRef: {
      artifactId: `inverse-operation-${effectId}`,
      artifactHash: digest(operation),
    },
    operation,
  };
}

function validInput(): CausalInverseDerivationInputV1 {
  const baseOne = digest({ value: 'base-1' });
  const committedOne = digest({ value: 'committed-1' });
  const baseTwo = digest({ value: 'base-2' });
  const committedTwo = digest({ value: 'committed-2' });
  const operations = [
    sourceOperation('effect-1', committedOne, baseOne),
    sourceOperation('effect-2', committedTwo, baseTwo),
  ];
  const source = {
    schemaVersion: 1 as const,
    artifactId: 'source-inverse-1',
    originalTransactionId: 'transaction-original',
    operations,
  };
  return {
    original: {
      transactionId: 'transaction-original',
      transactionHash: digest({ transaction: 'original' }),
      existingRollbackTransactionId: null,
      effects: [
        {
          effectId: 'effect-1',
          targetKind: 'PROPERTY',
          targetId: 'node-1:appearance',
          baseValueHash: baseOne,
          committedValueHash: committedOne,
          reversible: true,
          tombstoneHash: null,
          identityMappingHash: null,
        },
        {
          effectId: 'effect-2',
          targetKind: 'PROPERTY',
          targetId: 'node-2:appearance',
          baseValueHash: baseTwo,
          committedValueHash: committedTwo,
          reversible: true,
          tombstoneHash: null,
          identityMappingHash: null,
        },
      ],
    },
    currentHead: {
      stateHash: digest({ head: 'current' }),
      observationReceiptId: 'observation-receipt-1',
      observations: [
        {
          effectId: 'effect-1',
          currentValueHash: committedOne,
          lastWriterKind: 'ORIGINAL_TRANSACTION',
          lastWriterTransactionId: 'transaction-original',
          causalTransactionIds: ['transaction-original'],
          tombstoneHash: null,
          identityMappingHash: null,
        },
        {
          effectId: 'effect-2',
          currentValueHash: committedTwo,
          lastWriterKind: 'ORIGINAL_TRANSACTION',
          lastWriterTransactionId: 'transaction-original',
          causalTransactionIds: ['transaction-original'],
          tombstoneHash: null,
          identityMappingHash: null,
        },
      ],
    },
    sourceInverseArtifact: {
      ...source,
      artifactHash: hashCausalInverseSourceArtifact(source),
    },
    derivedArtifactId: 'causal-inverse-1',
    integrityReceiptId: 'inverse-integrity-1',
  };
}

describe('three-way causal inverse', () => {
  it.prop([fc.string({ minLength: 1, maxLength: 64 })], { numRuns: 100 })(
    'never emits an operation that removes a causally later human value',
    (humanValue) => {
      const input = validInput();
      const humanValueHash = digest({ humanValue });
      const observations = [...input.currentHead.observations];
      observations[1] = {
        ...input.currentHead.observations[1]!,
        currentValueHash: humanValueHash,
        lastWriterKind: 'HUMAN',
        lastWriterTransactionId: 'transaction-human-later',
        causalTransactionIds: [
          'transaction-original',
          'transaction-human-later',
        ],
      };

      const result = deriveCausalInverse({
        ...input,
        currentHead: { ...input.currentHead, observations },
      });

      expect(result.kind).toBe('DERIVED');
      if (result.kind !== 'DERIVED') return;
      expect(result.classification.affectedEffectIds).toEqual(['effect-1']);
      expect(result.classification.preservedEffectIds).toEqual(['effect-2']);
      expect(
        result.artifact.operations.map(({ effectId }) => effectId),
      ).toEqual(['effect-1']);
    },
  );

  it('materializes a hash-closed artifact only for still-attributable effects', () => {
    const input = validInput();

    const result = deriveCausalInverse(input);

    expect(result.kind).toBe('DERIVED');
    if (result.kind !== 'DERIVED') return;
    expect(result.classification).toMatchObject({
      affectedEffectIds: ['effect-1', 'effect-2'],
      preservedEffectIds: [],
      conflictingEffectIds: [],
      irreversibleEffectIds: [],
    });
    const { artifactHash, ...preimage } = result.artifact;
    expect(artifactHash).toBe(hashCanonicalJsonValue(preimage));
    for (const source of input.sourceInverseArtifact.operations) {
      expect(source.operationArtifactRef.artifactHash).toBe(
        hashCanonicalJsonValue(source.operation),
      );
    }
  });

  it('fails closed when an operation body does not match its content address', () => {
    const input = validInput();
    const operations = [...input.sourceInverseArtifact.operations];
    operations[0] = {
      ...input.sourceInverseArtifact.operations[0]!,
      operation: { kind: 'tampered' },
    };

    expect(
      deriveCausalInverse({
        ...input,
        sourceInverseArtifact: {
          ...input.sourceInverseArtifact,
          operations,
        },
      }),
    ).toEqual({
      kind: 'INDETERMINATE',
      reconciliationId: 'inverse-integrity-1',
      reason: 'SOURCE_INVERSE_INTEGRITY_MISMATCH',
    });
  });

  it('surfaces overlapping tombstone or identity changes as conflict', () => {
    const input = validInput();
    const observations = [...input.currentHead.observations];
    observations[0] = {
      ...input.currentHead.observations[0]!,
      tombstoneHash: digest({ tombstone: 'later' }),
    };

    const result = deriveCausalInverse({
      ...input,
      currentHead: { ...input.currentHead, observations },
    });

    expect(result.kind).toBe('DERIVED');
    if (result.kind !== 'DERIVED') return;
    expect(result.classification.conflictingEffectIds).toEqual(['effect-1']);
    expect(result.artifact.operations.map(({ effectId }) => effectId)).toEqual([
      'effect-2',
    ]);
  });

  it('distinguishes incomplete authority, impossibility, and replay', () => {
    const incomplete = validInput();
    expect(
      deriveCausalInverse({
        ...incomplete,
        currentHead: {
          ...incomplete.currentHead,
          observations: incomplete.currentHead.observations.slice(0, -1),
        },
      }),
    ).toEqual({
      kind: 'INDETERMINATE',
      reconciliationId: 'observation-receipt-1',
      reason: 'AUTHORITATIVE_OBSERVATION_INCOMPLETE',
    });

    const impossible = validInput();
    const impossibleSource = {
      schemaVersion: impossible.sourceInverseArtifact.schemaVersion,
      artifactId: impossible.sourceInverseArtifact.artifactId,
      originalTransactionId:
        impossible.sourceInverseArtifact.originalTransactionId,
      operations: [],
    } as const;
    expect(
      deriveCausalInverse({
        ...impossible,
        original: {
          ...impossible.original,
          effects: impossible.original.effects.map((effect) => ({
            ...effect,
            reversible: false,
          })),
        },
        sourceInverseArtifact: {
          ...impossibleSource,
          artifactHash: hashCausalInverseSourceArtifact(impossibleSource),
        },
      }),
    ).toEqual({
      kind: 'IMPOSSIBLE',
      irreversibleEffectIds: ['effect-1', 'effect-2'],
    });

    const replay = validInput();
    expect(
      deriveCausalInverse({
        ...replay,
        original: {
          ...replay.original,
          existingRollbackTransactionId: 'transaction-rollback-1',
        },
        currentHead: {
          ...replay.currentHead,
          observations: replay.currentHead.observations.map(
            (observation, index) => ({
              ...observation,
              currentValueHash: replay.original.effects[index]!.baseValueHash,
            }),
          ),
        },
      }),
    ).toEqual({
      kind: 'ALREADY_REVERSED',
      rollbackTransactionId: 'transaction-rollback-1',
    });
  });
});
