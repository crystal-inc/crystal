import { describe, expect, it, vi } from 'vitest';
import type {
  SpecializedWorkExecutionRequest,
} from '@repo/api-contracts/specialized-work';
import {
  createCanvasWorkExecutor,
  type CanvasWorkExecutorDependencies,
} from '@/features/canvas-work/canvasWorkExecutor';
import type {
  CanvasGenerationOutcome,
  CanvasGenerationRun,
} from '@/features/canvas-work/canvasGenerationRun';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

function request(
  invocationId: string,
  overrides: Partial<SpecializedWorkExecutionRequest> = {},
): SpecializedWorkExecutionRequest {
  return {
    invocationId,
    kind: 'canvas-generation',
    prompt: `Design ${invocationId}`,
    model: 'frontier-model',
    scope: {
      conversationId: 'conversation-1',
      workspaceId: 'workspace-1',
      rootRunId: 'root-run-1',
      target: { kind: 'canvas', canvasTargetId: 'page-1' },
    },
    ...overrides,
  };
}

function createRun(
  execute: CanvasGenerationRun['execute'] = vi.fn(async () => ({
    kind: 'failed' as const,
  })),
): CanvasGenerationRun {
  return {
    execute: vi.fn(execute),
    terminate: vi.fn(() => true),
    reset: vi.fn(async () => undefined),
    dispose: vi.fn(async () => undefined),
  };
}

function createExecutor(
  run: CanvasGenerationRun,
  ownsTarget: CanvasWorkExecutorDependencies['ownsTarget'] = () => true,
) {
  return createCanvasWorkExecutor({ run, ownsTarget });
}

describe('canvas work executor', () => {
  it('rejects a scope outside the active workspace page without starting generation', async () => {
    const run = createRun();
    const executor = createExecutor(
      run,
      (scope) =>
        scope.workspaceId === 'workspace-1' &&
        scope.target.canvasTargetId === 'page-2',
    );

    await expect(executor.execute(request('invocation-1'))).resolves.toEqual({
      kind: 'failed',
      invocationId: 'invocation-1',
    });
    expect(run.execute).not.toHaveBeenCalled();
  });

  it('runs one admitted invocation and maps an applied canvas to completed', async () => {
    const run = createRun(async () => ({
      kind: 'applied',
      proof: {
        runId: 'run-1',
        candidateId: 'candidate-1',
        revision: 2,
        revisionDigest: 'digest-2',
      },
      rootIds: ['root-1'],
    }));
    const executor = createExecutor(run);

    await expect(executor.execute(request('invocation-1'))).resolves.toEqual({
      kind: 'completed',
      invocationId: 'invocation-1',
    });
    expect(run.execute).toHaveBeenCalledExactlyOnceWith({
      prompt: 'Design invocation-1',
      model: 'frontier-model',
    });
  });

  it.each([
    'failed',
    'cancelled',
    'timed-out',
    'disconnected',
  ] as const)('maps a %s generation outcome to the same terminal', async (kind) => {
    const run = createRun(async (): Promise<CanvasGenerationOutcome> => ({
      kind,
    }));
    const executor = createExecutor(run);

    await expect(executor.execute(request('invocation-1'))).resolves.toEqual({
      kind,
      invocationId: 'invocation-1',
    });
  });

  it('replays an identical completion and rejects a conflicting reuse', async () => {
    const run = createRun(async () => ({
      kind: 'applied',
      proof: {
        runId: 'run-1',
        candidateId: 'candidate-1',
        revision: 1,
        revisionDigest: 'digest-1',
      },
      rootIds: ['root-1'],
    }));
    const executor = createExecutor(run);
    const firstRequest = request('invocation-1');

    await expect(executor.execute(firstRequest)).resolves.toEqual({
      kind: 'completed',
      invocationId: 'invocation-1',
    });
    await expect(executor.execute(firstRequest)).resolves.toEqual({
      kind: 'completed',
      invocationId: 'invocation-1',
    });
    await expect(
      executor.execute({ ...firstRequest, prompt: 'Conflicting work' }),
    ).resolves.toEqual({ kind: 'failed', invocationId: 'invocation-1' });
    expect(run.execute).toHaveBeenCalledOnce();
  });

  it('shares an identical active invocation and refuses a different one', async () => {
    const outcome = deferred<CanvasGenerationOutcome>();
    const run = createRun(() => outcome.promise);
    const executor = createExecutor(run);
    const firstRequest = request('invocation-1');

    const first = executor.execute(firstRequest);
    const duplicate = executor.execute(firstRequest);
    await expect(executor.execute(request('invocation-2'))).resolves.toEqual({
      kind: 'refused',
      invocationId: 'invocation-2',
      reason: 'active-conflict',
    });
    expect(run.execute).toHaveBeenCalledOnce();

    outcome.resolve({ kind: 'failed' });
    await expect(first).resolves.toEqual({
      kind: 'failed',
      invocationId: 'invocation-1',
    });
    await expect(duplicate).resolves.toEqual({
      kind: 'failed',
      invocationId: 'invocation-1',
    });
  });

  it.each([
    ['cancelled', 'cancelled'],
    ['failed', 'failed'],
    ['timed-out', 'timed-out'],
    ['disconnected', 'disconnected'],
  ] as const)(
    'passes %s termination through without treating it as another reason',
    (terminal, expected) => {
      const run = createRun(() => new Promise(() => undefined));
      const executor = createExecutor(run);
      void executor.execute(request('invocation-1'));

      expect(executor.terminate('invocation-1', terminal)).toBe(true);
      expect(run.terminate).toHaveBeenCalledExactlyOnceWith(expected);
    },
  );

  it('cancels only the active invocation owned by the exact conversation', () => {
    const run = createRun(() => new Promise(() => undefined));
    const executor = createExecutor(run);
    void executor.execute(request('invocation-1'));

    expect(executor.cancelOwnedBy('conversation-2')).toBe(false);
    expect(run.terminate).not.toHaveBeenCalled();
    expect(executor.cancelOwnedBy('conversation-1')).toBe(true);
    expect(run.terminate).toHaveBeenCalledExactlyOnceWith('cancelled');
  });

  it('maps an abort reason without turning disconnect into cancellation', () => {
    const run = createRun(() => new Promise(() => undefined));
    const executor = createExecutor(run);
    const connection = new AbortController();
    void executor.execute(request('invocation-1'), connection.signal);

    connection.abort('disconnected');

    expect(run.terminate).toHaveBeenCalledExactlyOnceWith('disconnected');
  });

  it('awaits run cleanup and clears replay on reset and dispose', async () => {
    const run = createRun();
    const executor = createExecutor(run);
    await executor.execute(request('invocation-1'));

    await executor.reset();
    await executor.execute(request('invocation-1'));
    await executor.dispose();

    expect(run.reset).toHaveBeenCalledOnce();
    expect(run.dispose).toHaveBeenCalledOnce();
    expect(run.execute).toHaveBeenCalledTimes(2);
  });
});
