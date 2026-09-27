import { ORPCError } from '@orpc/client';
import { createDesignRunCanvasGeneration } from '@/features/design-agent/canvas-work/designRunCanvasGeneration';
import type { DesignRunStartOptionsV2 } from '@/features/design-agent/ui/types';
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
import type { DesignRunGatewayV2 } from '../../../src/features/design-agent/transport/designRunGateway';
import type {
  DesignRunDependenciesV2,
  DesignRunEventStreamFactoryV2,
} from '../../../src/features/design-agent/runtime/designRunDependencies';
import {
  DesignRunCommandDispatchError,
  createDesignRunSessionRegistry,
  type DesignRunCommandIntentV2,
} from '../../../src/features/design-agent/runtime/designRunSession';
import {
  createDesignRunEventStream,
  type DesignRunConnectionStatusV2,
  type DesignRunEventStreamOptionsV2,
} from '../../../src/features/design-agent/transport/eventStream';
import { createDesignRunViewState } from '../../../src/features/design-agent/runtime/designRunReducer';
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

function located(nextSnapshot: RunSnapshotV1): ResumableRunLocatorResultV1 {
  return {
    schemaVersion: 1,
    kind: 'FOUND',
    record: {
      kind: 'ACTIVE',
      runId: nextSnapshot.runId,
      requestId: nextSnapshot.requestId,
      workspaceId: nextSnapshot.workspaceId,
      documentId: nextSnapshot.documentId,
      snapshot: nextSnapshot,
      durableEventHeadSequence: nextSnapshot.durableEventHeadSequence,
      durableEventHeadHash: nextSnapshot.durableEventHeadHash,
      acknowledgedSequence: nextSnapshot.acknowledgedSequence,
      authoritativeCommit: nextSnapshot.authoritativeCommit,
      retainedFrom: '2026-08-31T12:00:00.000Z',
      retentionExpiresAt: '2026-09-01T12:00:00.000Z',
      actionableReasons: [],
    },
  };
}

function terminalSnapshot(): RunSnapshotV1 {
  const event = terminalEvent(1);
  if (event.payload.kind !== 'RUN_TERMINATED')
    throw new Error('terminal fixture required');
  return snapshot({
    applicationMode: 'LIVE',
    status: 'RECONCILING',
    outcome: event.payload.outcome,
    terminalSequence: 1,
    snapshotSequence: 1,
    durableEventHeadSequence: 1,
    durableEventHeadHash: event.eventHash,
    fences: event.fences,
  });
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
  it.each(['LIVE', 'REVIEW', undefined] as const)(
    'protects an unknown locator synchronously, then honors restored %s mode',
    async (applicationMode) => {
      const pending = deferred<ResumableRunLocatorResultV1>();
      const transport = gateway({ locateResumable: () => pending.promise });
      const release = vi.fn();
      const suspendAutomaticGeometry = vi.fn(() => release);
      const session = createDesignRunSessionRegistry({
        ...dependencies(transport, fakeStreamFactory()),
        suspendAutomaticGeometry,
      }).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
      const restoring = session.restore();
      try {
        expect(suspendAutomaticGeometry).toHaveBeenCalledOnce();
        pending.resolve(located(snapshot({ applicationMode })));
        await restoring;
        expect(release).toHaveBeenCalledTimes(
          applicationMode === 'REVIEW' ? 1 : 0,
        );
      } finally {
        pending.resolve(located(snapshot({ applicationMode })));
        await restoring;
        await session.disposeApplication();
      }
      expect(release).toHaveBeenCalledOnce();
    },
  );

  it('retains protection after uncertain start and locator failures until the locator confirms no run', async () => {
    const release = vi.fn();
    const suspendAutomaticGeometry = vi.fn(() => release);
    const transport = gateway({
      start: async () => {
        throw new Error('start response lost');
      },
      locateResumable: vi
        .fn<DesignRunGatewayV2['locateResumable']>()
        .mockRejectedValueOnce(new Error('locator offline'))
        .mockResolvedValue({ schemaVersion: 1, kind: 'NONE' }),
    });
    const session = createDesignRunSessionRegistry({
      ...dependencies(transport, fakeStreamFactory()),
      suspendAutomaticGeometry,
    }).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
    try {
      await expect(
        session.start({ ...request(), applicationMode: 'LIVE' }),
      ).rejects.toThrow('start response lost');
      await expect(session.restore()).rejects.toThrow('locator offline');
      expect(release).not.toHaveBeenCalled();
      await session.restore();
      expect(release).toHaveBeenCalledOnce();
      expect(suspendAutomaticGeometry).toHaveBeenCalledOnce();
    } finally {
      await session.disposeApplication();
    }
  });

  it.each([
    [
      'refused by the server',
      new ORPCError('DESIGN_RUN_AUTHENTICATION_REQUIRED'),
      1,
    ],
    ['a server error', new ORPCError('INTERNAL_SERVER_ERROR'), 0],
    ['a transport failure', new Error('locator offline'), 0],
  ] as const)(
    'a first locate %s releases automatic geometry %i time(s)',
    async (_label, failure, releases) => {
      const release = vi.fn();
      const suspendAutomaticGeometry = vi.fn(() => release);
      const transport = gateway({
        locateResumable: async () => {
          throw failure;
        },
      });
      const session = createDesignRunSessionRegistry({
        ...dependencies(transport, fakeStreamFactory()),
        suspendAutomaticGeometry,
      }).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
      try {
        await expect(session.restore()).rejects.toBe(failure);
        expect(suspendAutomaticGeometry).toHaveBeenCalledOnce();
        expect(release).toHaveBeenCalledTimes(releases);
      } finally {
        await session.disposeApplication();
      }
    },
  );

  it.each(['NONE', 'FOUND'] as const)(
    'reconciles uncertain LIVE admission before a replacement REVIEW start when locator returns %s',
    async (result) => {
      const pending = deferred<ResumableRunLocatorResultV1>();
      const release = vi.fn();
      const transport = gateway({
        start: vi
          .fn<DesignRunGatewayV2['start']>()
          .mockRejectedValueOnce(new Error('start response lost'))
          .mockResolvedValue(
            accepted(
              snapshot({
                applicationMode: 'REVIEW',
                requestId: 'request-2',
                runId: 'run-2',
              }),
            ),
          ),
        locateResumable: () => pending.promise,
      });
      const session = createDesignRunSessionRegistry({
        ...dependencies(transport, fakeStreamFactory()),
        suspendAutomaticGeometry: () => release,
      }).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
      try {
        await expect(
          session.start({ ...request(), applicationMode: 'LIVE' }),
        ).rejects.toThrow('start response lost');
        const replacing = session.start({
          ...request(),
          requestId: 'request-2',
          applicationMode: 'REVIEW',
        });
        const settled = replacing.then(
          () => 'STARTED',
          (error: unknown) => error,
        );
        expect(release).not.toHaveBeenCalled();
        expect(transport.start).toHaveBeenCalledOnce();
        pending.resolve(
          result === 'NONE'
            ? { schemaVersion: 1, kind: 'NONE' }
            : located(snapshot({ applicationMode: 'LIVE' })),
        );
        if (result === 'NONE') {
          expect(await settled).toBe('STARTED');
          expect(transport.start).toHaveBeenCalledTimes(2);
          expect(release).toHaveBeenCalledOnce();
        } else {
          expect(await settled).toMatchObject({ code: 'RUN_ALREADY_ACTIVE' });
          expect(transport.start).toHaveBeenCalledOnce();
          expect(release).not.toHaveBeenCalled();
        }
      } finally {
        pending.resolve({ schemaVersion: 1, kind: 'NONE' });
        await session.disposeApplication();
      }
    },
  );

  it.each(['initial', 'reconnect'] as const)(
    'releases on authoritative terminal %s snapshot even if projection fails',
    async (delivery) => {
      const streams = fakeStreamFactory();
      const transport = gateway({
        start: async () =>
          accepted(
            delivery === 'initial'
              ? terminalSnapshot()
              : snapshot({ applicationMode: 'LIVE' }),
          ),
      });
      const deps = dependencies(transport, streams);
      const reconcileSnapshot =
        vi.fn<DesignRunDependenciesV2['projection']['reconcileSnapshot']>();
      if (delivery === 'reconnect')
        reconcileSnapshot.mockResolvedValueOnce(undefined);
      reconcileSnapshot.mockRejectedValue(new Error('projection unavailable'));
      const release = vi.fn();
      const session = createDesignRunSessionRegistry({
        ...deps,
        suspendAutomaticGeometry: () => release,
        projection: { ...deps.projection, reconcileSnapshot },
      }).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
      try {
        const starting = session.start({
          ...request(),
          applicationMode: 'LIVE',
        });
        if (delivery === 'initial')
          await expect(starting).rejects.toThrow('projection unavailable');
        else {
          await starting;
          await expect(
            streams.options[0]!.onSnapshot!(
              terminalSnapshot(),
              new AbortController().signal,
            ),
          ).rejects.toThrow('projection unavailable');
        }
        expect(release).toHaveBeenCalledOnce();
      } finally {
        await session.disposeApplication();
      }
    },
  );

  it('does not suspend a new REVIEW run', async () => {
    const suspendAutomaticGeometry = vi.fn(() => vi.fn());
    const session = createDesignRunSessionRegistry({
      ...dependencies(
        gateway({
          start: async () => accepted(snapshot({ applicationMode: 'REVIEW' })),
        }),
        fakeStreamFactory(),
      ),
      suspendAutomaticGeometry,
    }).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
    try {
      await session.start({ ...request(), applicationMode: 'REVIEW' });
      expect(suspendAutomaticGeometry).not.toHaveBeenCalled();
    } finally {
      await session.disposeApplication();
    }
  });

  it('keeps protection when a LIVE receipt contradicts a REVIEW mode', async () => {
    const streams = fakeStreamFactory();
    const release = vi.fn();
    const suspendAutomaticGeometry = vi.fn(() => release);
    const session = createDesignRunSessionRegistry({
      ...dependencies(gateway(), streams),
      suspendAutomaticGeometry,
    }).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
    const checkpoint = commandSnapshot().activeCheckpoint!;
    const live = snapshot({
      applicationMode: 'REVIEW',
      activeCheckpoint: {
        ...checkpoint,
        liveApplication: {
          applicationId: 'application-1',
          runId: 'run-1',
          checkpointId: checkpoint.checkpointId,
          checkpointHash: checkpoint.checkpointHash,
          branchId: checkpoint.branchId,
          documentId: 'document-1',
          logicalPageId: 'page-1',
          serverSequence: 12,
          stateHash: digest('a'),
          rootIds: ['canonical-root'],
        },
      },
    });
    try {
      await session.start({ ...request(), applicationMode: 'REVIEW' });
      streams.options[0]!.onViewStateChange!(createDesignRunViewState(live));
      expect(suspendAutomaticGeometry).toHaveBeenCalledOnce();
      await streams.options[0]!.onSnapshot!(
        snapshot({ applicationMode: 'REVIEW' }),
        new AbortController().signal,
      );
      expect(release).not.toHaveBeenCalled();
    } finally {
      await session.disposeApplication();
    }
    expect(release).toHaveBeenCalledOnce();
  });

  it('suspends automatic geometry before LIVE admission and retains ownership through reconnect and view detach', async () => {
    const pending = deferred<RunAcceptedV1>();
    const transport = gateway({ start: vi.fn(() => pending.promise) });
    const streams = fakeStreamFactory();
    const release = vi.fn();
    const suspendAutomaticGeometry = vi.fn(() => release);
    const session = createDesignRunSessionRegistry({
      ...dependencies(transport, streams),
      suspendAutomaticGeometry,
    }).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
    const started = session.start({ ...request(), applicationMode: 'LIVE' });
    try {
      expect(suspendAutomaticGeometry).toHaveBeenCalledOnce();
      pending.resolve(accepted(snapshot({ applicationMode: 'LIVE' })));
      await started;
      await session.acquireView('canvas');
      session.disposeView('canvas');
      streams.options[0]!.onConnectionStatus?.('FATAL');
      await session.restore();
      expect(release).not.toHaveBeenCalled();
      const payload = terminalEvent(1).payload;
      if (payload.kind !== 'RUN_TERMINATED')
        throw new Error('terminal fixture required');
      streams.options[0]!.onViewStateChange?.({
        ...createDesignRunViewState(snapshot()),
        outcome: payload.outcome,
      });
      expect(release).toHaveBeenCalledOnce();
    } finally {
      pending.resolve(accepted(snapshot({ applicationMode: 'LIVE' })));
      await started;
      await session.disposeApplication();
    }
    expect(release).toHaveBeenCalledOnce();
  });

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
    const refreshed = commandSnapshot();
    const signal = new AbortController().signal;
    await streams.options[0]?.onSnapshot?.(refreshed, signal);
    expect(deps.projection.reconcileSnapshot).toHaveBeenLastCalledWith(
      refreshed,
      signal,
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
  it.each(['command', 'restore'] as const)(
    'restarts real event delivery after FATAL through %s without starting new provider work',
    async (recovery) => {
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
      if (recovery === 'command')
        await session.dispatchCommand({ kind: 'RECONNECT' });
      else {
        const restoring = session.restore();
        expect(session.restore()).toBe(restoring);
        await restoring;
        expect(transport.command).not.toHaveBeenCalled();
        expect(transport.locateResumable).not.toHaveBeenCalled();
      }
      await vi.waitFor(() =>
        expect(session.getState()).toMatchObject({
          phase: 'TERMINAL',
          connectionStatus: 'CLOSED',
        }),
      );
      expect(transport.start).toHaveBeenCalledOnce();
      await session.disposeApplication();
    },
  );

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

function startOptions(): DesignRunStartOptionsV2 {
  return {
    policy: {
      schemaVersion: 1,
      policyVersion: 4,
      policyHash: digest('b'),
      policyDefaultsHash: digest('c'),
      budget: {
        wallClockMs: 60_000,
        providerAttempts: 3,
        generatedCandidates: 2,
        outputBytes: 1_000_000,
      },
      autonomyOptions: ['DRAFT'],
      latencyOptions: ['BALANCED'],
      diversityOptions: ['MEDIUM'],
      explanationOptions: ['EXPANDED'],
      maxEvidenceCount: 4,
    },
    destinations: [
      {
        optionId: 'artboard-1',
        label: 'New artboard',
        destination: { kind: 'NEW_ARTBOARD', parentId: null },
      },
    ],
  };
}

it.each(['accepted', 'uncertain'] as const)(
  'rebinds only an unsent Stop to current fences and awaits terminal outcome after an %s receipt',
  async (receipt) => {
    const transport = gateway();
    if (receipt === 'uncertain')
      vi.mocked(transport.command).mockRejectedValue(
        new Error('response lost'),
      );
    const streams = fakeStreamFactory();
    const registry = createDesignRunSessionRegistry(
      dependencies(transport, streams),
    );
    const session = registry.forDocument({
      workspaceId: 'workspace-1',
      documentId: 'document-1',
    });
    const generation = createDesignRunCanvasGeneration({
      session,
      start: async () => {
        await session.start(request());
        return true;
      },
      getSnapshot: () => ({
        startReadiness: { status: 'READY', message: null },
        startOptions: startOptions(),
        evidence: {
          selected: [],
          available: [],
          onSelect: () => undefined,
          onRemove: () => undefined,
        },
      }),
    });
    const settled = vi.fn();
    const result = generation
      .execute({ prompt: 'Generate', model: 'm', conversationId: 'chat' })
      .then((ending) => {
        settled(ending);
        return ending;
      });
    await vi.waitFor(() => expect(session.getState().phase).toBe('ACTIVE'));
    expect(generation.terminate('cancelled')).toBe(true);
    streams.options[0]?.onViewStateChange?.(
      createDesignRunViewState(
        snapshot({ fences: fences({ branchVersion: 1 }) }),
      ),
    );
    await new Promise((resolve) => setImmediate(resolve));
    const beforeTerminal = {
      sent: vi.mocked(transport.command).mock.calls.length,
      settled: settled.mock.calls.length,
    };
    streams.options[0]?.onViewStateChange?.(
      createDesignRunViewState(terminalSnapshot()),
    );
    await expect(result).resolves.toEqual({ kind: 'cancelled' });
    await registry.disposeApplication();
    expect(beforeTerminal).toEqual({ sent: 1, settled: 0 });
    expect(transport.command).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        command: expect.objectContaining({
          kind: 'CANCEL',
          expectedBranchVersion: 1,
        }),
      }),
      expect.any(AbortSignal),
    );
  },
);

it('retains an uncertain sent Stop across view reattachment and retries its original identity and fences', async () => {
  const transport = gateway();
  vi.mocked(transport.command).mockRejectedValueOnce(new Error('receipt lost'));
  const streams = fakeStreamFactory();
  const session = createDesignRunSessionRegistry(
    dependencies(transport, streams),
  ).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
  await session.start(request());
  await session.acquireView('first-view');
  await expect(
    session.dispatchCommand({ kind: 'CANCEL', reason: 'Stop' }),
  ).rejects.toMatchObject({ commandId: 'command-1' });
  session.disposeView('first-view');
  streams.options[0]?.onViewStateChange?.(
    createDesignRunViewState(
      snapshot({ fences: fences({ branchVersion: 2 }) }),
    ),
  );
  await session.acquireView('second-view');
  expect(transport.command).toHaveBeenCalledTimes(1);
  expect(session.getState().retryableCommandIds).toEqual(['command-1']);
  await session.retryCommand('command-1');
  const calls = vi.mocked(transport.command).mock.calls;
  expect(calls).toHaveLength(2);
  expect(calls[1]?.[0]).toEqual(calls[0]?.[0]);
  expect(calls[1]?.[0].command.expectedBranchVersion).toBe(0);
  await session.disposeApplication();
});
