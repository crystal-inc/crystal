// The design-run session's test doubles: a fake gateway, an event stream that
// never delivers on its own, and the dependencies wiring them together.
import type {
  CommandReceiptV1,
  RunAcceptedV1,
  RunSnapshotV1,
  StartRunInputV1,
} from '@repo/api-contracts';
import { vi } from 'vitest';
import type { DesignRunGatewayV2 } from '../../../src/features/design-agent/transport/designRunGateway';
import type {
  DesignRunDependenciesV2,
  DesignRunEventStreamFactoryV2,
} from '../../../src/features/design-agent/runtime/designRunDependencies';
import type {
  DesignRunConnectionStatusV2,
  DesignRunEventStreamOptionsV2,
} from '../../../src/features/design-agent/transport/eventStream';
import { createDesignRunViewState } from '../../../src/features/design-agent/runtime/designRunReducer';
import { digest, fences, snapshot } from './_eventFixtures';

export function commandSnapshot(): RunSnapshotV1 {
  return snapshot({
    status: 'AWAITING_APPROVAL',
    fences: fences({
      branchVersion: 4,
      leaseGeneration: 3,
      checkpointHash: digest('5'),
      candidateId: 'candidate-1',
      candidateHash: digest('6'),
      evaluationId: 'evaluation-1',
      evaluationHash: digest('7'),
      approvalId: 'approval-1',
      approvalHash: digest('8'),
      conflictId: 'conflict-1',
      conflictHash: digest('9'),
      authoritativeCommitId: 'commit-1',
      authoritativeCommitHash: digest('a'),
    }),
    snapshotSequence: 4,
    durableEventHeadSequence: 4,
    durableEventHeadHash: digest('4'),
    acknowledgedSequence: 4,
    lastCheckpointSequence: 2,
    commitSequence: 3,
    activeCheckpoint: {
      checkpointId: 'checkpoint-1',
      checkpointHash: digest('5'),
      candidateId: 'candidate-1',
      candidateHash: digest('6'),
      branchId: 'branch-1',
      artifactId: 'artifact-1',
      placementHash: digest('a'),
      rendererCapabilityId: 'native-scene-v4',
    },
    candidateIds: ['candidate-1'],
    pendingInteraction: {
      kind: 'APPROVAL',
      approvalId: 'approval-1',
      approvalHash: digest('8'),
      evaluationId: 'evaluation-1',
      evaluationHash: digest('7'),
      transactionHash: digest('b'),
      expiresAt: '2026-08-31T13:00:00.000Z',
    },
    authoritativeCommit: {
      transactionId: 'transaction-previous',
      commitId: 'commit-1',
      resultVersionId: 'version-1',
      canonicalDocumentVersion: 8,
      canonicalDocumentHash: digest('c'),
      persistenceReceiptId: 'receipt-1',
      authoritativeCommitEventId: 'event-commit-1',
      authoritativeCommitHash: digest('a'),
      receiptHash: digest('d'),
      patchHash: digest('e'),
      committedRevision: 'yjs-state:revision-8',
    },
  });
}

export function accepted(
  nextSnapshot: RunSnapshotV1 = snapshot(),
): RunAcceptedV1 {
  return {
    schemaVersion: 1,
    requestId: nextSnapshot.requestId,
    runId: nextSnapshot.runId,
    acceptedAt: '2026-08-31T12:00:00.000Z',
    snapshot: nextSnapshot,
  };
}

export function request(): StartRunInputV1 {
  return {
    requestId: 'request-1',
    workspaceId: 'workspace-1',
    documentId: 'document-1',
  } as StartRunInputV1;
}

export function gateway(
  override: Partial<DesignRunGatewayV2> = {},
): DesignRunGatewayV2 {
  return {
    prepareEvidenceUpload: vi.fn(),
    completeEvidenceUpload: vi.fn(),
    locateResumable: vi.fn(async () => ({ kind: 'NONE', schemaVersion: 1 })),
    start: vi.fn(async () => accepted()),
    command: vi.fn(
      async (input): Promise<CommandReceiptV1> => ({
        schemaVersion: 1,
        runId: input.runId,
        commandId: input.command.commandId,
        accepted: true,
        eventId: `event-${input.command.commandId}`,
        rejection: null,
        linkedRunId: null,
        fences:
          input.command.kind === 'STEER' ? fences() : commandSnapshot().fences,
      }),
    ),
    snapshot: vi.fn(async () => snapshot()),
    acknowledge: vi.fn(),
    readCheckpoint: vi.fn(),
    events: vi.fn(),
    ...override,
  } as DesignRunGatewayV2;
}

export function fakeStreamFactory(): Readonly<{
  factory: DesignRunEventStreamFactoryV2;
  options: DesignRunEventStreamOptionsV2[];
  aborts: ReturnType<typeof vi.fn>;
}> {
  const options: DesignRunEventStreamOptionsV2[] = [];
  const aborts = vi.fn();
  return {
    options,
    aborts,
    factory: (input) => {
      options.push(input);
      let status: DesignRunConnectionStatusV2 = 'CONNECTING';
      return {
        run: (signal) =>
          new Promise<void>((resolve) => {
            signal.addEventListener(
              'abort',
              () => {
                aborts(signal.reason);
                status = 'CLOSED';
                resolve();
              },
              { once: true },
            );
          }),
        getViewState: () => createDesignRunViewState(input.initialSnapshot),
        getCursors: () => ({
          lastSeenRunSequence: input.initialSnapshot.snapshotSequence,
          lastAcknowledgedRunSequence:
            input.initialSnapshot.acknowledgedSequence,
          lastPresenceOrdinalByConnection: {},
          lastAppliedCheckpoint:
            input.initialSnapshot.activeCheckpoint === null
              ? null
              : {
                  checkpointId:
                    input.initialSnapshot.activeCheckpoint.checkpointId,
                  checkpointHash:
                    input.initialSnapshot.activeCheckpoint.checkpointHash,
                  sequence: input.initialSnapshot.lastCheckpointSequence ?? 0,
                },
          serverAcknowledgedSequence:
            input.initialSnapshot.acknowledgedSequence,
          eventHeadHash: input.initialSnapshot.durableEventHeadHash,
        }),
        getConnectionStatus: () => status,
      };
    },
  };
}

export function dependencies(
  transport: DesignRunGatewayV2,
  stream: ReturnType<typeof fakeStreamFactory>,
): DesignRunDependenciesV2 {
  let command = 0;
  return {
    gateway: transport,
    createEventStream: stream.factory,
    createConnectionId: () => 'connection-1',
    createCommandId: () => `command-${++command}`,
    createSteeredIntentIdentity: async () => ({
      intentRevisionId: 'intent-2',
      intentHash: digest('d'),
    }),
    resolveApprovalGrantId: () => 'grant-1',
    projection: {
      applyReplayableEvent: vi.fn(async () => undefined),
      reconcileSnapshot: vi.fn(async () => undefined),
      reprojectLastGood: vi.fn(async () => undefined),
      releaseViews: vi.fn(),
    },
  };
}
