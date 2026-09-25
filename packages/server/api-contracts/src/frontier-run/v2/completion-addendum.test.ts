import { describe, expect, it } from 'vitest';
import {
  ActiveCheckpointSchema,
  CommandReceiptSchema,
  CompleteEvidenceUploadInputSchema,
  ImplementationCoverageRegistrationSchema,
  PrepareEvidenceUploadInputSchema,
  ReadRunArtifactInputSchema,
  ReadStartPolicyInputSchema,
  RecoveryOptionSchema,
  RequestEvidenceRefSchema,
  ReviewArtifactRefsSchema,
  RollbackResultSchema,
  RunArtifactBytesSchema,
  RunStartPolicySchema,
  SemanticCheckpointManifestSchema,
  frontierRunContractV2,
} from './index';

const id = (name = 'id') => `${name}-0001`;
const hash = (digit = 'a') => `sha256:${digit.repeat(64)}`;

describe('completion addendum — evidence carries document authority', () => {
  const upload = () => ({
    schemaVersion: 1 as const,
    requestId: id('request'),
    workspaceId: id('workspace'),
    documentId: id('document'),
    claimedSha256: hash('a'),
    mediaType: 'image/png',
    byteLength: 1_024,
    displayName: 'reference.png',
    intendedUse: { kind: 'INPUT_CONTEXT' as const },
  });

  it('accepts a prepare input bound to a document', () => {
    expect(PrepareEvidenceUploadInputSchema.parse(upload()).documentId).toBe(
      id('document'),
    );
  });

  it('rejects a prepare input without a document', () => {
    const { documentId: _documentId, ...withoutDocument } = upload();
    expect(() =>
      PrepareEvidenceUploadInputSchema.parse(withoutDocument),
    ).toThrow();
  });

  it('rejects a prepare input that asserts tenant authority', () => {
    expect(() =>
      PrepareEvidenceUploadInputSchema.parse({
        ...upload(),
        tenantId: id('tenant'),
      }),
    ).toThrow();
  });

  it('binds completion to the same document', () => {
    const completion = {
      schemaVersion: 1 as const,
      grantId: id('grant'),
      requestId: id('request'),
      workspaceId: id('workspace'),
      documentId: id('document'),
    };
    expect(CompleteEvidenceUploadInputSchema.parse(completion).documentId).toBe(
      id('document'),
    );
    const { documentId: _documentId, ...withoutDocument } = completion;
    expect(() =>
      CompleteEvidenceUploadInputSchema.parse(withoutDocument),
    ).toThrow();
  });

  it('scopes an evidence reference by document without exposing a tenant', () => {
    const reference = {
      schemaVersion: 1 as const,
      evidenceId: id('evidence'),
      ownerScope: {
        requestId: id('request'),
        workspaceId: id('workspace'),
        documentId: id('document'),
      },
      sha256: hash('a'),
      mediaType: 'image/png',
      byteLength: 1_024,
      displayName: 'reference.png',
      intendedUse: { kind: 'INPUT_CONTEXT' as const },
      policyBinding: { policyVersion: 4, policyHash: hash('b') },
      artifact: {
        artifactId: id('artifact'),
        artifactVersion: 1 as const,
        contentHash: hash('a'),
      },
    };
    expect(
      RequestEvidenceRefSchema.parse(reference).ownerScope.documentId,
    ).toBe(id('document'));
    expect(() =>
      RequestEvidenceRefSchema.parse({
        ...reference,
        ownerScope: { ...reference.ownerScope, tenantId: id('tenant') },
      }),
    ).toThrow();
  });
});

describe('completion addendum — recovery vocabulary is shared and closed', () => {
  it('publishes exactly the nine shared recovery options', () => {
    expect(RecoveryOptionSchema.options).toEqual([
      'RETRY_NEW_RUN',
      'RESUME_NEW_BRANCH',
      'PROVIDE_CONTEXT',
      'SELECT_CANDIDATE',
      'REVIEW',
      'APPROVE',
      'RESOLVE_CONFLICT',
      'REQUEST_ROLLBACK',
      'RECONNECT',
    ]);
  });

  it('rejects a producer-local recovery string', () => {
    expect(() =>
      RecoveryOptionSchema.parse('RECONCILE_CANONICAL_RECEIPT'),
    ).toThrow();
  });
});

describe('completion addendum — checkpoints publish their expectations', () => {
  const manifest = () => ({
    schemaVersion: 1 as const,
    runId: id('run'),
    checkpointId: id('checkpoint'),
    checkpointHash: hash('f'),
    candidateId: id('candidate'),
    candidateHash: hash('0'),
    branchId: id('branch'),
    artifactId: id('artifact'),
    artifactHash: hash('9'),
    placementHash: hash('7'),
    rendererCapabilityId: 'render-core/metal@1',
    rootIds: [id('root')],
    dependencyHashes: [],
    validationHash: hash('8'),
    fences: {
      runEpoch: 2,
      intentRevision: 3,
      intentRevisionId: id('intent-revision'),
      intentHash: hash('d'),
      cancelEpoch: 1,
      baseDocumentVersion: 8,
      baseDocumentHash: hash('c'),
      contextProfileHash: hash('e'),
      policyVersion: 4,
      policyHash: hash('b'),
      branchVersion: 7,
      leaseGeneration: 5,
      checkpointHash: hash('f'),
      candidateId: id('candidate'),
      candidateHash: hash('0'),
      evaluationId: null,
      evaluationHash: null,
      approvalId: null,
      approvalHash: null,
      conflictId: null,
      conflictHash: null,
      authoritativeCommitId: null,
      authoritativeCommitHash: null,
      rollbackResultId: null,
      rollbackResultHash: null,
      outcomeId: null,
      outcomeHash: null,
    },
    createdAt: '2026-09-01T12:00:00.000Z',
  });

  it.each(['branchId', 'placementHash', 'rendererCapabilityId'] as const)(
    'requires %s on the manifest so recovery can recompute the checkpoint hash',
    (field) => {
      expect(
        SemanticCheckpointManifestSchema.parse(manifest())[field],
      ).toBeDefined();
      const incomplete = { ...manifest() };
      delete (incomplete as Record<string, unknown>)[field];
      expect(() =>
        SemanticCheckpointManifestSchema.parse(incomplete),
      ).toThrow();
    },
  );

  it('publishes the same expectations on the active checkpoint snapshot', () => {
    const active = {
      checkpointId: id('checkpoint'),
      checkpointHash: hash('f'),
      candidateId: id('candidate'),
      candidateHash: hash('0'),
      branchId: id('branch'),
      artifactId: id('artifact'),
      placementHash: hash('7'),
      rendererCapabilityId: 'render-core/metal@1',
    };
    expect(ActiveCheckpointSchema.parse(active).branchId).toBe(id('branch'));
    const { branchId: _branchId, ...withoutBranch } = active;
    expect(() => ActiveCheckpointSchema.parse(withoutBranch)).toThrow();
  });
});

describe('completion addendum — review artifact refs are immutable and nullable', () => {
  it('accepts a fully unknown review state', () => {
    const refs = ReviewArtifactRefsSchema.parse({
      schemaVersion: 1,
      directionsRef: null,
      semanticDiffRef: null,
      dependencyClosureRef: null,
      validationVectorRef: null,
      affectedScopeRef: null,
      provenanceRef: null,
      budgetRef: null,
    });
    expect(refs.budgetRef).toBeNull();
  });

  it('rejects a ref without a content hash', () => {
    expect(() =>
      ReviewArtifactRefsSchema.parse({
        schemaVersion: 1,
        directionsRef: { artifactId: id('artifact'), schemaId: 'x' },
        semanticDiffRef: null,
        dependencyClosureRef: null,
        validationVectorRef: null,
        affectedScopeRef: null,
        provenanceRef: null,
        budgetRef: null,
      }),
    ).toThrow();
  });
});

describe('completion addendum — rollback publishes causal identities', () => {
  it('requires the causal classification sets and the committed transaction', () => {
    const partial = {
      kind: 'PARTIAL_COMPENSATION' as const,
      compensationReceiptIds: [id('compensation')],
      residualEffectIds: [id('residual')],
      revertedEffectIds: [id('reverted')],
      preservedHumanEditIds: [id('human-edit')],
      unresolvedConflictIds: [],
      rollbackTransactionId: id('rollback-transaction'),
      canonicalDocumentVersion: 12,
      canonicalDocumentHash: hash('3'),
    };
    expect(RollbackResultSchema.parse(partial)).toMatchObject({
      revertedEffectIds: [id('reverted')],
      rollbackTransactionId: id('rollback-transaction'),
    });
    const { revertedEffectIds: _reverted, ...withoutReverted } = partial;
    expect(() => RollbackResultSchema.parse(withoutReverted)).toThrow();
  });
});

describe('completion addendum — the contract publishes eleven operations', () => {
  it('exposes read-only policy, artifact and current intent preparation contracts', () => {
    expect(Object.keys(frontierRunContractV2).sort()).toEqual(
      [
        'acknowledge',
        'command',
        'completeCheckpointObservation',
        'completeEvidenceUpload',
        'events',
        'locateResumable',
        'prepareEvidenceUpload',
        'prepareSteer',
        'readCheckpoint',
        'readCheckpointObservations',
        'readRunArtifact',
        'readStartPolicy',
        'snapshot',
        'start',
      ].sort(),
    );
  });

  it('binds an artifact read to run, artifact and digest', () => {
    expect(
      ReadRunArtifactInputSchema.parse({
        schemaVersion: 1,
        runId: id('run'),
        artifactId: id('artifact'),
        artifactHash: hash('9'),
        checkpointId: null,
      }).checkpointId,
    ).toBeNull();
    expect(() =>
      ReadRunArtifactInputSchema.parse({
        schemaVersion: 1,
        runId: id('run'),
        artifactId: id('artifact'),
        checkpointId: null,
      }),
    ).toThrow();
  });

  it('returns digest-bound artifact bytes', () => {
    expect(
      RunArtifactBytesSchema.parse({
        schemaVersion: 1,
        artifactId: id('artifact'),
        artifactHash: hash('9'),
        schemaId: 'design-agent.review-directions.v1',
        mediaType: 'application/json',
        byteLength: 3,
        body: 'e30=',
      }).byteLength,
    ).toBe(3);
  });

  it('publishes hash-bound start policy without accepting client authority', () => {
    const policy = {
      schemaVersion: 1 as const,
      policyVersion: 4,
      policyHash: hash('b'),
      policyDefaultsHash: hash('5'),
      budget: {
        wallClockMs: 60_000,
        providerAttempts: 4,
        generatedCandidates: 3,
        outputBytes: 10_000_000,
      },
      autonomyOptions: ['SUGGEST', 'DRAFT'],
      latencyOptions: ['BALANCED'],
      diversityOptions: ['NONE', 'MEDIUM'],
      explanationOptions: ['BASIC'],
      maxEvidenceCount: 32,
    };
    expect(RunStartPolicySchema.parse(policy).policyDefaultsHash).toBe(
      hash('5'),
    );
    expect(() =>
      RunStartPolicySchema.parse({ ...policy, tenantId: id('tenant') }),
    ).toThrow();
    expect(
      ReadStartPolicyInputSchema.parse({
        schemaVersion: 1,
        workspaceId: id('workspace'),
        documentId: id('document'),
      }).documentId,
    ).toBe(id('document'));
  });
});

describe('completion addendum — coverage registration is a shared contract', () => {
  it('accepts an exact registration triple', () => {
    expect(
      ImplementationCoverageRegistrationSchema.parse({
        algorithmIds: ['alg2_rb_result_freeze'],
        implementationSymbol: 'apps/server/src/x.ts#createThing',
        testIds: ['coverage:rb:node:typed-result-freeze'],
      }).algorithmIds,
    ).toEqual(['alg2_rb_result_freeze']);
  });

  it('rejects an implementation symbol without an export name', () => {
    expect(() =>
      ImplementationCoverageRegistrationSchema.parse({
        algorithmIds: ['alg2_rb_result_freeze'],
        implementationSymbol: 'apps/server/src/x.ts',
        testIds: ['coverage:rb:node:typed-result-freeze'],
      }),
    ).toThrow();
  });
});

describe('completion addendum — a receipt reports the linked rollback run', () => {
  const receipt = () => ({
    schemaVersion: 1 as const,
    runId: id('run'),
    commandId: id('command'),
    accepted: true,
    eventId: id('event'),
    rejection: null,
    linkedRunId: id('rollback-run'),
    fences: {
      runEpoch: 2,
      intentRevision: 3,
      intentRevisionId: id('intent-revision'),
      intentHash: hash('d'),
      cancelEpoch: 1,
      baseDocumentVersion: 8,
      baseDocumentHash: hash('c'),
      contextProfileHash: hash('e'),
      policyVersion: 4,
      policyHash: hash('b'),
      branchVersion: 7,
      leaseGeneration: 5,
      checkpointHash: null,
      candidateId: null,
      candidateHash: null,
      evaluationId: null,
      evaluationHash: null,
      approvalId: null,
      approvalHash: null,
      conflictId: null,
      conflictHash: null,
      authoritativeCommitId: null,
      authoritativeCommitHash: null,
      rollbackResultId: null,
      rollbackResultHash: null,
      outcomeId: null,
      outcomeHash: null,
    },
  });

  it('carries the rollback run a post-terminal command created', () => {
    expect(CommandReceiptSchema.parse(receipt()).linkedRunId).toBe(
      id('rollback-run'),
    );
  });

  it('requires the field so an ordinary command states it created no run', () => {
    const { linkedRunId: _linkedRunId, ...withoutLink } = receipt();
    expect(() => CommandReceiptSchema.parse(withoutLink)).toThrow();
  });
});
