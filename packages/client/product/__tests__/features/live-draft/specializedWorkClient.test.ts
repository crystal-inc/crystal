import { describe, expect, it, vi } from 'vitest';
import {
  SpecializedWorkExecutorCapabilitySchema,
  type SpecializedWorkExecutorEvent,
  type SpecializedWorkExecutionRequest,
  type SpecializedWorkScopeOpenedEvent,
} from '@repo/api-contracts/specialized-work';
import {
  runSpecializedWorkClient,
  type SpecializedWorkClientTransport,
} from '@/features/live-draft/specializedWorkClient';
import { createCanvasWorkHost } from '@/features/live-draft/canvasWorkHost';
import type {
  LiveDraftRunV1,
  LiveDraftStateV1,
} from '@/features/live-draft/liveDraftRun';

const EXECUTOR_CAPABILITY = SpecializedWorkExecutorCapabilitySchema.parse(
  'executor-capability-12345678901234567890',
);

async function* requests(items: readonly SpecializedWorkExecutorEvent[]) {
  yield* items;
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

const acceptedStatus = () => vi.fn(async () => 'accepted' as const);
const rejectedStatus = () => vi.fn(async () => 'rejected' as const);
const candidateLease = () => new AbortController().signal;

function mountedHost(
  readyOnStart = false,
  replay?: Readonly<{ maxEntries: number; maxBytes: number }>,
) {
  let state: LiveDraftStateV1 = { kind: 'idle' };
  const listeners = new Set<() => void>();
  const setState = (next: LiveDraftStateV1) => {
    state = next;
    listeners.forEach((listener) => listener());
  };
  const run: LiveDraftRunV1 = {
    getState: () => state,
    getSchedulingState: () => null,
    getMetrics: () => null,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start: vi.fn(() => {
      if (state.kind === 'drafting' || state.kind === 'ready') return false;
      setState({ kind: 'drafting', slots: [], timeline: [] });
      if (readyOnStart) {
        queueMicrotask(() =>
          setState({
            kind: 'ready',
            candidate: {
              kind: 'candidate',
              candidateId: 'candidate-1',
              rootIds: ['root-1'],
              operations: [],
              snapshot: {},
              resources: {},
            },
            projection: {
              runId: 'draft-run-1',
              candidateId: 'candidate-1',
              revision: 1,
              revisionDigest: 'digest-1',
            },
            committing: false,
            timeline: [],
          }),
        );
      }
      return true;
    }),
    finish: vi.fn(),
    cancel: vi.fn(() => setState({ kind: 'idle' })),
    reset: vi.fn(async () => undefined),
    dispose: vi.fn(),
  };
  const host = createCanvasWorkHost({
    run,
    ownsTarget: () => true,
    replay,
  });
  return {
    run,
    host,
    executor: {
      execute: host.invoke,
      acknowledge: host.acknowledge,
      terminate: host.terminate,
    },
  };
}

describe('canvas work client transport', () => {
  it('cleans root and executor lifetime listeners when observer opening rejects', async () => {
    const opened: SpecializedWorkScopeOpenedEvent = {
      kind: 'specialized-work.scope-opened',
      capability: EXECUTOR_CAPABILITY,
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        target: { kind: 'canvas', canvasTargetId: 'page-1' },
        rootRunId: 'run-1',
      },
    };
    const root = new AbortController();
    const lifetime = new AbortController();
    const removeRoot = vi.spyOn(root.signal, 'removeEventListener');
    const removeLifetime = vi.spyOn(lifetime.signal, 'removeEventListener');
    let observationSignal!: AbortSignal;
    const transport: SpecializedWorkClientTransport = {
      observe: vi.fn(async (_capability, signal) => {
        observationSignal = signal;
        throw new Error('observer open failed');
      }),
      settle: vi.fn(async () => true),
      acknowledge: vi.fn(async () => true),
      status: acceptedStatus(),
    };
    const executor = {
      execute: vi.fn(),
      acknowledge: vi.fn(candidateLease),
      terminate: vi.fn(() => true),
    };

    await expect(
      runSpecializedWorkClient(opened, executor, root.signal, {
        transport,
        lifetime: lifetime.signal,
      }),
    ).rejects.toThrow('observer open failed');

    expect(observationSignal.aborted).toBe(true);
    expect(removeRoot).toHaveBeenCalledWith('abort', expect.any(Function));
    expect(removeLifetime).toHaveBeenCalledWith(
      'abort',
      expect.any(Function),
    );
  });

  it('connects a server-issued scope to one client execution and settles its terminal', async () => {
    const opened: SpecializedWorkScopeOpenedEvent = {
      kind: 'specialized-work.scope-opened',
      capability: EXECUTOR_CAPABILITY,
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        target: { kind: 'canvas', canvasTargetId: 'page-1' },
        rootRunId: 'run-1',
      },
    };
    const request: SpecializedWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    const execute = vi.fn(async () => ({
      kind: 'candidate-ready' as const,
      invocationId: 'invocation-1',
      candidate: {
        runId: 'draft-run-1',
        candidateId: 'candidate-1',
        revision: 1,
        revisionDigest: 'digest-1',
      },
    }));
    const transport: SpecializedWorkClientTransport = {
      observe: vi.fn(async () => requests([{ kind: 'execute', request }])),
      settle: vi.fn(async () => true),
      acknowledge: vi.fn(async () => true),
      status: acceptedStatus(),
    };
    const executor = {
      execute,
      acknowledge: vi.fn(candidateLease),
      terminate: vi.fn(() => true),
    };
    const signal = new AbortController().signal;

    await runSpecializedWorkClient(opened, executor, signal, { transport });

    expect(transport.observe).toHaveBeenCalledExactlyOnceWith(
      EXECUTOR_CAPABILITY,
      expect.any(AbortSignal),
    );
    expect(execute).toHaveBeenCalledExactlyOnceWith(
      request,
      expect.any(AbortSignal),
    );
    expect(transport.settle).toHaveBeenCalledExactlyOnceWith(
      EXECUTOR_CAPABILITY,
      await execute.mock.results[0]!.value,
      expect.any(AbortSignal),
    );
    expect(executor.acknowledge).toHaveBeenCalledExactlyOnceWith(
      'invocation-1',
    );
    expect(transport.acknowledge).toHaveBeenCalledExactlyOnceWith(
      EXECUTOR_CAPABILITY,
      'invocation-1',
      expect.any(AbortSignal),
    );
  });

  it('releases settled task bookkeeping while the executor stream remains open', async () => {
    const opened: SpecializedWorkScopeOpenedEvent = {
      kind: 'specialized-work.scope-opened',
      capability: EXECUTOR_CAPABILITY,
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        target: { kind: 'canvas', canvasTargetId: 'page-1' },
        rootRunId: 'run-1',
      },
    };
    const settledTaskCounts: number[] = [];
    const allSettled = Promise.allSettled.bind(Promise);
    const allSettledSpy = vi
      .spyOn(Promise, 'allSettled')
      .mockImplementation(async (values) => {
        const retained = Array.from(values);
        settledTaskCounts.push(retained.length);
        return allSettled(retained);
      });
    let settled = 0;
    const stream = async function* () {
      for (const invocationId of [
        'invocation-1',
        'invocation-2',
        'invocation-3',
      ]) {
        yield {
          kind: 'execute' as const,
          request: {
            invocationId,
            kind: 'canvas-generation' as const,
            prompt: `Design ${invocationId}`,
            model: 'frontier-model',
            scope: opened.scope,
          },
        };
        while (settled === 0 || settledTaskCounts.length !== 0)
          await Promise.resolve();
        settled = 0;
        for (let flush = 0; flush < 6; flush += 1) await Promise.resolve();
      }
    };
    const transport: SpecializedWorkClientTransport = {
      observe: vi.fn(async () => stream()),
      settle: vi.fn(async () => {
        settled = 1;
        return true;
      }),
      acknowledge: vi.fn(async () => true),
      status: acceptedStatus(),
    };
    const executor = {
      execute: vi.fn(async (execution: SpecializedWorkExecutionRequest) => ({
        kind: 'failed' as const,
        invocationId: execution.invocationId,
      })),
      acknowledge: vi.fn(candidateLease),
      terminate: vi.fn(() => true),
    };

    try {
      await runSpecializedWorkClient(
        opened,
        executor,
        new AbortController().signal,
        { transport },
      );
      expect(settledTaskCounts).toEqual([0, 0]);
    } finally {
      allSettledSpy.mockRestore();
    }
  });

  it('keeps the acknowledged preview when root closure loses the executor acknowledgement response', async () => {
    const opened: SpecializedWorkScopeOpenedEvent = {
      kind: 'specialized-work.scope-opened',
      capability: EXECUTOR_CAPABILITY,
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        target: { kind: 'canvas', canvasTargetId: 'page-1' },
        rootRunId: 'run-1',
      },
    };
    const request: SpecializedWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    const mounted = mountedHost(true);
    const connection = new AbortController();
    const acknowledgementStarted = deferred();
    let attempts = 0;
    const transport: SpecializedWorkClientTransport = {
      observe: vi.fn(async () => requests([{ kind: 'execute', request }])),
      settle: vi.fn(async () => true),
      acknowledge: vi.fn(async () => {
        attempts += 1;
        acknowledgementStarted.resolve();
        if (attempts === 1) {
          throw new Error('response lost after server acceptance');
        }
        return true;
      }),
      status: acceptedStatus(),
    };

    const running = runSpecializedWorkClient(
      opened,
      mounted.executor,
      connection.signal,
      { transport },
    );
    await acknowledgementStarted.promise;
    connection.abort('root-closed');
    await running;

    expect(transport.acknowledge).toHaveBeenCalledTimes(1);
    expect(transport.status).toHaveBeenCalledOnce();
    expect(mounted.run.cancel).not.toHaveBeenCalled();
  });

  it('preserves the post-disconnect replay budget after the connected budget is consumed', async () => {
    vi.useFakeTimers();
    try {
      const opened: SpecializedWorkScopeOpenedEvent = {
        kind: 'specialized-work.scope-opened',
        capability: EXECUTOR_CAPABILITY,
        scope: {
          conversationId: 'conversation-1',
          workspaceId: 'workspace-1',
          target: { kind: 'canvas', canvasTargetId: 'page-1' },
          rootRunId: 'run-1',
        },
      };
      const request: SpecializedWorkExecutionRequest = {
        invocationId: 'invocation-1',
        kind: 'canvas-generation',
        prompt: 'Design a launch page',
        model: 'frontier-model',
        scope: opened.scope,
      };
      const mounted = mountedHost(true);
      const connection = new AbortController();
      const acceptedResponseLost = deferred();
      let attempts = 0;
      const transport: SpecializedWorkClientTransport = {
        observe: vi.fn(async () => requests([{ kind: 'execute', request }])),
        settle: vi.fn(async () => true),
        acknowledge: vi.fn(async () => {
          attempts += 1;
          if (attempts < 64) throw new Error('server unavailable');
          if (attempts === 64) {
            acceptedResponseLost.resolve();
            return new Promise<boolean>((_resolve, reject) =>
              connection.signal.addEventListener(
                'abort',
                () => reject(new Error('accepted response lost')),
                { once: true },
              ),
            );
          }
          return true;
        }),
        status: acceptedStatus(),
      };
      const running = runSpecializedWorkClient(
        opened,
        mounted.executor,
        connection.signal,
        { transport },
      );

      await vi.advanceTimersByTimeAsync(6_400);
      await acceptedResponseLost.promise;
      connection.abort('root-closed');
      await vi.runAllTimersAsync();
      await running;

      expect(transport.acknowledge).toHaveBeenCalledTimes(64);
      expect(transport.status).toHaveBeenCalledOnce();
      expect(mounted.run.cancel).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('retires the executor channel before reconciling a quickly lost final connected response', async () => {
    vi.useFakeTimers();
    try {
      const opened: SpecializedWorkScopeOpenedEvent = {
        kind: 'specialized-work.scope-opened',
        capability: EXECUTOR_CAPABILITY,
        scope: {
          conversationId: 'conversation-1',
          workspaceId: 'workspace-1',
          target: { kind: 'canvas', canvasTargetId: 'page-1' },
          rootRunId: 'run-1',
        },
      };
      const request: SpecializedWorkExecutionRequest = {
        invocationId: 'invocation-1',
        kind: 'canvas-generation',
        prompt: 'Design a launch page',
        model: 'frontier-model',
        scope: opened.scope,
      };
      const mounted = mountedHost(true);
      let attempts = 0;
      const transport: SpecializedWorkClientTransport = {
        observe: vi.fn(async () => requests([{ kind: 'execute', request }])),
        settle: vi.fn(async () => true),
        acknowledge: vi.fn(async () => {
          attempts += 1;
          if (attempts <= 64) throw new Error('accepted response lost');
          return true;
        }),
        status: acceptedStatus(),
      };
      const running = runSpecializedWorkClient(
        opened,
        mounted.executor,
        new AbortController().signal,
        { transport },
      );

      await vi.runAllTimersAsync();
      await running;

      expect(transport.acknowledge).toHaveBeenCalledTimes(64);
      expect(transport.status).toHaveBeenCalledOnce();
      expect(mounted.run.cancel).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('retains the preview when every acknowledgement response is lost after server acceptance', async () => {
    vi.useFakeTimers();
    try {
      const opened: SpecializedWorkScopeOpenedEvent = {
        kind: 'specialized-work.scope-opened',
        capability: EXECUTOR_CAPABILITY,
        scope: {
          conversationId: 'conversation-1',
          workspaceId: 'workspace-1',
          target: { kind: 'canvas', canvasTargetId: 'page-1' },
          rootRunId: 'run-1',
        },
      };
      const request: SpecializedWorkExecutionRequest = {
        invocationId: 'invocation-1',
        kind: 'canvas-generation',
        prompt: 'Design a launch page',
        model: 'frontier-model',
        scope: opened.scope,
      };
      const mounted = mountedHost(true);
      let accepted = false;
      const status = vi.fn(async () =>
        accepted ? ('accepted' as const) : ('rejected' as const),
      );
      const transport: SpecializedWorkClientTransport & {
        status: typeof status;
      } = {
        observe: vi.fn(async () => requests([{ kind: 'execute', request }])),
        settle: vi.fn(async () => true),
        acknowledge: vi.fn(async () => {
          accepted = true;
          throw new Error('acknowledgement response lost');
        }),
        status,
      };
      const running = runSpecializedWorkClient(
        opened,
        mounted.executor,
        new AbortController().signal,
        { transport },
      );

      await vi.runAllTimersAsync();
      await running;

      expect(status).toHaveBeenCalled();
      expect(mounted.run.cancel).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not revoke authoritative acceptance when every later status response is also lost', async () => {
    vi.useFakeTimers();
    try {
      const opened: SpecializedWorkScopeOpenedEvent = {
        kind: 'specialized-work.scope-opened',
        capability: EXECUTOR_CAPABILITY,
        scope: {
          conversationId: 'conversation-1',
          workspaceId: 'workspace-1',
          target: { kind: 'canvas', canvasTargetId: 'page-1' },
          rootRunId: 'run-1',
        },
      };
      const request: SpecializedWorkExecutionRequest = {
        invocationId: 'invocation-1',
        kind: 'canvas-generation',
        prompt: 'Design a launch page',
        model: 'frontier-model',
        scope: opened.scope,
      };
      const mounted = mountedHost(true);
      let serverAccepted = false;
      const transport: SpecializedWorkClientTransport = {
        observe: vi.fn(async () => requests([{ kind: 'execute', request }])),
        settle: vi.fn(async () => true),
        acknowledge: vi.fn(async () => {
          serverAccepted = true;
          throw new Error('acknowledgement response lost');
        }),
        status: vi.fn(async () => {
          expect(serverAccepted).toBe(true);
          throw new Error('settlement status response lost');
        }),
      };
      const running = runSpecializedWorkClient(
        opened,
        mounted.executor,
        new AbortController().signal,
        { transport },
      );

      await vi.runAllTimersAsync();
      await running;

      expect(transport.acknowledge).toHaveBeenCalledTimes(64);
      expect(transport.status).toHaveBeenCalledTimes(8);
      expect(mounted.run.cancel).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('rolls back only after settlement status confirms the server never accepted', async () => {
    vi.useFakeTimers();
    try {
      const opened: SpecializedWorkScopeOpenedEvent = {
        kind: 'specialized-work.scope-opened',
        capability: EXECUTOR_CAPABILITY,
        scope: {
          conversationId: 'conversation-1',
          workspaceId: 'workspace-1',
          target: { kind: 'canvas', canvasTargetId: 'page-1' },
          rootRunId: 'run-1',
        },
      };
      const request: SpecializedWorkExecutionRequest = {
        invocationId: 'invocation-1',
        kind: 'canvas-generation',
        prompt: 'Design a launch page',
        model: 'frontier-model',
        scope: opened.scope,
      };
      const mounted = mountedHost(true);
      const status = vi.fn(async () => 'rejected' as const);
      const transport: SpecializedWorkClientTransport & {
        status: typeof status;
      } = {
        observe: vi.fn(async () => requests([{ kind: 'execute', request }])),
        settle: vi.fn(async () => true),
        acknowledge: vi.fn(async () => {
          throw new Error('server never accepted');
        }),
        status,
      };
      const running = runSpecializedWorkClient(
        opened,
        mounted.executor,
        new AbortController().signal,
        { transport },
      );

      await vi.runAllTimersAsync();
      await running;

      expect(status).toHaveBeenCalled();
      expect(mounted.run.cancel).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('rolls back the exact pinned preview after a rejected status despite intervening replay eviction', async () => {
    vi.useFakeTimers();
    try {
      const opened: SpecializedWorkScopeOpenedEvent = {
        kind: 'specialized-work.scope-opened',
        capability: EXECUTOR_CAPABILITY,
        scope: {
          conversationId: 'conversation-1',
          workspaceId: 'workspace-1',
          target: { kind: 'canvas', canvasTargetId: 'page-1' },
          rootRunId: 'run-1',
        },
      };
      const firstRequest: SpecializedWorkExecutionRequest = {
        invocationId: 'invocation-1',
        kind: 'canvas-generation',
        prompt: 'Design a launch page',
        model: 'frontier-model',
        scope: opened.scope,
      };
      const mounted = mountedHost(true, {
        maxEntries: 1,
        maxBytes: 1_000_000,
      });
      const secondRequest: SpecializedWorkExecutionRequest = {
        ...firstRequest,
        invocationId: 'invocation-2',
        prompt: 'Design a pricing page',
        scope: {
          ...firstRequest.scope,
          conversationId: 'conversation-2',
          rootRunId: 'run-2',
        },
      };
      let attemptedInterveningWork = false;
      const transport: SpecializedWorkClientTransport = {
        observe: vi.fn(async () =>
          requests([{ kind: 'execute', request: firstRequest }]),
        ),
        settle: vi.fn(async () => true),
        acknowledge: vi.fn(async () => {
          if (!attemptedInterveningWork) {
            attemptedInterveningWork = true;
            await expect(mounted.host.invoke(secondRequest)).resolves.toEqual({
              kind: 'refused',
              invocationId: 'invocation-2',
              reason: 'active-conflict',
            });
            await expect(mounted.host.invoke(secondRequest)).resolves.toEqual({
              kind: 'refused',
              invocationId: 'invocation-2',
              reason: 'active-conflict',
            });
            expect(mounted.run.start).toHaveBeenCalledTimes(3);
          }
          throw new Error('server never accepted acknowledgement');
        }),
        status: rejectedStatus(),
      };

      const running = runSpecializedWorkClient(
        opened,
        mounted.executor,
        new AbortController().signal,
        { transport },
      );

      await vi.runAllTimersAsync();
      await running;

      expect(transport.status).toHaveBeenCalledOnce();
      expect(mounted.run.cancel).toHaveBeenCalledOnce();
      expect(mounted.run.getState()).toEqual({ kind: 'idle' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('aborts an unapplied acknowledgement when Canvas Cancel invalidates its exact preview', async () => {
    const opened: SpecializedWorkScopeOpenedEvent = {
      kind: 'specialized-work.scope-opened',
      capability: EXECUTOR_CAPABILITY,
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        target: { kind: 'canvas', canvasTargetId: 'page-1' },
        rootRunId: 'run-1',
      },
    };
    const request: SpecializedWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    const mounted = mountedHost(true);
    const acknowledgementStarted = deferred();
    const applyAcknowledgement = deferred();
    let serverApplied = false;
    const transport: SpecializedWorkClientTransport = {
      observe: vi.fn(async () => requests([{ kind: 'execute', request }])),
      settle: vi.fn(async () => true),
      acknowledge: vi.fn(async (_capability, _invocationId, signal) => {
        acknowledgementStarted.resolve();
        await applyAcknowledgement.promise;
        if (signal.aborted) return false;
        serverApplied = true;
        return true;
      }),
      status: acceptedStatus(),
    };
    const running = runSpecializedWorkClient(
      opened,
      mounted.executor,
      new AbortController().signal,
      { transport },
    );

    await acknowledgementStarted.promise;
    mounted.run.cancel();
    applyAcknowledgement.resolve();
    await running;

    expect(serverApplied).toBe(false);
    expect(mounted.run.getState()).toEqual({ kind: 'idle' });
    expect(transport.status).not.toHaveBeenCalled();
  });

  it('aborts replay-session acknowledgement when Canvas Cancel invalidates the shared preview', async () => {
    const opened: SpecializedWorkScopeOpenedEvent = {
      kind: 'specialized-work.scope-opened',
      capability: EXECUTOR_CAPABILITY,
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        target: { kind: 'canvas', canvasTargetId: 'page-1' },
        rootRunId: 'run-1',
      },
    };
    const request: SpecializedWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    const mounted = mountedHost(true);
    const acceptedTransport: SpecializedWorkClientTransport = {
      observe: vi.fn(async () => requests([{ kind: 'execute', request }])),
      settle: vi.fn(async () => true),
      acknowledge: vi.fn(async () => true),
      status: acceptedStatus(),
    };
    await runSpecializedWorkClient(
      opened,
      mounted.executor,
      new AbortController().signal,
      { transport: acceptedTransport },
    );

    const acknowledgementStarted = deferred();
    const applyAcknowledgement = deferred();
    let replayApplied = false;
    const replayTransport: SpecializedWorkClientTransport = {
      observe: vi.fn(async () => requests([{ kind: 'execute', request }])),
      settle: vi.fn(async () => true),
      acknowledge: vi.fn(async (_capability, _invocationId, signal) => {
        acknowledgementStarted.resolve();
        await applyAcknowledgement.promise;
        if (signal.aborted) return false;
        replayApplied = true;
        return true;
      }),
      status: acceptedStatus(),
    };
    const replaying = runSpecializedWorkClient(
      opened,
      mounted.executor,
      new AbortController().signal,
      { transport: replayTransport },
    );

    await acknowledgementStarted.promise;
    mounted.run.cancel();
    applyAcknowledgement.resolve();
    await replaying;

    expect(replayApplied).toBe(false);
    expect(mounted.run.getState()).toEqual({ kind: 'idle' });
  });

  it('disconnects the executor channel when the proposed preview disappears before local commit', async () => {
    const opened: SpecializedWorkScopeOpenedEvent = {
      kind: 'specialized-work.scope-opened',
      capability: EXECUTOR_CAPABILITY,
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        target: { kind: 'canvas', canvasTargetId: 'page-1' },
        rootRunId: 'run-1',
      },
    };
    const request: SpecializedWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    const mounted = mountedHost(true);
    let observationSignal!: AbortSignal;
    const transport: SpecializedWorkClientTransport = {
      observe: vi.fn(async (_capability, signal) => {
        observationSignal = signal;
        return requests([{ kind: 'execute', request }]);
      }),
      settle: vi.fn(async () => {
        mounted.run.cancel();
        return true;
      }),
      acknowledge: vi.fn(async () => true),
      status: acceptedStatus(),
    };

    await runSpecializedWorkClient(
      opened,
      mounted.executor,
      new AbortController().signal,
      { transport },
    );

    expect(observationSignal.aborted).toBe(true);
    expect(transport.acknowledge).not.toHaveBeenCalled();
  });

  it('aborts the executor channel when acknowledgement reconciliation exhausts', async () => {
    vi.useFakeTimers();
    try {
      const opened: SpecializedWorkScopeOpenedEvent = {
        kind: 'specialized-work.scope-opened',
        capability: EXECUTOR_CAPABILITY,
        scope: {
          conversationId: 'conversation-1',
          workspaceId: 'workspace-1',
          target: { kind: 'canvas', canvasTargetId: 'page-1' },
          rootRunId: 'run-1',
        },
      };
      const request: SpecializedWorkExecutionRequest = {
        invocationId: 'invocation-1',
        kind: 'canvas-generation',
        prompt: 'Design a launch page',
        model: 'frontier-model',
        scope: opened.scope,
      };
      const mounted = mountedHost(true);
      const connection = new AbortController();
      const acknowledgementStarted = deferred();
      const forceObserverClose = deferred();
      let observationSignal!: AbortSignal;
      const transport: SpecializedWorkClientTransport = {
        observe: vi.fn(async (_capability, signal) => {
          observationSignal = signal;
          return (async function* () {
            yield { kind: 'execute' as const, request };
            await Promise.race([
              new Promise<void>((resolve) =>
                signal.addEventListener('abort', () => resolve(), {
                  once: true,
                }),
              ),
              forceObserverClose.promise,
            ]);
          })();
        }),
        settle: vi.fn(async () => true),
        acknowledge: vi.fn(async () => {
          acknowledgementStarted.resolve();
          throw new Error('server unavailable');
        }),
        status: rejectedStatus(),
      };
      const running = runSpecializedWorkClient(
        opened,
        mounted.executor,
        connection.signal,
        { transport },
      );
      await acknowledgementStarted.promise;

      await vi.runAllTimersAsync();
      const closedFromExhaustion = observationSignal.aborted;
      if (!closedFromExhaustion) forceObserverClose.resolve();
      await running;

      expect(closedFromExhaustion).toBe(true);
      expect(transport.acknowledge).toHaveBeenCalledTimes(64);
      expect(transport.status).toHaveBeenCalledOnce();
      expect(mounted.run.cancel).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('settles failed when the client execution boundary rejects', async () => {
    const opened: SpecializedWorkScopeOpenedEvent = {
      kind: 'specialized-work.scope-opened',
      capability: EXECUTOR_CAPABILITY,
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        target: { kind: 'canvas', canvasTargetId: 'page-1' },
        rootRunId: 'run-1',
      },
    };
    const request: SpecializedWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    const transport: SpecializedWorkClientTransport = {
      observe: vi.fn(async () => requests([{ kind: 'execute', request }])),
      settle: vi.fn(async () => true),
      acknowledge: vi.fn(async () => true),
      status: acceptedStatus(),
    };
    const executor = {
      execute: vi.fn(async () =>
        Promise.reject(new Error('draft host failed')),
      ),
      acknowledge: vi.fn(candidateLease),
      terminate: vi.fn(() => true),
    };

    await runSpecializedWorkClient(
      opened,
      executor,
      new AbortController().signal,
      { transport },
    );

    expect(transport.settle).toHaveBeenCalledExactlyOnceWith(
      EXECUTOR_CAPABILITY,
      { kind: 'failed', invocationId: 'invocation-1' },
      expect.any(AbortSignal),
    );
  });

  it('cancels the correlated mounted executor when the server sends a forced terminal', async () => {
    const opened: SpecializedWorkScopeOpenedEvent = {
      kind: 'specialized-work.scope-opened',
      capability: EXECUTOR_CAPABILITY,
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        target: { kind: 'canvas', canvasTargetId: 'page-1' },
        rootRunId: 'run-1',
      },
    };
    const request: SpecializedWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    let finish!: (value: Awaited<ReturnType<typeof executor.execute>>) => void;
    const executor = {
      execute: vi.fn(
        () =>
          new Promise<never>((resolve) => {
            finish = resolve;
          }),
      ),
      acknowledge: vi.fn(candidateLease),
      terminate: vi.fn(() => {
        finish({ kind: 'timed-out', invocationId: 'invocation-1' } as never);
        return true;
      }),
    };
    const transport: SpecializedWorkClientTransport = {
      observe: vi.fn(async () =>
        requests([
          { kind: 'execute', request },
          {
            kind: 'terminate',
            invocationId: 'invocation-1',
            terminal: 'timed-out',
          },
        ]),
      ),
      settle: vi.fn(async () => false),
      acknowledge: vi.fn(async () => true),
      status: acceptedStatus(),
    };

    await runSpecializedWorkClient(
      opened,
      executor,
      new AbortController().signal,
      { transport },
    );

    expect(executor.terminate).toHaveBeenCalledWith(
      'invocation-1',
      'timed-out',
    );
  });

  it('rolls back a ready preview when server settlement is not acknowledged', async () => {
    const opened: SpecializedWorkScopeOpenedEvent = {
      kind: 'specialized-work.scope-opened',
      capability: EXECUTOR_CAPABILITY,
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        target: { kind: 'canvas', canvasTargetId: 'page-1' },
        rootRunId: 'run-1',
      },
    };
    const request: SpecializedWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    const executor = {
      execute: vi.fn(async () => ({
        kind: 'candidate-ready' as const,
        invocationId: 'invocation-1',
        candidate: {
          runId: 'run-1',
          candidateId: 'candidate-1',
          revision: 1,
          revisionDigest: 'digest-1',
        },
      })),
      acknowledge: vi.fn(candidateLease),
      terminate: vi.fn(() => true),
    };
    const connection = new AbortController();
    let attempts = 0;
    const transport: SpecializedWorkClientTransport = {
      observe: vi.fn(async () => requests([{ kind: 'execute', request }])),
      settle: vi.fn(async () => {
        attempts += 1;
        if (attempts === 2) connection.abort('disconnected');
        return Promise.reject(new Error('disconnected'));
      }),
      acknowledge: vi.fn(async () => true),
      status: acceptedStatus(),
    };

    await expect(
      runSpecializedWorkClient(opened, executor, connection.signal, {
        transport,
      }),
    ).rejects.toThrow('disconnected');
    expect(executor.acknowledge).not.toHaveBeenCalled();
    expect(executor.terminate).toHaveBeenCalledWith(
      'invocation-1',
      'disconnected',
    );
  });

  it.each(['failed', 'timed-out', 'cancelled', 'disconnected'] as const)(
    'cancels the exact mounted LiveDraftRun for a server %s control',
    async (terminal) => {
      const opened: SpecializedWorkScopeOpenedEvent = {
        kind: 'specialized-work.scope-opened',
        capability: EXECUTOR_CAPABILITY,
        scope: {
          conversationId: 'conversation-1',
          workspaceId: 'workspace-1',
          target: { kind: 'canvas', canvasTargetId: 'page-1' },
          rootRunId: 'run-1',
        },
      };
      const request: SpecializedWorkExecutionRequest = {
        invocationId: 'invocation-1',
        kind: 'canvas-generation',
        prompt: 'Design a launch page',
        model: 'frontier-model',
        scope: opened.scope,
      };
      const mounted = mountedHost();
      const transport: SpecializedWorkClientTransport = {
        observe: vi.fn(async () =>
          requests([
            { kind: 'execute', request },
            {
              kind: 'terminate',
              invocationId: request.invocationId,
              terminal,
            },
          ]),
        ),
        settle: vi.fn(async () => false),
        acknowledge: vi.fn(async () => true),
        status: acceptedStatus(),
      };

      await runSpecializedWorkClient(
        opened,
        mounted.executor,
        new AbortController().signal,
        { transport },
      );

      expect(mounted.run.cancel).toHaveBeenCalledOnce();
    },
  );

  it('removes a real ready preview when its server settlement rejects', async () => {
    const opened: SpecializedWorkScopeOpenedEvent = {
      kind: 'specialized-work.scope-opened',
      capability: EXECUTOR_CAPABILITY,
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        target: { kind: 'canvas', canvasTargetId: 'page-1' },
        rootRunId: 'run-1',
      },
    };
    const request: SpecializedWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    const mounted = mountedHost(true);
    const connection = new AbortController();
    let attempts = 0;
    const transport: SpecializedWorkClientTransport = {
      observe: vi.fn(async () => requests([{ kind: 'execute', request }])),
      settle: vi.fn(async () => {
        attempts += 1;
        if (attempts === 2) connection.abort('disconnected');
        return Promise.reject(new Error('disconnected'));
      }),
      acknowledge: vi.fn(async () => true),
      status: acceptedStatus(),
    };

    await expect(
      runSpecializedWorkClient(opened, mounted.executor, connection.signal, {
        transport,
      }),
    ).rejects.toThrow('disconnected');
    expect(mounted.run.cancel).toHaveBeenCalledOnce();
  });

  it('propagates a nullish settlement rejection without treating it as no failure', async () => {
    const opened: SpecializedWorkScopeOpenedEvent = {
      kind: 'specialized-work.scope-opened',
      capability: EXECUTOR_CAPABILITY,
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        target: { kind: 'canvas', canvasTargetId: 'page-1' },
        rootRunId: 'run-1',
      },
    };
    const request: SpecializedWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    const mounted = mountedHost(true);
    const connection = new AbortController();
    let attempts = 0;
    const transport: SpecializedWorkClientTransport = {
      observe: vi.fn(async () => requests([{ kind: 'execute', request }])),
      settle: vi.fn(async () => {
        attempts += 1;
        if (attempts === 2) connection.abort('disconnected');
        return Promise.reject(undefined);
      }),
      acknowledge: vi.fn(async () => true),
      status: acceptedStatus(),
    };
    let rejected = false;

    try {
      await runSpecializedWorkClient(
        opened,
        mounted.executor,
        connection.signal,
        { transport },
      );
    } catch (error) {
      rejected = true;
      expect(error).toBeUndefined();
    }

    expect(rejected).toBe(true);
    expect(mounted.run.cancel).toHaveBeenCalledOnce();
  });

  it('retries an uncertain ready settlement and keeps the preview when the server replays acceptance', async () => {
    const opened: SpecializedWorkScopeOpenedEvent = {
      kind: 'specialized-work.scope-opened',
      capability: EXECUTOR_CAPABILITY,
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        target: { kind: 'canvas', canvasTargetId: 'page-1' },
        rootRunId: 'run-1',
      },
    };
    const request: SpecializedWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    const mounted = mountedHost(true);
    const settle = vi
      .fn()
      .mockRejectedValueOnce(new Error('response lost after acceptance'))
      .mockRejectedValueOnce(new Error('reconnect response also lost'))
      .mockResolvedValueOnce(true);
    const transport: SpecializedWorkClientTransport = {
      observe: vi.fn(async () => requests([{ kind: 'execute', request }])),
      settle,
      acknowledge: vi.fn(async () => true),
      status: acceptedStatus(),
    };

    await runSpecializedWorkClient(
      opened,
      mounted.executor,
      new AbortController().signal,
      { transport },
    );

    expect(settle).toHaveBeenCalledTimes(3);
    expect(mounted.run.cancel).not.toHaveBeenCalled();
  });

  it('closes a long-lived observer immediately when settlement reconciliation fails', async () => {
    const opened: SpecializedWorkScopeOpenedEvent = {
      kind: 'specialized-work.scope-opened',
      capability: EXECUTOR_CAPABILITY,
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        target: { kind: 'canvas', canvasTargetId: 'page-1' },
        rootRunId: 'run-1',
      },
    };
    const request: SpecializedWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    let observationSignal!: AbortSignal;
    const connection = new AbortController();
    let attempts = 0;
    const transport: SpecializedWorkClientTransport = {
      observe: vi.fn(async (_capability, signal) => {
        observationSignal = signal;
        return (async function* () {
          yield { kind: 'execute' as const, request };
          await new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          );
        })();
      }),
      settle: vi.fn(async () => {
        attempts += 1;
        if (attempts === 2) connection.abort('disconnected');
        return Promise.reject(new Error('offline'));
      }),
      acknowledge: vi.fn(async () => true),
      status: acceptedStatus(),
    };
    const executor = {
      execute: vi.fn(async () => ({
        kind: 'failed' as const,
        invocationId: 'invocation-1',
      })),
      acknowledge: vi.fn(candidateLease),
      terminate: vi.fn(() => true),
    };

    await expect(
      runSpecializedWorkClient(opened, executor, connection.signal, {
        transport,
      }),
    ).rejects.toThrow('offline');
    expect(observationSignal.aborted).toBe(true);
    expect(transport.settle).toHaveBeenCalledTimes(2);
  });

  it('aborts a hanging settlement when the server terminates its invocation', async () => {
    const opened: SpecializedWorkScopeOpenedEvent = {
      kind: 'specialized-work.scope-opened',
      capability: EXECUTOR_CAPABILITY,
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        target: { kind: 'canvas', canvasTargetId: 'page-1' },
        rootRunId: 'run-1',
      },
    };
    const request: SpecializedWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    const started = deferred();
    let settlementSignal!: AbortSignal;
    const transport: SpecializedWorkClientTransport = {
      observe: vi.fn(async () =>
        (async function* () {
          yield { kind: 'execute' as const, request };
          await started.promise;
          yield {
            kind: 'terminate' as const,
            invocationId: request.invocationId,
            terminal: 'timed-out' as const,
          };
        })(),
      ),
      settle: vi.fn(async (_capability, _result, signal) => {
        settlementSignal = signal;
        started.resolve();
        return new Promise<boolean>((_resolve, reject) =>
          signal.addEventListener(
            'abort',
            () => reject(new Error('settlement aborted')),
            { once: true },
          ),
        );
      }),
      acknowledge: vi.fn(async () => true),
      status: acceptedStatus(),
    };
    const executor = {
      execute: vi.fn(async () => ({
        kind: 'failed' as const,
        invocationId: request.invocationId,
      })),
      acknowledge: vi.fn(candidateLease),
      terminate: vi.fn(() => true),
    };

    await runSpecializedWorkClient(
      opened,
      executor,
      new AbortController().signal,
      { transport },
    );

    expect(settlementSignal.aborted).toBe(true);
    expect(executor.terminate).toHaveBeenCalledWith(
      request.invocationId,
      'timed-out',
    );
  });

  it('aborts a hanging settlement when the owning connection disconnects', async () => {
    const opened: SpecializedWorkScopeOpenedEvent = {
      kind: 'specialized-work.scope-opened',
      capability: EXECUTOR_CAPABILITY,
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        target: { kind: 'canvas', canvasTargetId: 'page-1' },
        rootRunId: 'run-1',
      },
    };
    const request: SpecializedWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    const started = deferred();
    const connection = new AbortController();
    let settlementSignal!: AbortSignal;
    const transport: SpecializedWorkClientTransport = {
      observe: vi.fn(async (_capability, signal) =>
        (async function* () {
          yield { kind: 'execute' as const, request };
          await new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          );
        })(),
      ),
      settle: vi.fn(async (_capability, _result, signal) => {
        settlementSignal = signal;
        started.resolve();
        return new Promise<boolean>((_resolve, reject) =>
          signal.addEventListener(
            'abort',
            () => reject(new Error('settlement aborted')),
            { once: true },
          ),
        );
      }),
      acknowledge: vi.fn(async () => true),
      status: acceptedStatus(),
    };
    const executor = {
      execute: vi.fn(async () => ({
        kind: 'failed' as const,
        invocationId: request.invocationId,
      })),
      acknowledge: vi.fn(candidateLease),
      terminate: vi.fn(() => true),
    };
    const running = runSpecializedWorkClient(
      opened,
      executor,
      connection.signal,
      { transport },
    );
    await started.promise;

    connection.abort('disconnected');

    await expect(running).rejects.toThrow('settlement aborted');
    expect(settlementSignal.aborted).toBe(true);
    expect(executor.terminate).toHaveBeenCalledWith(
      request.invocationId,
      'disconnected',
    );
  });

  it('aborts retired reconciliation when the mounted executor lifetime ends', async () => {
    const opened: SpecializedWorkScopeOpenedEvent = {
      kind: 'specialized-work.scope-opened',
      capability: EXECUTOR_CAPABILITY,
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        target: { kind: 'canvas', canvasTargetId: 'page-1' },
        rootRunId: 'run-1',
      },
    };
    const request: SpecializedWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    const mounted = mountedHost(true);
    const lifetime = new AbortController();
    const acknowledgementStarted = deferred();
    let observationSignal!: AbortSignal;
    let acknowledgementSignal!: AbortSignal;
    const transport: SpecializedWorkClientTransport = {
      observe: vi.fn(async (_capability, signal) => {
        observationSignal = signal;
        return (async function* () {
          yield { kind: 'execute' as const, request };
          await new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          );
        })();
      }),
      settle: vi.fn(async () => true),
      acknowledge: vi.fn(async (_capability, _invocationId, signal) => {
        acknowledgementSignal = signal;
        acknowledgementStarted.resolve();
        return new Promise<boolean>((_resolve, reject) =>
          signal.addEventListener(
            'abort',
            () => reject(new Error('executor disposed')),
            { once: true },
          ),
        );
      }),
      status: rejectedStatus(),
    };
    const running = runSpecializedWorkClient(
      opened,
      mounted.executor,
      new AbortController().signal,
      { transport, lifetime: lifetime.signal },
    );
    await acknowledgementStarted.promise;

    lifetime.abort('unmounted');
    await running;

    expect(acknowledgementSignal.aborted).toBe(true);
    expect(observationSignal.aborted).toBe(true);
    expect(mounted.run.cancel).toHaveBeenCalledOnce();
  });
});
