import {
  RUN_COMMAND_KINDS,
  type CommandReceiptV1,
  type RunAcceptedV1,
  type RunCommandKindV1,
  type RunSnapshotV1,
  type StartRunInputV1,
  type ResumableRunLocatorResultV1,
} from '@repo/api-contracts';
import { describe, expect, it, vi } from 'vitest';
import type { DesignRunGatewayV2 } from '../../../src/features/design-agent/designRunGateway';
import type {
  DesignRunDependenciesV2,
  DesignRunEventStreamFactoryV2,
} from '../../../src/features/design-agent/designRunDependencies';
import {
  DesignRunCommandDispatchError,
  createDesignRunSessionRegistry,
  type DesignRunCommandIntentV2,
} from '../../../src/features/design-agent/designRunSession';
import {
  createDesignRunEventStream,
  type DesignRunConnectionStatusV2,
  type DesignRunEventStreamOptionsV2,
} from '../../../src/features/design-agent/eventStream';
import { createDesignRunViewState } from '../../../src/features/design-agent/designRunReducer';
import { digest, fences, snapshot, terminalEvent } from './_eventFixtures';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

function commandSnapshot(): RunSnapshotV1 {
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

function accepted(nextSnapshot: RunSnapshotV1 = snapshot()): RunAcceptedV1 {
  return {
    schemaVersion: 1,
    requestId: nextSnapshot.requestId,
    runId: nextSnapshot.runId,
    acceptedAt: '2026-08-31T12:00:00.000Z',
    snapshot: nextSnapshot,
  };
}

function request(): StartRunInputV1 {
  return {
    requestId: 'request-1',
    workspaceId: 'workspace-1',
    documentId: 'document-1',
  } as StartRunInputV1;
}

function gateway(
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

function fakeStreamFactory(): Readonly<{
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

function dependencies(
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

describe('DesignRunSessionV2 lifecycle', () => {
  it('installs CONNECTING synchronously, starts once, and attaches many subscribers', async () => {
    const pending = deferred<RunAcceptedV1>();
    const transport = gateway({ start: vi.fn(() => pending.promise) });
    const streams = fakeStreamFactory();
    const registry = createDesignRunSessionRegistry(
      dependencies(transport, streams),
    );
    const first = registry.forDocument({
      workspaceId: 'workspace-1',
      documentId: 'document-1',
    });
    const second = registry.forDocument({
      workspaceId: 'workspace-1',
      documentId: 'document-1',
    });

    expect(first).toBe(second);
    const startOne = first.start(request());
    const startTwo = second.start(request());
    expect(first.getState()).toMatchObject({
      phase: 'CONNECTING',
      requestId: 'request-1',
      runId: null,
    });
    expect(transport.start).toHaveBeenCalledOnce();

    pending.resolve(accepted());
    await Promise.all([startOne, startTwo]);
    expect(first.getState()).toMatchObject({
      phase: 'ACTIVE',
      runId: 'run-1',
    });
    expect(streams.options).toHaveLength(1);
    await first.disposeApplication();
  });

  it('restores the authenticated locator record without calling start or trusting local storage', async () => {
    const restored = commandSnapshot();
    const transport = gateway({
      locateResumable: vi.fn(async () => ({
        kind: 'FOUND' as const,
        schemaVersion: 1 as const,
        record: {
          kind: 'ACTIVE' as const,
          runId: restored.runId,
          requestId: restored.requestId,
          workspaceId: restored.workspaceId,
          documentId: restored.documentId,
          snapshot: restored,
          durableEventHeadSequence: restored.durableEventHeadSequence,
          durableEventHeadHash: restored.durableEventHeadHash,
          acknowledgedSequence: restored.acknowledgedSequence,
          authoritativeCommit: restored.authoritativeCommit,
          retainedFrom: '2026-08-31T12:00:00.000Z',
          retentionExpiresAt: '2026-09-01T12:00:00.000Z',
          actionableReasons: [],
        },
      })),
    });
    const streams = fakeStreamFactory();
    const session = createDesignRunSessionRegistry(
      dependencies(transport, streams),
    ).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });

    await session.restore();

    expect(transport.locateResumable).toHaveBeenCalledWith(
      {
        schemaVersion: 1,
        workspaceId: 'workspace-1',
        documentId: 'document-1',
      },
      expect.any(AbortSignal),
    );
    expect(transport.start).not.toHaveBeenCalled();
    expect(session.getState()).toMatchObject({
      phase: 'ACTIVE',
      runId: 'run-1',
      viewState: { authoritativeCommit: { commitId: 'commit-1' } },
    });
    await session.disposeApplication();
  });

  it('reattaches a recent terminal locator record for delivery and rollback recovery', async () => {
    const terminal = terminalEvent(5);
    const restored = snapshot({
      status: 'RECONCILING',
      fences: terminal.fences,
      snapshotSequence: 5,
      durableEventHeadSequence: 5,
      durableEventHeadHash: terminal.eventHash,
      acknowledgedSequence: 4,
      terminalSequence: 5,
      outcome:
        terminal.payload.kind === 'RUN_TERMINATED'
          ? terminal.payload.outcome
          : null,
    });
    const transport = gateway({
      locateResumable: vi.fn(async () => ({
        kind: 'FOUND' as const,
        schemaVersion: 1 as const,
        record: {
          kind: 'RECENT_ACTIONABLE' as const,
          runId: restored.runId,
          requestId: restored.requestId,
          workspaceId: restored.workspaceId,
          documentId: restored.documentId,
          snapshot: restored,
          durableEventHeadSequence: restored.durableEventHeadSequence,
          durableEventHeadHash: restored.durableEventHeadHash,
          acknowledgedSequence: restored.acknowledgedSequence,
          authoritativeCommit: null,
          retainedFrom: '2026-08-31T12:00:00.000Z',
          retentionExpiresAt: '2026-09-01T12:00:00.000Z',
          actionableReasons: ['TERMINAL_DELIVERY_UNREAD' as const],
        },
      })),
    });
    const streams = fakeStreamFactory();
    const session = createDesignRunSessionRegistry(
      dependencies(transport, streams),
    ).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });

    await session.restore();

    expect(session.getState()).toMatchObject({
      phase: 'TERMINAL',
      runId: 'run-1',
      viewState: { outcome: { code: 'CANCELLED_NO_COMMIT' } },
    });
    expect(streams.options).toHaveLength(1);
    await session.disposeApplication();
  });

  it('starts a new run once the previous one has terminated, and ignores the old stream', async () => {
    const terminal = terminalEvent(5);
    const finished = snapshot({
      status: 'RECONCILING',
      fences: terminal.fences,
      snapshotSequence: 5,
      durableEventHeadSequence: 5,
      durableEventHeadHash: terminal.eventHash,
      acknowledgedSequence: 4,
      terminalSequence: 5,
      outcome:
        terminal.payload.kind === 'RUN_TERMINATED'
          ? terminal.payload.outcome
          : null,
    });
    const next = snapshot({ runId: 'run-2', requestId: 'request-2' });
    const transport = gateway({
      start: vi.fn(async (input: StartRunInputV1) =>
        accepted(input.requestId === 'request-2' ? next : snapshot()),
      ),
    });
    const streams = fakeStreamFactory();
    const session = createDesignRunSessionRegistry(
      dependencies(transport, streams),
    ).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });

    await session.start(request());
    const reportFinishedRun = streams.options[0]?.onViewStateChange;
    expect(reportFinishedRun).toBeTypeOf('function');
    reportFinishedRun!(createDesignRunViewState(finished));
    expect(session.getState().phase).toBe('TERMINAL');

    await session.start({ ...request(), requestId: 'request-2' });

    expect(transport.start).toHaveBeenCalledTimes(2);
    expect(streams.options).toHaveLength(2);
    expect(session.getState()).toMatchObject({
      phase: 'ACTIVE',
      requestId: 'request-2',
      runId: 'run-2',
    });

    // The finished run's stream may still report; it no longer speaks for
    // this session.
    reportFinishedRun!(createDesignRunViewState(finished));
    expect(session.getState()).toMatchObject({
      phase: 'ACTIVE',
      runId: 'run-2',
    });
    await session.disposeApplication();
  });

  it('reprojects last-good on view acquisition and disposing the last view never cancels the run', async () => {
    const transport = gateway({
      start: vi.fn(async () => accepted(commandSnapshot())),
    });
    const streams = fakeStreamFactory();
    const deps = dependencies(transport, streams);
    const session = createDesignRunSessionRegistry(deps).forDocument({
      workspaceId: 'workspace-1',
      documentId: 'document-1',
    });
    await session.start(request());

    expect(deps.projection.reconcileSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({
        activeCheckpoint: expect.objectContaining({
          branchId: 'branch-1',
          artifactId: 'artifact-1',
        }),
      }),
      expect.any(AbortSignal),
    );

    expect(streams.options[0]?.onReplayableEvent).toBe(
      deps.projection.applyReplayableEvent,
    );
    expect(streams.options[0]?.onSnapshot).toBe(
      deps.projection.reconcileSnapshot,
    );

    await session.acquireView('editor-1');
    expect(
      vi.mocked(deps.projection.reconcileSnapshot).mock.invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(deps.projection.reprojectLastGood).mock.invocationCallOrder[0]!,
    );
    expect(deps.projection.reprojectLastGood).toHaveBeenCalledWith(
      {
        checkpointId: 'checkpoint-1',
        checkpointHash: digest('5'),
        sequence: 2,
      },
      expect.any(AbortSignal),
    );
    expect(session.getState()).toMatchObject({ viewCount: 1, viewReady: true });

    session.disposeView('editor-1');
    expect(deps.projection.releaseViews).toHaveBeenCalledOnce();
    expect(transport.command).not.toHaveBeenCalled();
    expect(session.getState()).toMatchObject({ viewCount: 0, phase: 'ACTIVE' });
    await session.disposeApplication();
  });

  it('does not attach a stream or allow checkpoint ACK when initial snapshot projection fails', async () => {
    const transport = gateway({
      start: vi.fn(async () => accepted(commandSnapshot())),
    });
    const streams = fakeStreamFactory();
    const deps = dependencies(transport, streams);
    vi.mocked(deps.projection.reconcileSnapshot).mockRejectedValueOnce(
      new Error('checkpoint projection failed'),
    );
    const session = createDesignRunSessionRegistry(deps).forDocument({
      workspaceId: 'workspace-1',
      documentId: 'document-1',
    });

    await expect(session.start(request())).rejects.toThrow(
      'checkpoint projection failed',
    );

    expect(streams.options).toHaveLength(0);
    expect(transport.acknowledge).not.toHaveBeenCalled();
    expect(session.getState()).toMatchObject({
      phase: 'FAILED',
      runId: null,
    });
    await session.disposeApplication();
  });

  it('retries a failed last-good reprojection for the same mounted view', async () => {
    const transport = gateway({
      start: vi.fn(async () => accepted(commandSnapshot())),
    });
    const streams = fakeStreamFactory();
    const deps = dependencies(transport, streams);
    vi.mocked(deps.projection.reprojectLastGood)
      .mockRejectedValueOnce(new Error('renderer unavailable'))
      .mockResolvedValueOnce(undefined);
    const session = createDesignRunSessionRegistry(deps).forDocument({
      workspaceId: 'workspace-1',
      documentId: 'document-1',
    });
    await session.start(request());

    await expect(session.acquireView('editor-1')).rejects.toThrow(
      'renderer unavailable',
    );
    expect(session.getState()).toMatchObject({
      viewCount: 1,
      viewReady: false,
    });

    await session.acquireView('editor-1');

    expect(deps.projection.reprojectLastGood).toHaveBeenCalledTimes(2);
    expect(session.getState()).toMatchObject({ viewCount: 1, viewReady: true });
    await session.disposeApplication();
  });
});

describe('DesignRunSessionV2 command dispatch', () => {
  const intents: readonly DesignRunCommandIntentV2[] = [
    { kind: 'STEER', userText: 'Make it quieter' },
    { kind: 'PAUSE', reason: 'review' },
    { kind: 'RESUME' },
    { kind: 'CANCEL', reason: 'explicit cancel' },
    { kind: 'RECONNECT' },
    { kind: 'TAKE_OVER' },
    {
      kind: 'CANONICAL_DEPENDENCY_CHANGED',
      observedDocumentVersion: 9,
      observedDocumentHash: digest('e'),
      changedDependencyIds: ['token-1'],
    },
    { kind: 'SELECT_CANDIDATE', candidateId: 'candidate-1' },
    { kind: 'ACCEPT_ALL' },
    {
      kind: 'ACCEPT_PARTIAL',
      acceptedOperationIds: ['operation-1'],
      acceptedPatchHash: digest('f'),
    },
    { kind: 'REJECT', reason: 'wrong direction' },
    {
      kind: 'APPROVE',
      reviewedRequirementIds: ['must-contrast'],
      completeReviewHash: digest('a'),
    },
    {
      kind: 'APPROVE_WITH_LIMITS',
      reviewedRequirementIds: ['must-contrast'],
      completeReviewHash: digest('a'),
      limitedTransactionHash: digest('0'),
      limits: {
        allowedEntityIds: ['node-1'],
        deniedOperationKinds: ['DELETE'],
      },
    },
    { kind: 'REAUTHORIZE' },
    { kind: 'RESOLVE_CONFLICT', resolution: 'KEEP_CANONICAL' },
    {
      kind: 'REQUEST_ROLLBACK',
      requestedEntityIds: ['node-1'],
      reason: 'undo design agent change',
    },
  ];

  it('routes the exact closed command set with current full fences and no optimistic state transition', async () => {
    const transport = gateway({
      start: vi.fn(async () => accepted(commandSnapshot())),
    });
    const streams = fakeStreamFactory();
    const session = createDesignRunSessionRegistry(
      dependencies(transport, streams),
    ).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
    await session.start(request());
    const statusBefore = session.getState().viewState?.status;

    for (const intent of intents) await session.dispatchCommand(intent);

    const sent = vi
      .mocked(transport.command)
      .mock.calls.map(([input]) => input.command);
    expect(sent.map((command) => command.kind)).toEqual(
      intents.map((intent) => intent.kind),
    );
    expect(new Set(sent.map((command) => command.kind))).toEqual(
      new Set<RunCommandKindV1>(RUN_COMMAND_KINDS),
    );
    for (const command of sent) {
      expect(command).toMatchObject({
        expectedRunEpoch: 1,
        expectedIntentRevision: 1,
        expectedIntentRevisionId: 'intent-1',
        expectedIntentHash: digest('1'),
        expectedCancelEpoch: 0,
        expectedBaseDocumentVersion: 7,
        expectedBaseDocumentHash: digest('2'),
        expectedContextProfileHash: digest('3'),
        expectedPolicyVersion: 1,
        expectedPolicyHash: digest('4'),
        expectedBranchVersion: 4,
        expectedLeaseGeneration: 3,
      });
    }
    expect(sent.find((command) => command.kind === 'APPROVE')).toMatchObject({
      reviewedRequirementIds: ['must-contrast'],
      completeReviewHash: digest('a'),
    });
    expect(
      sent.find((command) => command.kind === 'APPROVE_WITH_LIMITS'),
    ).toMatchObject({
      reviewedRequirementIds: ['must-contrast'],
      completeReviewHash: digest('a'),
    });
    expect(session.getState().viewState?.status).toBe(statusBefore);
    await session.disposeApplication();
  });

  it('keeps the same command identity and bytes for an explicit network retry', async () => {
    const calls: unknown[] = [];
    const command = vi
      .fn<DesignRunGatewayV2['command']>()
      .mockImplementationOnce(async (input) => {
        calls.push(input);
        throw new Error('network lost');
      })
      .mockImplementationOnce(async (input) => {
        calls.push(input);
        return {
          schemaVersion: 1,
          runId: input.runId,
          commandId: input.command.commandId,
          accepted: false,
          eventId: null,
          rejection: { code: 'STALE_FENCE', message: 'stale' },
          linkedRunId: null,
          fences: commandSnapshot().fences,
        };
      });
    const transport = gateway({
      start: vi.fn(async () => accepted(commandSnapshot())),
      command,
    });
    const streams = fakeStreamFactory();
    const session = createDesignRunSessionRegistry(
      dependencies(transport, streams),
    ).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
    await session.start(request());

    let failed: DesignRunCommandDispatchError | null = null;
    try {
      await session.dispatchCommand({ kind: 'PAUSE', reason: 'inspect' });
    } catch (error) {
      if (error instanceof DesignRunCommandDispatchError) failed = error;
      else throw error;
    }
    expect(failed?.commandId).toBe('command-1');
    const receipt = await session.retryCommand('command-1');

    expect(receipt).toMatchObject({
      accepted: false,
      rejection: { code: 'STALE_FENCE' },
    });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual(calls[0]);
    expect(session.getState().viewState?.status).toBe('AWAITING_APPROVAL');
    await session.disposeApplication();
  });

  it('disables a command when an exact current binding is unavailable', async () => {
    const transport = gateway();
    const streams = fakeStreamFactory();
    const session = createDesignRunSessionRegistry(
      dependencies(transport, streams),
    ).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
    await session.start(request());

    expect(session.commandAvailability({ kind: 'ACCEPT_ALL' })).toEqual({
      enabled: false,
      reason: 'CHECKPOINT_BINDING_UNAVAILABLE',
    });
    await expect(
      session.dispatchCommand({ kind: 'ACCEPT_ALL' }),
    ).rejects.toMatchObject({ code: 'COMMAND_BINDING_UNAVAILABLE' });
    expect(transport.command).not.toHaveBeenCalled();
    await session.disposeApplication();
  });
});

function finishedSnapshot() {
  const event = terminalEvent(1);
  return snapshot({
    status: 'RECONCILING',
    fences: event.fences,
    snapshotSequence: 1,
    durableEventHeadSequence: 1,
    durableEventHeadHash: event.eventHash,
    acknowledgedSequence: 1,
    terminalSequence: 1,
    outcome:
      event.payload.kind === 'RUN_TERMINATED' ? event.payload.outcome : null,
  });
}

describe('document attachment ownership', () => {
  it('keeps disposal final when start returns after application teardown', async () => {
    const pending = deferred<RunAcceptedV1>();
    const streams = fakeStreamFactory();
    const session = createDesignRunSessionRegistry(
      dependencies(gateway({ start: () => pending.promise }), streams),
    ).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
    const starting = session.start(request());
    const failed = expect(starting).rejects.toMatchObject({
      code: 'SESSION_DISPOSED',
    });
    await session.disposeApplication();
    pending.resolve(accepted());
    await failed;
    expect(session.getState().phase).toBe('DISPOSED');
    expect(streams.options).toHaveLength(0);
  });

  it('serializes start after an in-flight locator without a late IDLE overwrite', async () => {
    const pending = deferred<ResumableRunLocatorResultV1>();
    const transport = gateway({ locateResumable: () => pending.promise });
    const streams = fakeStreamFactory();
    const session = createDesignRunSessionRegistry(
      dependencies(transport, streams),
    ).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
    const restoring = session.restore();
    const starting = session.start(request());
    expect(transport.start).not.toHaveBeenCalled();
    pending.resolve({ schemaVersion: 1, kind: 'NONE' });
    await Promise.all([restoring, starting]);
    expect(session.getState()).toMatchObject({
      phase: 'ACTIVE',
      runId: 'run-1',
    });
    expect(streams.options).toHaveLength(1);
    await session.disposeApplication();
  });

  it('does not restore a competing stream while start is pending', async () => {
    const pending = deferred<RunAcceptedV1>();
    const transport = gateway({ start: () => pending.promise });
    const streams = fakeStreamFactory();
    const session = createDesignRunSessionRegistry(
      dependencies(transport, streams),
    ).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
    const starting = session.start(request());
    const restoring = session.restore();
    expect(transport.locateResumable).not.toHaveBeenCalled();
    pending.resolve(accepted());
    await Promise.all([starting, restoring]);
    await session.disposeApplication();
  });

  it('drops a command prepared for a released run and exposes preparation as pending', async () => {
    const identity = deferred<{
      intentRevisionId: string;
      intentHash: string;
    }>();
    const transport = gateway({
      start: async (input) =>
        accepted(
          snapshot({
            requestId: input.requestId,
            runId: input.requestId === 'request-1' ? 'run-1' : 'run-2',
          }),
        ),
    });
    const streams = fakeStreamFactory();
    const deps = dependencies(transport, streams);
    const session = createDesignRunSessionRegistry({
      ...deps,
      createSteeredIntentIdentity: () => identity.promise,
    }).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
    await session.start(request());
    const sending = session.dispatchCommand({
      kind: 'STEER',
      userText: 'Bigger',
    });
    const failed = expect(sending).rejects.toMatchObject({
      code: 'COMMAND_BINDING_UNAVAILABLE',
    });
    expect(session.getState().pendingCommandIds).toEqual(['command-1']);
    streams.options[0]!.onViewStateChange!(
      createDesignRunViewState(finishedSnapshot()),
    );
    await session.start({ ...request(), requestId: 'request-2' });
    identity.resolve({ intentRevisionId: 'intent-2', intentHash: digest('d') });
    await failed;
    expect(transport.command).not.toHaveBeenCalled();
    expect(session.getState()).toMatchObject({
      runId: 'run-2',
      pendingCommandIds: [],
    });
    await session.disposeApplication();
  });

  it('ignores an old run receipt after the next run attaches', async () => {
    const receipt = deferred<CommandReceiptV1>();
    const transport = gateway({
      command: () => receipt.promise,
      start: async (input) =>
        accepted(
          snapshot({
            requestId: input.requestId,
            runId: input.requestId === 'request-1' ? 'run-1' : 'run-2',
          }),
        ),
    });
    const streams = fakeStreamFactory();
    const session = createDesignRunSessionRegistry(
      dependencies(transport, streams),
    ).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
    await session.start(request());
    const sending = session.dispatchCommand({ kind: 'CANCEL', reason: 'stop' });
    await Promise.resolve();
    streams.options[0]!.onViewStateChange!(
      createDesignRunViewState(finishedSnapshot()),
    );
    await session.start({ ...request(), requestId: 'request-2' });
    receipt.resolve({
      schemaVersion: 1,
      runId: 'run-1',
      commandId: 'command-1',
      accepted: true,
      eventId: 'event-cancel',
      rejection: null,
      linkedRunId: null,
      fences: fences(),
    });
    await sending;
    expect(session.getState()).toMatchObject({
      runId: 'run-2',
      lastCommandReceipt: null,
      retryableCommandIds: [],
    });
    await session.disposeApplication();
  });
});

describe('session delivery recovery', () => {
  it('restarts real event delivery after FATAL without starting new provider work', async () => {
    const transport = gateway({
      events: vi.fn(() => (async function* () {})()),
    });
    const deps = dependencies(transport, fakeStreamFactory());
    const session = createDesignRunSessionRegistry({
      ...deps,
      createEventStream: (options) =>
        createDesignRunEventStream({
          ...options,
          maximumConsecutiveFailures: 0,
        }),
    }).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
    await session.start(request());
    await vi.waitFor(() =>
      expect(session.getState().connectionStatus).toBe('FATAL'),
    );
    vi.mocked(transport.events).mockImplementation(() =>
      (async function* () {
        yield terminalEvent(1);
      })(),
    );
    vi.mocked(transport.acknowledge).mockImplementation(async (input) => ({
      schemaVersion: 1,
      runId: input.runId,
      acknowledgedSequence: input.acknowledgedSequence,
      durableEventHeadSequence: input.acknowledgedSequence,
      eventId: input.eventId,
      eventHash: input.eventHash,
    }));
    await session.dispatchCommand({ kind: 'RECONNECT' });
    await vi.waitFor(() =>
      expect(session.getState()).toMatchObject({
        phase: 'TERMINAL',
        connectionStatus: 'CLOSED',
      }),
    );
    expect(transport.start).toHaveBeenCalledOnce();
    await session.disposeApplication();
  });

  it('retries linked rollback attachment from the accepted receipt without resending the command', async () => {
    const linked = snapshot({
      runId: 'rollback-run-1',
      requestId: 'rollback-request-1',
    });
    const transport = gateway({
      start: async () => accepted(commandSnapshot()),
      snapshot: vi
        .fn()
        .mockRejectedValueOnce(new Error('delivery offline'))
        .mockResolvedValue(linked),
      command: vi.fn<DesignRunGatewayV2['command']>(async (input) => ({
        schemaVersion: 1,
        runId: input.runId,
        commandId: input.command.commandId,
        accepted: true,
        eventId: 'event-rollback',
        rejection: null,
        linkedRunId: linked.runId,
        fences: commandSnapshot().fences,
      })),
    });
    const session = createDesignRunSessionRegistry(
      dependencies(transport, fakeStreamFactory()),
    ).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
    await session.start(request());
    await expect(
      session.dispatchCommand({
        kind: 'REQUEST_ROLLBACK',
        requestedEntityIds: ['node-1'],
        reason: 'undo',
      }),
    ).rejects.toMatchObject({
      code: 'COMMAND_DISPATCH_FAILED',
      commandId: 'command-1',
    });
    expect(session.getState().retryableCommandIds).toEqual(['command-1']);
    await session.retryCommand('command-1');
    expect(session.getState()).toMatchObject({
      runId: linked.runId,
      phase: 'ACTIVE',
      retryableCommandIds: [],
    });
    expect(transport.command).toHaveBeenCalledOnce();
    await session.disposeApplication();
  });
});

it('rejects command preparation if its intent fences changed on the same run', async () => {
  const identity = deferred<{ intentRevisionId: string; intentHash: string }>();
  const transport = gateway();
  const streams = fakeStreamFactory();
  const session = createDesignRunSessionRegistry({
    ...dependencies(transport, streams),
    createSteeredIntentIdentity: () => identity.promise,
  }).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
  await session.start(request());
  const sending = session
    .dispatchCommand({ kind: 'STEER', userText: 'Bigger' })
    .catch((error: unknown) => error);
  streams.options[0]!.onViewStateChange!(
    createDesignRunViewState(
      snapshot({
        fences: fences({
          intentRevision: 2,
          intentRevisionId: 'intent-2',
          intentHash: digest('d'),
        }),
      }),
    ),
  );
  identity.resolve({ intentRevisionId: 'intent-3', intentHash: digest('e') });
  expect(await sending).toMatchObject({ code: 'COMMAND_BINDING_UNAVAILABLE' });
  expect(transport.command).not.toHaveBeenCalled();
  await session.disposeApplication();
});
