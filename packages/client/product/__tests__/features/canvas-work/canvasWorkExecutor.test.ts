import { describe, expect, it, vi } from 'vitest';
import type {
  SpecializedWorkExecutionRequest,
  CanvasWorkReport,
} from '@repo/api-contracts/specialized-work';
import {
  createCanvasWorkExecutor,
  type CanvasWorkExecutorDependencies,
} from '@/features/canvas-work/canvasWorkExecutor';
import type {
  CanvasWorkOutcome,
  CanvasWorkRun,
} from '@/features/canvas-work/canvasWorkRun';

const unavailableReport: CanvasWorkReport = {
  completion: 'unverified',
  requirementCoverage: 'unavailable',
  missingRequirements: null,
  visualVerification: 'unavailable',
  resultIds: [],
  diagnosticIds: [],
  humanReviewRequirementIds: [],
};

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
  execute: CanvasWorkRun['execute'] = vi.fn(async () => ({
    kind: 'failed' as const,
  })),
): CanvasWorkRun {
  return {
    execute: vi.fn(execute),
    terminate: vi.fn(() => true),
    reset: vi.fn(async () => undefined),
    dispose: vi.fn(async () => undefined),
  };
}

function createExecutor(
  run: CanvasWorkRun,
  ownsTarget: CanvasWorkExecutorDependencies['ownsTarget'] = () => true,
) {
  return createCanvasWorkExecutor({ run, ownsTarget });
}

describe('canvas work executor', () => {
  it('forwards cancellation to generation before admission can begin', async () => {
    const controller = new AbortController();
    const run = createRun();
    await createExecutor(run).execute(
      request('invocation-1'),
      controller.signal,
    );
    expect(run.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        signal: controller.signal,
      }),
    );
  });
  it('routes steering only to the conversation owning the active target', async () => {
    const pending = deferred<CanvasWorkOutcome>();
    const run = createRun(() => pending.promise);
    run.steer = vi.fn(async () => 'accepted' as const);
    const executor = createExecutor(run);
    const done = executor.execute(request('invocation-1'));
    await expect(
      executor.steerOwnedBy('another-conversation', 'Change it'),
    ).resolves.toBe('unavailable');
    expect(run.steer).not.toHaveBeenCalled();
    await expect(
      executor.steerOwnedBy('conversation-1', 'Change the hero'),
    ).resolves.toBe('accepted');
    expect(run.steer).toHaveBeenCalledWith('Change the hero');
    pending.resolve({ kind: 'cancelled' });
    await done;
    await expect(
      executor.steerOwnedBy('conversation-1', 'Late message'),
    ).resolves.toBe('unavailable');
  });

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

  it('preserves a failed design report through task settlement and replay', async () => {
    const outcome: CanvasWorkOutcome = {
      kind: 'failed',
      failure: {
        runId: 'run-1',
        code: 'FAILED_NO_COMMIT',
        canonicalChange: 'none',
        report: {
          completion: 'unverified',
          requirementCoverage: 'unavailable',
          missingRequirements: null,
          visualVerification: 'unavailable',
          resultIds: ['candidate-set-1'],
          diagnosticIds: ['BUTTON_LABEL_REQUIRES_EXPLICIT_TEXT_CHILD'],
          humanReviewRequirementIds: [],
        },
      },
    };
    const run = createRun(async () => outcome);
    const executor = createExecutor(run);
    const invocation = request('invocation-1');
    await expect(executor.execute(invocation)).resolves.toEqual({
      ...outcome,
      invocationId: 'invocation-1',
    });
    await expect(executor.execute(invocation)).resolves.toEqual({
      ...outcome,
      invocationId: 'invocation-1',
    });
    expect(run.execute).toHaveBeenCalledOnce();
  });

  it('preserves persistence evidence without claiming the complete brief was satisfied', async () => {
    const run = createRun(async () => ({
      kind: 'committed',
      runId: 'run-1',
      committedRevision: 'revision-2',
      report: unavailableReport,
    }));
    const executor = createExecutor(run);

    await expect(executor.execute(request('invocation-1'))).resolves.toEqual({
      kind: 'committed',
      invocationId: 'invocation-1',
      runId: 'run-1',
      committedRevision: 'revision-2',
      report: {
        completion: 'unverified',
        requirementCoverage: 'unavailable',
        missingRequirements: null,
        visualVerification: 'unavailable',
        resultIds: [],
        diagnosticIds: [],
        humanReviewRequirementIds: [],
      },
    });
    expect(run.execute).toHaveBeenCalledExactlyOnceWith({
      invocationId: 'invocation-1',
      rootRunId: 'root-run-1',
      canvasTargetId: 'page-1',
      conversationId: 'conversation-1',
      prompt: 'Design invocation-1',
      model: 'frontier-model',
    });
  });

  it.each(['preview-ready', 'partial-valid', 'committed'] as const)(
    'preserves %s and its unavailable coverage through the executor',
    async (kind) => {
      const report = {
        completion:
          kind === 'partial-valid'
            ? ('partial' as const)
            : ('unverified' as const),
        requirementCoverage: 'unavailable' as const,
        missingRequirements: null,
        visualVerification: 'unavailable' as const,
        resultIds: ['result-1'],
        diagnosticIds: ['diagnostic-1'],
        humanReviewRequirementIds: ['review-1'],
      };
      const executor = createExecutor(
        createRun(async () => ({ kind, runId: 'run-1', report })),
      );
      await expect(executor.execute(request('invocation-1'))).resolves.toEqual({
        kind,
        invocationId: 'invocation-1',
        runId: 'run-1',
        report,
      });
    },
  );

  it.each(['failed', 'cancelled', 'timed-out', 'disconnected'] as const)(
    'maps a %s generation outcome to the same terminal',
    async (kind) => {
      const run = createRun(
        async (): Promise<CanvasWorkOutcome> => ({
          kind,
        }),
      );
      const executor = createExecutor(run);

      await expect(executor.execute(request('invocation-1'))).resolves.toEqual({
        kind,
        invocationId: 'invocation-1',
      });
    },
  );

  it('replays an identical completion and rejects a conflicting reuse', async () => {
    const run = createRun(async () => ({
      kind: 'committed',
      runId: 'run-1',
      committedRevision: 'revision-2',
      report: unavailableReport,
    }));
    const executor = createExecutor(run);
    const firstRequest = request('invocation-1');

    await expect(executor.execute(firstRequest)).resolves.toEqual({
      kind: 'committed',
      invocationId: 'invocation-1',
      runId: 'run-1',
      committedRevision: 'revision-2',
      report: {
        completion: 'unverified',
        requirementCoverage: 'unavailable',
        missingRequirements: null,
        visualVerification: 'unavailable',
        resultIds: [],
        diagnosticIds: [],
        humanReviewRequirementIds: [],
      },
    });
    await expect(executor.execute(firstRequest)).resolves.toEqual({
      kind: 'committed',
      invocationId: 'invocation-1',
      runId: 'run-1',
      committedRevision: 'revision-2',
      report: {
        completion: 'unverified',
        requirementCoverage: 'unavailable',
        missingRequirements: null,
        visualVerification: 'unavailable',
        resultIds: [],
        diagnosticIds: [],
        humanReviewRequirementIds: [],
      },
    });
    await expect(
      executor.execute({ ...firstRequest, prompt: 'Conflicting work' }),
    ).resolves.toEqual({ kind: 'failed', invocationId: 'invocation-1' });
    expect(run.execute).toHaveBeenCalledOnce();
  });

  it('shares an identical active invocation and refuses a different one', async () => {
    const outcome = deferred<CanvasWorkOutcome>();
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

it('uses restored ownership only with no active invocation and never falls back for a foreign active conversation', async () => {
  const pending = deferred<CanvasWorkOutcome>();
  const run = createRun(() => pending.promise);
  run.steerRestoredOwnedBy = vi.fn(async () => 'accepted' as const);
  const executor = createExecutor(run);
  await expect(
    executor.steerOwnedBy('restored-owner', 'Recover'),
  ).resolves.toBe('accepted');
  expect(run.steerRestoredOwnedBy).toHaveBeenCalledExactlyOnceWith(
    'restored-owner',
    'Recover',
  );
  const done = executor.execute(request('invocation-new'));
  await expect(
    executor.steerOwnedBy('restored-owner', 'Do not reroute'),
  ).resolves.toBe('unavailable');
  await expect(
    executor.steerOwnedBy('conversation-1', 'Missing active steer'),
  ).resolves.toBe('unavailable');
  expect(run.steerRestoredOwnedBy).toHaveBeenCalledTimes(1);
  pending.resolve({ kind: 'cancelled' });
  await done;
});
