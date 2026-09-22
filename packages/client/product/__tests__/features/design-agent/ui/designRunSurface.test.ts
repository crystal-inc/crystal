import type {
  RollbackResultV1,
  RunOutcomeV1,
  RunStatusV1,
} from '@repo/api-contracts';
import { RunOutcomeSchema } from '@repo/api-contracts';
import { describe, expect, it } from 'vitest';
import { createDesignRunViewState } from '@/features/design-agent/runtime/designRunReducer';
import { projectDesignRunSurface } from '@/features/design-agent/ui/designRunSurface';
import { digest, snapshot } from '../_eventFixtures';

const STATUS_EXPECTATIONS = {
  CREATED: ['Created', 'Prepare the run'],
  AUTHORIZING: ['Authorizing', 'Check request permissions'],
  NORMALIZING_INTENT: ['Understanding request', 'Review normalized intent'],
  AWAITING_CLARIFICATION: ['Clarification needed', 'Answer clarification'],
  ACQUIRING_CONTEXT: ['Inspecting evidence', 'Review request evidence'],
  PLANNING: ['Planning', 'Review design direction'],
  GENERATING: ['Generating', 'Wait for a candidate'],
  COMPILING: ['Compiling', 'Wait for a semantic patch'],
  VALIDATING: ['Validating', 'Inspect validation details'],
  PREVIEWING: ['Preparing preview', 'Review the latest checkpoint'],
  AWAITING_SELECTION: ['Candidate selection', 'Select a candidate'],
  AWAITING_MANUAL_REVIEW: ['Manual review required', 'Review unknowns'],
  AWAITING_APPROVAL: ['Approval required', 'Review exact approval bindings'],
  PAUSE_REQUESTED: ['Pause requested', 'Wait for the pause receipt'],
  PAUSED: ['Paused', 'Resume the run'],
  REBASING: ['Rebasing', 'Review the rebased candidate'],
  CONFLICT: ['Conflict', 'Resolve the conflict'],
  READY_TO_COMMIT: ['Ready to commit', 'Wait for the commit permit'],
  COMMITTING: ['Committing', 'Wait for the authoritative receipt'],
  RECONCILING: ['Reconciling', 'Verify persistence'],
} satisfies Record<RunStatusV1, readonly [string, string]>;

const commonOutcome = {
  schemaVersion: 1 as const,
  outcomeId: 'outcome-1',
  runId: 'run-1',
  attemptId: 'attempt-1',
  resultIds: ['result-1'],
  candidateIds: [],
  conflictIds: [],
  diagnosticIds: [],
  humanReviewRequirementIds: [],
  recoveryOptions: [],
  auditEventIds: ['audit-1'],
  resumeCommand: null,
  emittedAt: '2026-08-31T12:00:00.000Z',
  outcomeHash: digest('8'),
};

function committedOutcome(): RunOutcomeV1 {
  const truth = {
    commitId: 'commit-1',
    versionId: 'version-8',
    persistenceReceiptId: 'receipt-1',
    contentHash: digest('7'),
    authoritativeCommitHash: digest('9'),
    receiptHash: digest('a'),
    patchHash: digest('b'),
    committedRevision: 'yjs-state:revision-8',
  };
  return {
    ...commonOutcome,
    code: 'COMMITTED',
    canonicalVersionTruth: truth,
    derivedCanonicalVersionChanged: true,
    payload: {
      kind: 'DESIGN_COMMIT',
      resultVersionId: truth.versionId,
      commitId: truth.commitId,
      transactionId: 'transaction-1',
      persistenceReceiptId: truth.persistenceReceiptId,
      authoritativeCommitHash: truth.authoritativeCommitHash,
    },
  };
}

function indeterminateOutcome(): RunOutcomeV1 {
  return {
    ...commonOutcome,
    code: 'INDETERMINATE',
    canonicalVersionTruth: {
      reconciliationReceiptIds: ['reconciliation-1'],
      lastCheckedAt: '2026-08-31T12:00:00.000Z',
    },
    derivedCanonicalVersionChanged: 'UNKNOWN',
    payload: {
      kind: 'CANONICAL_UNRESOLVED',
      reconciliationReceiptIds: ['reconciliation-1'],
    },
  };
}

const notStartedTruth = {
  kind: 'NOT_STARTED' as const,
  authoritativeNotStartedReceiptId: 'not-started-1',
  phase: 'PRE_CANONICAL_COMMIT' as const,
  knownCommitState: 'NOT_STARTED' as const,
  checkedAt: '2026-08-31T12:00:00.000Z',
};

function unchangedOutcome(
  outcome: Readonly<Record<string, unknown>>,
): RunOutcomeV1 {
  return RunOutcomeSchema.parse({ ...commonOutcome, ...outcome });
}

describe('projectDesignRunSurface', () => {
  it.each(Object.entries(STATUS_EXPECTATIONS))(
    'projects an exact non-generic surface for %s',
    (status, [stage, primaryAction]) => {
      const view = createDesignRunViewState(
        snapshot({ status: status as RunStatusV1 }),
      );

      expect(projectDesignRunSurface(view, 'UNKNOWN')).toMatchObject({
        stage,
        primaryAction,
      });
    },
  );

  it('shows fresh server presence stage and scope without advancing durable truth', () => {
    const view = createDesignRunViewState(snapshot({ status: 'PLANNING' }));

    const surface = projectDesignRunSurface(
      {
        ...view,
        activity: {
          fresh: true,
          connectionId: 'connection-1',
          presenceOrdinal: 3,
          observedRunSequence: 7,
          stage: 'GENERATING',
          scope: 'hero and pricing',
          emittedAt: '2026-08-31T12:00:01.000Z',
        },
      },
      'UNKNOWN',
    );

    expect(surface).toMatchObject({
      stage: 'Planning',
      activity: 'Generating · hero and pricing',
      activityFresh: true,
      canonicalTruth: 'Draft work — not canonical',
      checkpoint: 'No stable checkpoint yet',
    });
  });

  it.each([
    ['SYNCED', 'Committed and synced', 'Review canonical design'],
    [
      'SYNCING',
      'Commit persisted · syncing canonical document',
      'Wait for canonical synchronization',
    ],
    [
      'UNKNOWN',
      'Commit persisted · sync status unknown',
      'Verify canonical synchronization',
    ],
  ] as const)(
    'keeps a persisted commit authoritative when sync is %s',
    (syncStatus, canonicalTruth, primaryAction) => {
      const view = createDesignRunViewState(
        snapshot({ status: 'RECONCILING', outcome: committedOutcome() }),
      );

      expect(projectDesignRunSurface(view, syncStatus)).toMatchObject({
        terminal: 'Committed',
        canonicalTruth,
        primaryAction,
      });
    },
  );

  it('labels unresolved canonical persistence as unknown rather than failed', () => {
    const view = createDesignRunViewState(
      snapshot({ status: 'RECONCILING', outcome: indeterminateOutcome() }),
    );

    expect(projectDesignRunSurface(view, 'UNKNOWN')).toMatchObject({
      terminal: 'Persistence unknown · reconciling',
      primaryAction: 'Reconnect and reconcile',
      canonicalTruth: 'Canonical persistence unknown · reconciling',
    });
  });

  it.each<readonly [RunOutcomeV1, string]>([
    [
      unchangedOutcome({
        code: 'PREVIEW_READY',
        canonicalVersionTruth: notStartedTruth,
        derivedCanonicalVersionChanged: false,
        payload: { previewId: 'preview-1' },
      }),
      'Preview ready · canonical document unchanged',
    ],
    [
      unchangedOutcome({
        code: 'PARTIAL_VALID',
        canonicalVersionTruth: notStartedTruth,
        derivedCanonicalVersionChanged: false,
        payload: {
          retainedCandidateIds: ['candidate-1'],
          resumeCheckpointIds: ['checkpoint-1'],
        },
      }),
      'Partially valid · review retained candidates',
    ],
    [
      unchangedOutcome({
        code: 'REJECTED',
        canonicalVersionTruth: notStartedTruth,
        derivedCanonicalVersionChanged: false,
        payload: { rejectionReasonCode: 'POLICY_REJECTED' },
      }),
      'Rejected · canonical document unchanged',
    ],
    [
      unchangedOutcome({
        code: 'ABSTAINED',
        canonicalVersionTruth: notStartedTruth,
        derivedCanonicalVersionChanged: false,
        payload: {
          abstentionReasonCode: 'INSUFFICIENT_EVIDENCE',
          evidenceRefs: ['evidence-1'],
        },
      }),
      'Abstained · evidence was insufficient',
    ],
    [
      unchangedOutcome({
        code: 'CANCELLED_NO_COMMIT',
        canonicalVersionTruth: notStartedTruth,
        derivedCanonicalVersionChanged: false,
        payload: { cancellationReceiptId: 'cancel-1' },
      }),
      'Cancelled before canonical commit',
    ],
    [
      unchangedOutcome({
        code: 'CONFLICT_OPEN',
        canonicalVersionTruth: notStartedTruth,
        derivedCanonicalVersionChanged: false,
        conflictIds: ['conflict-1'],
        payload: { conflictWorkspaceId: 'conflict-workspace-1' },
      }),
      'Conflict remains open',
    ],
    [
      unchangedOutcome({
        code: 'BLOCKED',
        canonicalVersionTruth: notStartedTruth,
        derivedCanonicalVersionChanged: false,
        diagnosticIds: ['diagnostic-1'],
        payload: { blockerIds: ['blocker-1'] },
      }),
      'Blocked · inspect named blockers',
    ],
    [
      unchangedOutcome({
        code: 'FAILED_NO_COMMIT',
        canonicalVersionTruth: notStartedTruth,
        derivedCanonicalVersionChanged: false,
        diagnosticIds: ['diagnostic-1'],
        payload: { failureReceiptIds: ['failure-1'] },
      }),
      'Failed before canonical commit',
    ],
    [
      unchangedOutcome({
        code: 'NEEDS_CONTEXT',
        canonicalVersionTruth: notStartedTruth,
        derivedCanonicalVersionChanged: false,
        payload: {
          reasonCode: 'NEEDS_CONTEXT',
          missingRequirementIds: ['requirement-1'],
          questionIds: ['question-1'],
        },
      }),
      'More context required',
    ],
  ])('keeps terminal outcome truth distinct for %s', (outcome, terminal) => {
    const view = createDesignRunViewState(
      snapshot({ status: 'RECONCILING', outcome }),
    );

    expect(projectDesignRunSurface(view, 'UNKNOWN').terminal).toBe(terminal);
  });

  it('offers a new run after cancellation before commit', () => {
    const outcome = unchangedOutcome({
      code: 'CANCELLED_NO_COMMIT',
      canonicalVersionTruth: notStartedTruth,
      derivedCanonicalVersionChanged: false,
      payload: { cancellationReceiptId: 'cancel-1' },
    });
    const view = createDesignRunViewState(
      snapshot({ status: 'RECONCILING', outcome }),
    );

    expect(projectDesignRunSurface(view, 'UNKNOWN').primaryAction).toBe(
      'Start a new run',
    );
  });

  it('does not rewrite a persisted commit as cancelled after a later cancel request', () => {
    const base = createDesignRunViewState(
      snapshot({ status: 'RECONCILING', outcome: committedOutcome() }),
    );
    const view = {
      ...base,
      authoritativeCommit: {
        transactionId: 'transaction-1',
        commitId: 'commit-1',
        resultVersionId: 'version-8',
        canonicalDocumentVersion: 8,
        canonicalDocumentHash: digest('7'),
        persistenceReceiptId: 'receipt-1',
        authoritativeCommitEventId: 'event-commit-1',
        authoritativeCommitHash: digest('9'),
        receiptHash: digest('a'),
        patchHash: digest('b'),
        committedRevision: 'yjs-state:revision-8',
      },
      commands: [
        {
          sequence: 9,
          commandId: 'cancel-command-1',
          commandKind: 'CANCEL' as const,
          accepted: true,
          reason: null,
        },
      ],
    };

    expect(projectDesignRunSurface(view, 'SYNCING')).toMatchObject({
      terminal: 'Committed',
      canonicalTruth: 'Commit persisted · syncing canonical document',
    });
  });

  it('offers rollback review if cancellation is observed after canonical persistence', () => {
    const outcome = unchangedOutcome({
      code: 'CANCELLED_NO_COMMIT',
      canonicalVersionTruth: notStartedTruth,
      derivedCanonicalVersionChanged: false,
      payload: { cancellationReceiptId: 'cancel-1' },
    });
    const base = createDesignRunViewState(
      snapshot({ status: 'RECONCILING', outcome }),
    );
    const view = {
      ...base,
      authoritativeCommit: {
        transactionId: 'transaction-1',
        commitId: 'commit-1',
        resultVersionId: 'version-8',
        canonicalDocumentVersion: 8,
        canonicalDocumentHash: digest('7'),
        persistenceReceiptId: 'receipt-1',
        authoritativeCommitEventId: 'event-commit-1',
        authoritativeCommitHash: digest('9'),
        receiptHash: digest('a'),
        patchHash: digest('b'),
        committedRevision: 'yjs-state:revision-8',
      },
    };

    expect(projectDesignRunSurface(view, 'SYNCED')).toMatchObject({
      terminal: 'Commit persisted · cancellation arrived after commit',
      canonicalTruth: 'Committed and synced',
      primaryAction: 'Review rollback options',
    });
  });

  it('shows rollback review as pending before any result is known', () => {
    const view = createDesignRunViewState(
      snapshot({
        status: 'RECONCILING',
        rollback: {
          kind: 'PENDING',
          originalTransactionId: 'transaction-1',
          rollbackRunId: 'rollback-run-1',
          rollbackRequestId: 'rollback-request-1',
        },
      }),
    );

    expect(projectDesignRunSurface(view, 'UNKNOWN').rollback).toBe(
      'Rollback pending',
    );
  });

  it.each<readonly [RollbackResultV1, string]>([
    [
      {
        kind: 'COMMITTED',
        rollbackTransactionId: 'rollback-1',
        canonicalDocumentVersion: 9,
        canonicalDocumentHash: digest('1'),
      },
      'Rollback committed',
    ],
    [
      {
        kind: 'PARTIAL_COMPENSATION',
        compensationReceiptIds: ['compensation-1'],
        residualEffectIds: ['residual-1'],
        revertedEffectIds: ['reverted-1'],
        preservedHumanEditIds: [],
        unresolvedConflictIds: [],
        rollbackTransactionId: 'rollback-1',
        canonicalDocumentVersion: 9,
        canonicalDocumentHash: digest('1'),
      },
      'Rollback partially compensated · residual effects remain',
    ],
    [{ kind: 'CONFLICT', conflictId: 'conflict-1' }, 'Rollback conflict'],
    [
      { kind: 'IMPOSSIBLE', irreversibleEffectIds: ['effect-1'] },
      'Rollback impossible · irreversible effects remain',
    ],
    [
      { kind: 'INDETERMINATE', reconciliationId: 'reconciliation-1' },
      'Rollback result indeterminate · reconciling',
    ],
    [
      { kind: 'ALREADY_REVERSED', rollbackTransactionId: 'rollback-1' },
      'Already reversed',
    ],
    [{ kind: 'DENIED', reason: 'Authority expired' }, 'Rollback denied'],
  ])('keeps rollback truth distinct for %s', (result, rollbackTruth) => {
    const view = createDesignRunViewState(
      snapshot({
        status: 'RECONCILING',
        rollback: {
          kind: 'RESULT',
          originalTransactionId: 'transaction-1',
          rollbackRunId: 'rollback-run-1',
          result,
        },
      }),
    );

    expect(projectDesignRunSurface(view, 'UNKNOWN').rollback).toBe(
      rollbackTruth,
    );
  });
});
