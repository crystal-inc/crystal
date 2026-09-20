import { describe, expect, it, vi } from 'vitest';
import {
  SpecializedWorkExecutorCapabilitySchema,
  type SpecializedWorkExecutorCapability,
  type SpecializedWorkExecutorEvent,
  type SpecializedWorkExecutionRequest,
  type SpecializedWorkScopeOpenedEvent,
  type SpecializedWorkTerminalResult,
} from '@repo/api-contracts/specialized-work';
import {
  runSpecializedWorkClient,
  type SpecializedWorkClientTransport,
} from '@/features/canvas-work/specializedWorkClient';

const capability = SpecializedWorkExecutorCapabilitySchema.parse(
  'executor-capability-12345678901234567890',
);

const opened: SpecializedWorkScopeOpenedEvent = {
  kind: 'specialized-work.scope-opened',
  capability,
  scope: {
    conversationId: 'conversation-1',
    workspaceId: 'workspace-1',
    rootRunId: 'run-1',
    target: { kind: 'canvas', canvasTargetId: 'page-1' },
  },
};

const request: SpecializedWorkExecutionRequest = {
  invocationId: 'invocation-1',
  kind: 'canvas-generation',
  prompt: 'Design a launch page',
  model: 'frontier-model',
  scope: opened.scope,
};

async function* events(items: readonly SpecializedWorkExecutorEvent[]) {
  yield* items;
}

const scopeRevoked = () =>
  Object.assign(new Error('scope revoked'), {
    code: 'CANVAS_WORK_ACCESS_DENIED',
  });

describe('specialized canvas work client', () => {
  it.each(['CANVAS_WORK_ACCESS_DENIED', 'UNAUTHORIZED', 'FORBIDDEN'])(
    'detaches normally when clean EOF is followed by %s',
    async (code) => {
      vi.useFakeTimers();
      try {
        const observe = vi
          .fn()
          .mockResolvedValueOnce(events([]))
          .mockRejectedValue({ code });
        const executor = { execute: vi.fn(), terminate: vi.fn(() => true) };
        const running = runSpecializedWorkClient(
          opened,
          executor,
          new AbortController().signal,
          {
            transport: { observe, settle: vi.fn(async () => true) },
          },
        );
        await vi.advanceTimersByTimeAsync(100);
        await expect(running).resolves.toBeUndefined();
        await vi.advanceTimersByTimeAsync(1000);
        expect(observe).toHaveBeenCalledTimes(2);
        expect(executor.execute).not.toHaveBeenCalled();
        expect(executor.terminate).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('does not report an aborted settlement as a failure after scope revocation', async () => {
    vi.useFakeTimers();
    try {
      const observe = vi
        .fn()
        .mockResolvedValueOnce(events([{ kind: 'execute', request }]))
        .mockRejectedValue(scopeRevoked());
      const executor = {
        execute: vi.fn(async () => ({
          kind: 'completed' as const,
          invocationId: request.invocationId,
        })),
        terminate: vi.fn(() => false),
      };
      const settle = vi.fn(
        async (
          _capability: SpecializedWorkExecutorCapability,
          _result: SpecializedWorkTerminalResult,
          signal: AbortSignal,
        ) =>
          new Promise<boolean>((_resolve, reject) =>
            signal.addEventListener(
              'abort',
              () => reject(new Error('settlement aborted')),
              { once: true },
            ),
          ),
      );
      const running = runSpecializedWorkClient(
        opened,
        executor,
        new AbortController().signal,
        { transport: { observe, settle } },
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(settle).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(100);
      await expect(running).resolves.toBeUndefined();
      expect(executor.execute).toHaveBeenCalledOnce();
      expect(executor.terminate).toHaveBeenCalledExactlyOnceWith(
        request.invocationId,
        'disconnected',
      );
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reconnects clean EOF to receive later controls without restarting accepted work', async () => {
    vi.useFakeTimers();
    const lifetime = new AbortController();
    let finish!: (result: SpecializedWorkTerminalResult) => void;
    const result = new Promise<SpecializedWorkTerminalResult>((resolve) => {
      finish = resolve;
    });
    const observe = vi
      .fn()
      .mockResolvedValueOnce(events([{ kind: 'execute', request }]))
      .mockResolvedValueOnce(
        events([
          { kind: 'execute', request },
          {
            kind: 'terminate',
            invocationId: request.invocationId,
            terminal: 'cancelled',
          },
        ]),
      )
      .mockRejectedValue(scopeRevoked());
    const executor = {
      execute: vi.fn(() => result),
      terminate: vi.fn((invocationId: string) => {
        finish({ kind: 'cancelled', invocationId });
        return true;
      }),
    };
    const transport = { observe, settle: vi.fn(async () => true) };
    const running = runSpecializedWorkClient(
      opened,
      executor,
      lifetime.signal,
      { transport },
    );
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(executor.execute).toHaveBeenCalledOnce();
      expect(executor.terminate).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(100);
      expect(observe).toHaveBeenCalledTimes(2);
      expect(executor.execute).toHaveBeenCalledOnce();
      expect(executor.terminate).toHaveBeenCalledExactlyOnceWith(
        request.invocationId,
        'cancelled',
      );
      await vi.advanceTimersByTimeAsync(100);
      await expect(running).resolves.toBeUndefined();
      expect(observe).toHaveBeenCalledTimes(3);
      expect(transport.settle).toHaveBeenCalledOnce();
    } finally {
      lifetime.abort();
      finish({ kind: 'cancelled', invocationId: request.invocationId });
      await running.catch(() => {});
      vi.useRealTimers();
    }
  });

  it('reconnects observation without stopping or duplicating an active execution', async () => {
    vi.useFakeTimers();
    try {
      let finish!: (result: SpecializedWorkTerminalResult) => void;
      const result = new Promise<SpecializedWorkTerminalResult>((resolve) => {
        finish = resolve;
      });
      let close!: () => void;
      const held = new Promise<void>((resolve) => {
        close = resolve;
      });
      const observe = vi
        .fn()
        .mockImplementationOnce(async () =>
          (async function* () {
            yield { kind: 'execute', request };
            throw new Error('connection reset');
          })(),
        )
        .mockImplementationOnce(async () =>
          (async function* () {
            yield { kind: 'execute', request };
            await held;
          })(),
        )
        .mockRejectedValue(scopeRevoked());
      const executor = {
        execute: vi.fn(() => result),
        terminate: vi.fn(() => true),
      };
      const transport = {
        observe,
        settle: vi.fn(async () => {
          close();
          return true;
        }),
      };
      const running = runSpecializedWorkClient(
        opened,
        executor,
        new AbortController().signal,
        { transport },
      );
      await vi.advanceTimersByTimeAsync(100);
      expect(observe).toHaveBeenCalledTimes(2);
      expect(executor.execute).toHaveBeenCalledTimes(1);
      expect(executor.terminate).not.toHaveBeenCalled();
      finish({ kind: 'completed', invocationId: request.invocationId });
      await vi.advanceTimersByTimeAsync(100);
      await running;
      expect(transport.settle).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('observes, executes, and settles without acknowledgement or a candidate lease', async () => {
    const order: string[] = [];
    const transport: SpecializedWorkClientTransport = {
      observe: vi
        .fn()
        .mockImplementationOnce(async () => {
          order.push('observe');
          return events([{ kind: 'execute', request }]);
        })
        .mockRejectedValue(scopeRevoked()),
      settle: vi.fn(async () => {
        order.push('settle');
        return true;
      }),
    };
    const executor = {
      execute: vi.fn(async () => {
        order.push('execute');
        return { kind: 'completed' as const, invocationId: 'invocation-1' };
      }),
      terminate: vi.fn(() => true),
    };

    await runSpecializedWorkClient(
      opened,
      executor,
      new AbortController().signal,
      { transport },
    );

    expect(order).toEqual(['observe', 'execute', 'settle']);
    expect(executor.execute).toHaveBeenCalledExactlyOnceWith(
      request,
      expect.any(AbortSignal),
    );
    expect(transport.settle).toHaveBeenCalledExactlyOnceWith(
      capability,
      { kind: 'completed', invocationId: 'invocation-1' },
      expect.any(AbortSignal),
    );
  });

  it('retries the identical settlement after a lost response', async () => {
    vi.useFakeTimers();
    try {
      const terminal = {
        kind: 'completed' as const,
        invocationId: 'invocation-1',
      };
      let releaseObservation!: () => void;
      const observationOpen = new Promise<void>((resolve) => {
        releaseObservation = resolve;
      });
      const settle = vi
        .fn()
        .mockRejectedValueOnce(new Error('accepted response was lost'))
        .mockImplementationOnce(async () => {
          releaseObservation();
          return true;
        });
      const transport: SpecializedWorkClientTransport = {
        observe: vi
          .fn()
          .mockImplementationOnce(async () =>
            (async function* () {
              yield { kind: 'execute' as const, request };
              await observationOpen;
            })(),
          )
          .mockRejectedValue(scopeRevoked()),
        settle,
      };
      const running = runSpecializedWorkClient(
        opened,
        {
          execute: vi.fn(async () => terminal),
          terminate: vi.fn(() => true),
        },
        new AbortController().signal,
        { transport },
      );

      await vi.waitFor(() => expect(settle).toHaveBeenCalledOnce());
      await vi.advanceTimersByTimeAsync(200);
      await running;

      expect(settle).toHaveBeenCalledTimes(2);
      expect(settle.mock.calls[0]?.slice(0, 2)).toEqual([capability, terminal]);
      expect(settle.mock.calls[1]?.slice(0, 2)).toEqual([capability, terminal]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reconciles an accepted-but-lost settlement after observation closes', async () => {
    vi.useFakeTimers();
    try {
      const terminal = {
        kind: 'completed' as const,
        invocationId: 'invocation-1',
      };
      let releaseObservation!: () => void;
      const observationOpen = new Promise<void>((resolve) => {
        releaseObservation = resolve;
      });
      const settle = vi
        .fn()
        .mockRejectedValueOnce(new Error('accepted response was lost'))
        .mockImplementationOnce(async () => {
          releaseObservation();
          return true;
        });
      const transport: SpecializedWorkClientTransport = {
        observe: vi
          .fn()
          .mockResolvedValueOnce(events([{ kind: 'execute', request }]))
          .mockImplementationOnce(async () => {
            await observationOpen;
            return events([]);
          })
          .mockRejectedValue(scopeRevoked()),
        settle,
      };
      const running = runSpecializedWorkClient(
        opened,
        {
          execute: vi.fn(async () => terminal),
          terminate: vi.fn(() => true),
        },
        new AbortController().signal,
        { transport },
      );
      const completed = running.then(
        () => ({ kind: 'completed' as const }),
        (error: unknown) => ({ kind: 'failed' as const, error }),
      );

      await vi.waitFor(() => expect(settle).toHaveBeenCalledOnce());
      await vi.advanceTimersByTimeAsync(200);

      expect(await completed).toEqual({ kind: 'completed' });
      expect(settle).toHaveBeenCalledTimes(2);
      expect(settle.mock.calls[0]?.slice(0, 2)).toEqual([capability, terminal]);
      expect(settle.mock.calls[1]?.slice(0, 2)).toEqual([capability, terminal]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['external connection', 'cancelled'],
    ['executor lifetime', 'executor-disposed'],
  ] as const)(
    'stops settlement reconciliation promptly on %s abort',
    async (source, reason) => {
      const connection = new AbortController();
      const lifetime = new AbortController();
      let rejectSettlement!: (error: unknown) => void;
      let settlementSignal: AbortSignal | undefined;
      const settle = vi.fn(
        async (
          _capability: SpecializedWorkExecutorCapability,
          _terminal: SpecializedWorkTerminalResult,
          signal: AbortSignal,
        ): Promise<boolean> => {
          settlementSignal = signal;
          return new Promise<boolean>((_resolve, reject) => {
            rejectSettlement = reject;
          });
        },
      );
      const running = runSpecializedWorkClient(
        opened,
        {
          execute: vi.fn(async () => ({
            kind: 'completed' as const,
            invocationId: 'invocation-1',
          })),
          terminate: vi.fn(() => true),
        },
        connection.signal,
        {
          lifetime: lifetime.signal,
          transport: {
            observe: vi.fn(async () => events([{ kind: 'execute', request }])),
            settle,
          },
        },
      );
      let outcome: 'pending' | 'resolved' | 'rejected' = 'pending';
      const completed = running.then(
        () => {
          outcome = 'resolved';
        },
        () => {
          outcome = 'rejected';
        },
      );
      for (
        let tick = 0;
        tick < 20 && settle.mock.calls.length === 0;
        tick += 1
      ) {
        await Promise.resolve();
      }
      expect(settle).toHaveBeenCalledOnce();

      if (source === 'external connection') connection.abort(reason);
      else lifetime.abort(reason);
      rejectSettlement(new Error('settlement request aborted'));
      for (let tick = 0; tick < 20 && outcome === 'pending'; tick += 1) {
        await Promise.resolve();
      }

      expect(settlementSignal?.aborted).toBe(true);
      expect(settlementSignal?.reason).toBe(reason);
      expect(outcome).toBe('rejected');
      expect(settle).toHaveBeenCalledOnce();
      await completed;
    },
  );
});
