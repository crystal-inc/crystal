import { describe, expect, it } from 'vitest';
import { LiveCheckpointApplicationSchema, RunOutcomeSchema } from './events';

const digest = `sha256:${'a'.repeat(64)}`;
const application = {
  applicationId: 'application-1',
  runId: 'run-1',
  branchId: 'branch-1',
  checkpointId: 'checkpoint-1',
  checkpointHash: digest,
  documentId: 'document-1',
  logicalPageId: 'page-1',
  serverSequence: 12,
  stateHash: digest,
  rootIds: ['root-1'],
};
const outcome = {
  schemaVersion: 1,
  outcomeId: 'outcome-1',
  runId: 'run-1',
  attemptId: 'attempt-1',
  resultIds: ['application-1'],
  candidateIds: [],
  conflictIds: [],
  diagnosticIds: [],
  humanReviewRequirementIds: [],
  recoveryOptions: [],
  auditEventIds: ['audit-1'],
  resumeCommand: null,
  emittedAt: '2026-09-19T00:00:00.000Z',
  outcomeHash: digest,
  code: 'LIVE_APPLIED',
  canonicalVersionTruth: { kind: 'LIVE_APPLIED', application },
  derivedCanonicalVersionChanged: true,
  payload: {
    kind: 'LIVE_APPLICATION',
    completion: 'partial',
    stopReason: 'failed',
  },
};

describe('live application truth', () => {
  it('retains persisted layers after interrupted generation without claiming full verification', () => {
    expect(RunOutcomeSchema.parse(outcome)).toMatchObject({
      code: 'LIVE_APPLIED',
      derivedCanonicalVersionChanged: true,
      payload: { completion: 'partial', stopReason: 'failed' },
    });
    expect(
      RunOutcomeSchema.parse({
        ...outcome,
        payload: {
          ...outcome.payload,
          completion: 'unverified',
          stopReason: 'completed',
        },
      }),
    ).toBeDefined();
  });
  it('rejects receiptless, foreign-run and unchanged-document claims', () => {
    expect(() =>
      RunOutcomeSchema.parse({
        ...outcome,
        canonicalVersionTruth: { kind: 'LIVE_APPLIED' },
      }),
    ).toThrow();
    expect(() =>
      RunOutcomeSchema.parse({
        ...outcome,
        canonicalVersionTruth: {
          kind: 'LIVE_APPLIED',
          application: { ...application, runId: 'other-run' },
        },
      }),
    ).toThrow();
    expect(() =>
      RunOutcomeSchema.parse({
        ...outcome,
        derivedCanonicalVersionChanged: false,
      }),
    ).toThrow();
  });
  it('cannot call a failed or cancelled design complete', () => {
    for (const stopReason of ['failed', 'cancelled']) {
      expect(() =>
        RunOutcomeSchema.parse({
          ...outcome,
          payload: { ...outcome.payload, completion: 'complete', stopReason },
        }),
      ).toThrow();
    }
  });
  it('requires a concrete document head and layers in a closed receipt', () => {
    expect(() =>
      LiveCheckpointApplicationSchema.parse({
        ...application,
        stateHash: 'unknown',
      }),
    ).toThrow();
    expect(() =>
      LiveCheckpointApplicationSchema.parse({
        ...application,
        serverSequence: -1,
      }),
    ).toThrow();
    expect(() =>
      LiveCheckpointApplicationSchema.parse({ ...application, rootIds: [] }),
    ).toThrow();
    expect(() =>
      LiveCheckpointApplicationSchema.parse({ ...application, verified: true }),
    ).toThrow();
  });
});

it('carries measured requirements and scoped visual inspection for the exact saved checkpoint', () => {
  const verification = {
    checkpointHash: digest,
    requirements: { measured: 16, satisfied: 16, unverified: 0, missing: [] },
    visual: { required: 3, inspected: 3, unavailableReasons: [] },
  };
  const verified = {
    ...outcome,
    payload: {
      kind: 'LIVE_APPLICATION',
      completion: 'complete',
      stopReason: 'completed',
      verification,
    },
  };
  expect(RunOutcomeSchema.parse(verified)).toMatchObject({
    payload: { verification },
  });
  expect(() =>
    RunOutcomeSchema.parse({
      ...verified,
      payload: {
        ...verified.payload,
        verification: {
          ...verification,
          checkpointHash: `sha256:${'b'.repeat(64)}`,
        },
      },
    }),
  ).toThrow();
  expect(() =>
    RunOutcomeSchema.parse({
      ...verified,
      payload: {
        ...verified.payload,
        verification: {
          ...verification,
          visual: { required: 3, inspected: 4, unavailableReasons: [] },
        },
      },
    }),
  ).toThrow();
});
