import { describe, expect, it, vi } from 'vitest';
import type {
  CanvasWorkExecutorEvent,
  CanvasWorkExecutionRequest,
  CanvasWorkScopeOpenedEvent,
} from '@repo/api-contracts/canvas-work';
import {
  runCanvasWorkClient,
  type CanvasWorkClientTransport,
} from '@/features/live-draft/canvasWorkClient';
import { createCanvasWorkHost } from '@/features/live-draft/canvasWorkHost';
import type {
  LiveDraftRunV1,
  LiveDraftStateV1,
} from '@/features/live-draft/liveDraftRun';

async function* requests(items: readonly CanvasWorkExecutorEvent[]) {
  yield* items;
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((next) => { resolve = next; });
  return { promise, resolve };
}

function mountedHost(readyOnStart = false) {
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
      setState({ kind: 'drafting', slots: [], timeline: [] });
      if (readyOnStart) {
        queueMicrotask(() => setState({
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
        }));
      }
      return true;
    }),
    finish: vi.fn(),
    cancel: vi.fn(() => setState({ kind: 'idle' })),
    reset: vi.fn(async () => undefined),
    dispose: vi.fn(),
  };
  const host = createCanvasWorkHost({ run, ownsTarget: () => true });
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
  it('connects a server-issued scope to one client execution and settles its terminal', async () => {
    const opened: CanvasWorkScopeOpenedEvent = {
      kind: 'canvas-work.scope-opened',
      capability: 'opaque-capability',
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        canvasTargetId: 'page-1',
        rootRunId: 'run-1',
      },
    };
    const request: CanvasWorkExecutionRequest = {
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
    const transport: CanvasWorkClientTransport = {
      observe: vi.fn(async () =>
        requests([{ kind: 'execute', request }]),
      ),
      settle: vi.fn(async () => true),
    };
    const executor = {
      execute,
      acknowledge: vi.fn(() => true),
      terminate: vi.fn(() => true),
    };
    const signal = new AbortController().signal;

    await runCanvasWorkClient(opened, executor, signal, transport);

    expect(transport.observe).toHaveBeenCalledExactlyOnceWith(
      'opaque-capability',
      expect.any(AbortSignal),
    );
    expect(execute).toHaveBeenCalledExactlyOnceWith(
      request,
      expect.any(AbortSignal),
    );
    expect(transport.settle).toHaveBeenCalledExactlyOnceWith(
      'opaque-capability',
      await execute.mock.results[0]!.value,
      expect.any(AbortSignal),
    );
    expect(executor.acknowledge).toHaveBeenCalledExactlyOnceWith(
      'invocation-1',
    );
  });

  it('settles failed when the client execution boundary rejects', async () => {
    const opened: CanvasWorkScopeOpenedEvent = {
      kind: 'canvas-work.scope-opened',
      capability: 'opaque-capability',
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        canvasTargetId: 'page-1',
        rootRunId: 'run-1',
      },
    };
    const request: CanvasWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    const transport: CanvasWorkClientTransport = {
      observe: vi.fn(async () =>
        requests([{ kind: 'execute', request }]),
      ),
      settle: vi.fn(async () => true),
    };
    const executor = {
      execute: vi.fn(async () =>
        Promise.reject(new Error('draft host failed')),
      ),
      acknowledge: vi.fn(() => true),
      terminate: vi.fn(() => true),
    };

    await runCanvasWorkClient(
      opened,
      executor,
      new AbortController().signal,
      transport,
    );

    expect(transport.settle).toHaveBeenCalledExactlyOnceWith(
      'opaque-capability',
      { kind: 'failed', invocationId: 'invocation-1' },
      expect.any(AbortSignal),
    );
  });

  it('cancels the correlated mounted executor when the server sends a forced terminal', async () => {
    const opened: CanvasWorkScopeOpenedEvent = {
      kind: 'canvas-work.scope-opened',
      capability: 'opaque-capability',
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        canvasTargetId: 'page-1',
        rootRunId: 'run-1',
      },
    };
    const request: CanvasWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    let finish!: (value: Awaited<ReturnType<typeof executor.execute>>) => void;
    const executor = {
      execute: vi.fn(
        () => new Promise<never>((resolve) => { finish = resolve; }),
      ),
      acknowledge: vi.fn(() => true),
      terminate: vi.fn(() => {
        finish({ kind: 'timed-out', invocationId: 'invocation-1' } as never);
        return true;
      }),
    };
    const transport: CanvasWorkClientTransport = {
      observe: vi.fn(async () => requests([
        { kind: 'execute', request },
        {
          kind: 'terminate',
          invocationId: 'invocation-1',
          terminal: 'timed-out',
        },
      ])),
      settle: vi.fn(async () => false),
    };

    await runCanvasWorkClient(
      opened,
      executor,
      new AbortController().signal,
      transport,
    );

    expect(executor.terminate).toHaveBeenCalledWith(
      'invocation-1',
      'timed-out',
    );
  });

  it('rolls back a ready preview when server settlement is not acknowledged', async () => {
    const opened: CanvasWorkScopeOpenedEvent = {
      kind: 'canvas-work.scope-opened',
      capability: 'opaque-capability',
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        canvasTargetId: 'page-1',
        rootRunId: 'run-1',
      },
    };
    const request: CanvasWorkExecutionRequest = {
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
      acknowledge: vi.fn(() => true),
      terminate: vi.fn(() => true),
    };
    const connection = new AbortController();
    let attempts = 0;
    const transport: CanvasWorkClientTransport = {
      observe: vi.fn(async () =>
        requests([{ kind: 'execute', request }]),
      ),
      settle: vi.fn(async () => {
        attempts += 1;
        if (attempts === 2) connection.abort('disconnected');
        return Promise.reject(new Error('disconnected'));
      }),
    };

    await expect(
      runCanvasWorkClient(
        opened,
        executor,
        connection.signal,
        transport,
      ),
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
      const opened: CanvasWorkScopeOpenedEvent = {
        kind: 'canvas-work.scope-opened',
        capability: 'opaque-capability',
        scope: {
          conversationId: 'conversation-1',
          workspaceId: 'workspace-1',
          canvasTargetId: 'page-1',
          rootRunId: 'run-1',
        },
      };
      const request: CanvasWorkExecutionRequest = {
        invocationId: 'invocation-1',
        kind: 'canvas-generation',
        prompt: 'Design a launch page',
        model: 'frontier-model',
        scope: opened.scope,
      };
      const mounted = mountedHost();
      const transport: CanvasWorkClientTransport = {
        observe: vi.fn(async () => requests([
          { kind: 'execute', request },
          {
            kind: 'terminate',
            invocationId: request.invocationId,
            terminal,
          },
        ])),
        settle: vi.fn(async () => false),
      };

      await runCanvasWorkClient(
        opened,
        mounted.executor,
        new AbortController().signal,
        transport,
      );

      expect(mounted.run.cancel).toHaveBeenCalledOnce();
      expect(mounted.host.hasActiveInvocation()).toBe(false);
    },
  );

  it('removes a real ready preview when its server settlement rejects', async () => {
    const opened: CanvasWorkScopeOpenedEvent = {
      kind: 'canvas-work.scope-opened',
      capability: 'opaque-capability',
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        canvasTargetId: 'page-1',
        rootRunId: 'run-1',
      },
    };
    const request: CanvasWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    const mounted = mountedHost(true);
    const connection = new AbortController();
    let attempts = 0;
    const transport: CanvasWorkClientTransport = {
      observe: vi.fn(async () =>
        requests([{ kind: 'execute', request }]),
      ),
      settle: vi.fn(async () => {
        attempts += 1;
        if (attempts === 2) connection.abort('disconnected');
        return Promise.reject(new Error('disconnected'));
      }),
    };

    await expect(
      runCanvasWorkClient(
        opened,
        mounted.executor,
        connection.signal,
        transport,
      ),
    ).rejects.toThrow('disconnected');
    expect(mounted.run.cancel).toHaveBeenCalledOnce();
    expect(mounted.host.hasActiveInvocation()).toBe(false);
  });

  it('retries an uncertain ready settlement and keeps the preview when the server replays acceptance', async () => {
    const opened: CanvasWorkScopeOpenedEvent = {
      kind: 'canvas-work.scope-opened',
      capability: 'opaque-capability',
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        canvasTargetId: 'page-1',
        rootRunId: 'run-1',
      },
    };
    const request: CanvasWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    const mounted = mountedHost(true);
    const settle = vi.fn()
      .mockRejectedValueOnce(new Error('response lost after acceptance'))
      .mockRejectedValueOnce(new Error('reconnect response also lost'))
      .mockResolvedValueOnce(true);
    const transport: CanvasWorkClientTransport = {
      observe: vi.fn(async () => requests([{ kind: 'execute', request }])),
      settle,
    };

    await runCanvasWorkClient(
      opened,
      mounted.executor,
      new AbortController().signal,
      transport,
    );

    expect(settle).toHaveBeenCalledTimes(3);
    expect(mounted.run.cancel).not.toHaveBeenCalled();
    expect(mounted.host.hasActiveInvocation()).toBe(false);
  });

  it('closes a long-lived observer immediately when settlement reconciliation fails', async () => {
    const opened: CanvasWorkScopeOpenedEvent = {
      kind: 'canvas-work.scope-opened',
      capability: 'opaque-capability',
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        canvasTargetId: 'page-1',
        rootRunId: 'run-1',
      },
    };
    const request: CanvasWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    let observationSignal!: AbortSignal;
    const connection = new AbortController();
    let attempts = 0;
    const transport: CanvasWorkClientTransport = {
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
    };
    const executor = {
      execute: vi.fn(async () => ({
        kind: 'failed' as const,
        invocationId: 'invocation-1',
      })),
      acknowledge: vi.fn(() => true),
      terminate: vi.fn(() => true),
    };

    await expect(
      runCanvasWorkClient(
        opened,
        executor,
        connection.signal,
        transport,
      ),
    ).rejects.toThrow('offline');
    expect(observationSignal.aborted).toBe(true);
    expect(transport.settle).toHaveBeenCalledTimes(2);
  });

  it('aborts a hanging settlement when the server terminates its invocation', async () => {
    const opened: CanvasWorkScopeOpenedEvent = {
      kind: 'canvas-work.scope-opened',
      capability: 'opaque-capability',
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        canvasTargetId: 'page-1',
        rootRunId: 'run-1',
      },
    };
    const request: CanvasWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    const started = deferred();
    let settlementSignal!: AbortSignal;
    const transport: CanvasWorkClientTransport = {
      observe: vi.fn(async () => (async function* () {
        yield { kind: 'execute' as const, request };
        await started.promise;
        yield {
          kind: 'terminate' as const,
          invocationId: request.invocationId,
          terminal: 'timed-out' as const,
        };
      })()),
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
    };
    const executor = {
      execute: vi.fn(async () => ({
        kind: 'failed' as const,
        invocationId: request.invocationId,
      })),
      acknowledge: vi.fn(() => true),
      terminate: vi.fn(() => true),
    };

    await runCanvasWorkClient(
      opened,
      executor,
      new AbortController().signal,
      transport,
    );

    expect(settlementSignal.aborted).toBe(true);
    expect(executor.terminate).toHaveBeenCalledWith(
      request.invocationId,
      'timed-out',
    );
  });

  it('aborts a hanging settlement when the owning connection disconnects', async () => {
    const opened: CanvasWorkScopeOpenedEvent = {
      kind: 'canvas-work.scope-opened',
      capability: 'opaque-capability',
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        canvasTargetId: 'page-1',
        rootRunId: 'run-1',
      },
    };
    const request: CanvasWorkExecutionRequest = {
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'frontier-model',
      scope: opened.scope,
    };
    const started = deferred();
    const connection = new AbortController();
    let settlementSignal!: AbortSignal;
    const transport: CanvasWorkClientTransport = {
      observe: vi.fn(async (_capability, signal) => (async function* () {
        yield { kind: 'execute' as const, request };
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      })()),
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
    };
    const executor = {
      execute: vi.fn(async () => ({
        kind: 'failed' as const,
        invocationId: request.invocationId,
      })),
      acknowledge: vi.fn(() => true),
      terminate: vi.fn(() => true),
    };
    const running = runCanvasWorkClient(
      opened,
      executor,
      connection.signal,
      transport,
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
});
