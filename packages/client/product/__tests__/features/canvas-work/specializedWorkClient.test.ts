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

describe('specialized canvas work client', () => {
  it('observes, executes, and settles without acknowledgement or a candidate lease', async () => {
    const order: string[] = [];
    const transport: SpecializedWorkClientTransport = {
      observe: vi.fn(async () => {
        order.push('observe');
        return events([{ kind: 'execute', request }]);
      }),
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
        observe: vi.fn(async () =>
          (async function* () {
            yield { kind: 'execute' as const, request };
            await observationOpen;
          })(),
        ),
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
      await vi.advanceTimersByTimeAsync(100);
      await running;

      expect(settle).toHaveBeenCalledTimes(2);
      expect(settle.mock.calls[0]?.slice(0, 2)).toEqual([
        capability,
        terminal,
      ]);
      expect(settle.mock.calls[1]?.slice(0, 2)).toEqual([
        capability,
        terminal,
      ]);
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
      const settle = vi
        .fn()
        .mockRejectedValueOnce(new Error('accepted response was lost'))
        .mockResolvedValueOnce(true);
      const transport: SpecializedWorkClientTransport = {
        observe: vi.fn(async () =>
          events([{ kind: 'execute', request }]),
        ),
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
      await vi.advanceTimersByTimeAsync(100);

      expect(await completed).toEqual({ kind: 'completed' });
      expect(settle).toHaveBeenCalledTimes(2);
      expect(settle.mock.calls[0]?.slice(0, 2)).toEqual([
        capability,
        terminal,
      ]);
      expect(settle.mock.calls[1]?.slice(0, 2)).toEqual([
        capability,
        terminal,
      ]);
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
            observe: vi.fn(async () =>
              events([{ kind: 'execute', request }]),
            ),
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
      for (let tick = 0; tick < 20 && settle.mock.calls.length === 0; tick += 1) {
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
