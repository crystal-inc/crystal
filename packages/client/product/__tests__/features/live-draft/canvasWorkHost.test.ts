import { describe, expect, it, vi } from 'vitest';
import type {
  SpecializedWorkExecutionRequest,
  SpecializedWorkTerminalResult,
} from '@repo/api-contracts/specialized-work';
import {
  createCanvasWorkHost,
  type CanvasWorkDeadlineScheduler,
} from '@/features/live-draft/canvasWorkHost';
import type {
  LiveDraftRunV1,
  LiveDraftStateV1,
} from '@/features/live-draft/liveDraftRun';

const request = (invocationId: string): SpecializedWorkExecutionRequest => ({
  invocationId,
  kind: 'canvas-generation',
  prompt: `Design ${invocationId}`,
  model: 'frontier-model',
  scope: {
    conversationId: 'conversation-1',
    workspaceId: 'workspace-1',
    target: { kind: 'canvas', canvasTargetId: 'page-1' },
    rootRunId: 'root-run-1',
  },
});

function createRun() {
  let state: LiveDraftStateV1 = { kind: 'idle' };
  const listeners = new Set<() => void>();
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
      state = { kind: 'drafting', slots: [], timeline: [] };
      listeners.forEach((listener) => listener());
      return true;
    }),
    finish: vi.fn(),
    cancel: vi.fn(() => {
      state = { kind: 'idle' };
      listeners.forEach((listener) => listener());
    }),
    reset: vi.fn(async () => undefined),
    dispose: vi.fn(),
  };
  return {
    run,
    setState(next: LiveDraftStateV1) {
      state = next;
      listeners.forEach((listener) => listener());
    },
  };
}

function createHost(run: LiveDraftRunV1) {
  return createCanvasWorkHost({ run, ownsTarget: () => true });
}

function expectKind<Kind extends SpecializedWorkTerminalResult['kind']>(
  result: SpecializedWorkTerminalResult,
  kind: Kind,
): asserts result is Extract<SpecializedWorkTerminalResult, { kind: Kind }> {
  expect(result.kind).toBe(kind);
}

describe('canvas work host', () => {
  it('starts one LiveDraftRun for duplicate/reconnected logical invocations and replays its real ready proof', async () => {
    const draft = createRun();
    const host = createHost(draft.run);

    const first = host.invoke(request('invocation-1'));
    const duplicate = host.invoke(request('invocation-1'));
    expect(draft.run.start).toHaveBeenCalledExactlyOnceWith(
      'Design invocation-1',
      'frontier-model',
    );

    draft.setState({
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
        runId: 'run-1',
        candidateId: 'candidate-1',
        revision: 3,
        revisionDigest: 'digest-3',
      },
      committing: false,
      timeline: [],
    });

    const expected = {
      kind: 'candidate-ready',
      invocationId: 'invocation-1',
      candidate: {
        runId: 'run-1',
        candidateId: 'candidate-1',
        revision: 3,
        revisionDigest: 'digest-3',
      },
    } as const;
    await expect(first).resolves.toEqual(expected);
    await expect(duplicate).resolves.toEqual(expected);
    expect(host.acknowledge('invocation-1')).not.toBeNull();
    await expect(host.invoke(request('invocation-1'))).resolves.toEqual(
      expected,
    );
    expect(draft.run.start).toHaveBeenCalledTimes(1);
    expect(draft.run.finish).not.toHaveBeenCalled();
  });

  it('keeps a ready preview cancellable until the server acknowledges settlement', async () => {
    const draft = createRun();
    const host = createHost(draft.run);
    const outcome = host.invoke(request('invocation-1'));

    draft.setState({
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
        runId: 'run-1',
        candidateId: 'candidate-1',
        revision: 1,
        revisionDigest: 'digest-1',
      },
      committing: false,
      timeline: [],
    });
    await outcome;

    expect(host.terminate('invocation-1', 'disconnected')).toBe(true);
    expect(draft.run.cancel).toHaveBeenCalledOnce();
  });

  it('refuses acknowledgement when the published preview is no longer the renderable revision', async () => {
    const draft = createRun();
    const host = createHost(draft.run);
    const outcome = host.invoke(request('invocation-1'));

    draft.setState({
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
        runId: 'run-1',
        candidateId: 'candidate-1',
        revision: 1,
        revisionDigest: 'digest-1',
      },
      committing: false,
      timeline: [],
    });
    await outcome;
    draft.setState({ kind: 'idle' });

    expect(host.acknowledge('invocation-1')).toBeNull();
    expect(draft.run.cancel).toHaveBeenCalledOnce();
  });

  it('refuses a different active invocation instead of queueing or retargeting it', async () => {
    const draft = createRun();
    const host = createHost(draft.run);

    const active = host.invoke(request('invocation-1'));
    await expect(host.invoke(request('invocation-2'))).resolves.toEqual({
      kind: 'refused',
      invocationId: 'invocation-2',
      reason: 'active-conflict',
    });
    expect(draft.run.start).toHaveBeenCalledTimes(1);

    host.terminate('invocation-1', 'cancelled');
    await active;
  });

  it('maps a draft failure to a retained failed terminal', async () => {
    const draft = createRun();
    const host = createHost(draft.run);
    const outcome = host.invoke(request('invocation-1'));

    draft.setState({ kind: 'failed' });

    await expect(outcome).resolves.toEqual({
      kind: 'failed',
      invocationId: 'invocation-1',
    });
    await expect(host.invoke(request('invocation-1'))).resolves.toEqual({
      kind: 'failed',
      invocationId: 'invocation-1',
    });
    expect(draft.run.start).toHaveBeenCalledTimes(1);
  });

  it.each(['cancelled', 'disconnected'] as const)(
    'settles %s and cancels the exact active draft without an orphan',
    async (terminal) => {
      const draft = createRun();
      const host = createHost(draft.run);
      const outcome = host.invoke(request('invocation-1'));

      expect(host.terminate('invocation-1', terminal)).toBe(true);

      await expect(outcome).resolves.toEqual({
        kind: terminal,
        invocationId: 'invocation-1',
      });
      expect(draft.run.cancel).toHaveBeenCalledTimes(1);
    },
  );

  it('observes the existing Canvas Cancel action as the invocation terminal', async () => {
    const draft = createRun();
    const host = createHost(draft.run);
    const outcome = host.invoke(request('invocation-1'));

    draft.run.cancel();

    await expect(outcome).resolves.toEqual({
      kind: 'cancelled',
      invocationId: 'invocation-1',
    });
  });

  it.each([
    ['timed-out', 'timed-out'],
    ['disconnected', undefined],
  ] as const)(
    'maps an executor abort to %s and clears the client-owned run',
    async (kind, reason) => {
      const draft = createRun();
      const host = createHost(draft.run);
      const execution = new AbortController();
      const outcome = host.invoke(request('invocation-1'), execution.signal);

      execution.abort(reason);

      await expect(outcome).resolves.toEqual({
        kind,
        invocationId: 'invocation-1',
      });
      expect(draft.run.cancel).toHaveBeenCalledTimes(1);
    },
  );

  it('times out through the injected deadline and cleans the draft', async () => {
    const draft = createRun();
    let expire!: () => void;
    const scheduler: CanvasWorkDeadlineScheduler = {
      schedule: vi.fn((_delay, listener) => {
        expire = listener;
        return vi.fn();
      }),
    };
    const host = createCanvasWorkHost({
      run: draft.run,
      ownsTarget: () => true,
      timeoutMs: 12_000,
      scheduler,
    });
    const outcome = host.invoke(request('invocation-1'));

    expire();

    await expect(outcome).resolves.toEqual({
      kind: 'timed-out',
      invocationId: 'invocation-1',
    });
    expect(scheduler.schedule).toHaveBeenCalledWith(
      12_000,
      expect.any(Function),
    );
    expect(draft.run.cancel).toHaveBeenCalledTimes(1);
  });

  it('does not let a delayed old rollback cancel a newer admitted invocation', async () => {
    const draft = createRun();
    const host = createHost(draft.run);
    const first = host.invoke(request('invocation-1'));
    draft.setState({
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
        runId: 'run-1',
        candidateId: 'candidate-1',
        revision: 1,
        revisionDigest: 'digest-1',
      },
      committing: false,
      timeline: [],
    });
    await first;
    expect(host.acknowledge('invocation-1')).not.toBeNull();

    draft.run.cancel();
    const second = host.invoke(request('invocation-2'));
    const secondCandidate = {
      kind: 'candidate-ready' as const,
      invocationId: 'invocation-2',
      candidate: {
        runId: 'run-1',
        candidateId: 'candidate-1',
        revision: 1,
        revisionDigest: 'digest-1',
      },
    };
    draft.setState({
      kind: 'ready',
      candidate: {
        kind: 'candidate',
        candidateId: 'candidate-1',
        rootIds: ['root-2'],
        operations: [],
        snapshot: {},
        resources: {},
      },
      projection: secondCandidate.candidate,
      committing: false,
      timeline: [],
    });
    await expect(second).resolves.toEqual(secondCandidate);
    expect(host.acknowledge('invocation-2')).not.toBeNull();

    expect(host.terminate('invocation-1', 'disconnected')).toBe(true);
    expect(draft.run.cancel).toHaveBeenCalledTimes(1);
    await expect(host.invoke(request('invocation-2'))).resolves.toEqual(
      secondCandidate,
    );
    expect(draft.run.start).toHaveBeenCalledTimes(2);
  });

  it('does not let a reused invocation id change its work payload', async () => {
    const draft = createRun();
    const host = createHost(draft.run);
    const active = host.invoke(request('invocation-1'));

    const mismatched = await host.invoke({
      ...request('invocation-1'),
      prompt: 'A different operation under the same identity',
    });

    expectKind(mismatched, 'failed');
    expect(draft.run.start).toHaveBeenCalledTimes(1);
    await expect(active).resolves.toEqual({
      kind: 'failed',
      invocationId: 'invocation-1',
    });
    expect(draft.run.cancel).toHaveBeenCalledTimes(1);
  });

  it('fails a dispatch whose server-bound target is not the mounted canvas', async () => {
    const draft = createRun();
    const host = createCanvasWorkHost({
      run: draft.run,
      ownsTarget: (scope) => scope.target.canvasTargetId === 'page-2',
    });

    await expect(host.invoke(request('invocation-1'))).resolves.toEqual({
      kind: 'failed',
      invocationId: 'invocation-1',
    });
    expect(draft.run.start).not.toHaveBeenCalled();
  });

  it('bounds retained duplicate replay by entry and prompt-byte budgets', async () => {
    const draft = createRun();
    const host = createCanvasWorkHost({
      run: draft.run,
      ownsTarget: () => true,
      replay: { maxEntries: 2, maxBytes: 40 },
    });
    for (const invocationId of [
      'invocation-1',
      'invocation-2',
      'invocation-3',
    ]) {
      const outcome = host.invoke(request(invocationId));
      draft.setState({ kind: 'failed' });
      await outcome;
    }
    expect(draft.run.start).toHaveBeenCalledTimes(3);

    const evicted = host.invoke(request('invocation-1'));
    draft.setState({ kind: 'failed' });
    await evicted;

    expect(draft.run.start).toHaveBeenCalledTimes(4);
  });

  it('charges terminal proof bytes against the exact replay budget', async () => {
    const firstRequest = request('invocation-1');
    const failed = {
      kind: 'failed' as const,
      invocationId: firstRequest.invocationId,
    };
    const exactBytes = new TextEncoder().encode(
      JSON.stringify(firstRequest) + JSON.stringify(failed),
    ).byteLength;

    const retainedDraft = createRun();
    const retained = createCanvasWorkHost({
      run: retainedDraft.run,
      ownsTarget: () => true,
      replay: { maxEntries: 1, maxBytes: exactBytes },
    });
    const retainedOutcome = retained.invoke(firstRequest);
    retainedDraft.setState({ kind: 'failed' });
    await retainedOutcome;
    await retained.invoke(firstRequest);
    expect(retainedDraft.run.start).toHaveBeenCalledOnce();

    const overflowDraft = createRun();
    const overflow = createCanvasWorkHost({
      run: overflowDraft.run,
      ownsTarget: () => true,
      replay: { maxEntries: 1, maxBytes: exactBytes - 1 },
    });
    const overflowOutcome = overflow.invoke(firstRequest);
    overflowDraft.setState({ kind: 'failed' });
    await overflowOutcome;
    const replayed = overflow.invoke(firstRequest);
    overflowDraft.setState({ kind: 'failed' });
    await replayed;
    expect(overflowDraft.run.start).toHaveBeenCalledTimes(2);
  });

  it('releases a rolled-back candidate from the replay byte budget', async () => {
    const draft = createRun();
    const firstRequest = request('invocation-1');
    const firstCandidate = {
      kind: 'candidate-ready' as const,
      invocationId: 'invocation-1',
      candidate: {
        runId: 'run-1',
        candidateId: 'candidate-1',
        revision: 1,
        revisionDigest: 'digest-1',
      },
    };
    const host = createCanvasWorkHost({
      run: draft.run,
      ownsTarget: () => true,
      replay: {
        maxEntries: 2,
        maxBytes: new TextEncoder().encode(
          JSON.stringify(firstRequest) + JSON.stringify(firstCandidate),
        ).byteLength,
      },
    });
    const first = host.invoke(firstRequest);
    draft.setState({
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
        runId: 'run-1',
        candidateId: 'candidate-1',
        revision: 1,
        revisionDigest: 'digest-1',
      },
      committing: false,
      timeline: [],
    });
    await expect(first).resolves.toEqual(firstCandidate);
    expect(host.acknowledge('invocation-1')).not.toBeNull();
    expect(host.terminate('invocation-1', 'disconnected')).toBe(true);

    const secondRequest = request('invocation-2');
    const second = host.invoke(secondRequest);
    draft.setState({ kind: 'failed' });
    await second;
    const replayed = host.invoke(secondRequest);
    draft.setState({ kind: 'failed' });
    await expect(replayed).resolves.toEqual({
      kind: 'failed',
      invocationId: 'invocation-2',
    });

    expect(draft.run.start).toHaveBeenCalledTimes(2);
  });

  it('lets later terminals replay after the user removes a pinned preview', async () => {
    const draft = createRun();
    const host = createCanvasWorkHost({
      run: draft.run,
      ownsTarget: () => true,
      replay: { maxEntries: 1, maxBytes: 1_000_000 },
    });
    const first = host.invoke(request('invocation-1'));
    draft.setState({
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
        runId: 'run-1',
        candidateId: 'candidate-1',
        revision: 1,
        revisionDigest: 'digest-1',
      },
      committing: false,
      timeline: [],
    });
    await first;
    expect(host.acknowledge('invocation-1')).not.toBeNull();

    draft.run.cancel();
    const later = host.invoke(request('invocation-2'));
    draft.setState({ kind: 'failed' });
    await later;
    const duplicate = host.invoke(request('invocation-2'));
    expect(draft.run.start).toHaveBeenCalledTimes(2);
    await expect(duplicate).resolves.toEqual({
      kind: 'failed',
      invocationId: 'invocation-2',
    });
  });

  it('refuses to commit a ready preview whose proof cannot fit the replay budget', async () => {
    const draft = createRun();
    const invocation = request('invocation-1');
    const candidate = {
      kind: 'candidate-ready' as const,
      invocationId: 'invocation-1',
      candidate: {
        runId: 'run-1',
        candidateId: 'candidate-1',
        revision: 1,
        revisionDigest: 'digest-1',
      },
    };
    const recordBytes = new TextEncoder().encode(
      JSON.stringify(invocation) + JSON.stringify(candidate),
    ).byteLength;
    const host = createCanvasWorkHost({
      run: draft.run,
      ownsTarget: () => true,
      replay: { maxEntries: 1, maxBytes: recordBytes - 1 },
    });
    const outcome = host.invoke(invocation);
    draft.setState({
      kind: 'ready',
      candidate: {
        kind: 'candidate',
        candidateId: 'candidate-1',
        rootIds: ['root-1'],
        operations: [],
        snapshot: {},
        resources: {},
      },
      projection: candidate.candidate,
      committing: false,
      timeline: [],
    });

    await expect(outcome).resolves.toEqual(candidate);
    expect(host.acknowledge('invocation-1')).toBeNull();
    expect(draft.run.cancel).toHaveBeenCalledOnce();
  });

  it('clears replay ownership while leaving the cheap host reusable after cleanup', async () => {
    const draft = createRun();
    const host = createHost(draft.run);
    const outcome = host.invoke(request('invocation-1'));
    draft.setState({ kind: 'failed' });
    await outcome;

    host.dispose();

    const restarted = host.invoke(request('invocation-1'));
    draft.setState({ kind: 'failed' });
    await expect(restarted).resolves.toEqual({
      kind: 'failed',
      invocationId: 'invocation-1',
    });
    expect(draft.run.start).toHaveBeenCalledTimes(2);
  });
});
