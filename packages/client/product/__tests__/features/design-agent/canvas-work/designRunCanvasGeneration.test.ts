import { describe, expect, it, vi } from 'vitest';
import { createDesignRunCanvasGeneration } from '@/features/design-agent/canvas-work/designRunCanvasGeneration';
import type {
  DesignRunSessionStateV2,
  DesignRunSessionV2,
} from '@/features/design-agent/designRunSession';
import type { DesignRunStartOptionsV2 } from '@/features/design-agent/ui/types';

const digest = (fill: string) => `sha256:${fill.repeat(64)}`;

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

function idleState(): DesignRunSessionStateV2 {
  return {
    scope: { workspaceId: 'workspace-1', documentId: 'document-1' },
    phase: 'IDLE',
    requestId: null,
    runId: null,
    viewState: null,
    connectionStatus: null,
    pendingCommandIds: [],
    retryableCommandIds: [],
    lastCommandReceipt: null,
    viewCount: 1,
    viewReady: true,
    failure: null,
  };
}

/** A session whose state the test drives by hand. */
function fakeSession() {
  let state = idleState();
  const listeners = new Set<() => void>();
  const dispatchCommand = vi.fn(async () => ({
    accepted: true,
    commandId: 'command-1',
  }));
  const session = {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start: vi.fn(),
    restore: vi.fn(),
    commandAvailability: () => ({ enabled: true, reason: null }),
    dispatchCommand,
    retryCommand: vi.fn(),
    acquireView: vi.fn(async () => undefined),
    disposeView: vi.fn(),
    disposeApplication: vi.fn(),
  } as unknown as DesignRunSessionV2;
  return {
    session,
    dispatchCommand,
    set(next: Partial<DesignRunSessionStateV2>) {
      state = { ...state, ...next };
      for (const listener of [...listeners]) listener();
    },
  };
}

function activeView(overrides: Record<string, unknown> = {}) {
  return {
    runId: 'run-1',
    outcome: null,
    authoritativeCommit: null,
    ...overrides,
  } as unknown as NonNullable<DesignRunSessionStateV2['viewState']>;
}

function source(
  fake: ReturnType<typeof fakeSession>,
  options: {
    readiness?: 'READY' | 'LOADING' | 'POLICY_FAILED';
    start?: (input: unknown) => boolean | Promise<boolean>;
  } = {},
) {
  const start = vi.fn(options.start ?? (() => true));
  return {
    start,
    source: {
      session: fake.session,
      getSnapshot: () => ({
        startReadiness: {
          status: options.readiness ?? ('READY' as const),
          message: null,
        },
        startOptions: startOptions(),
        evidence: {
          selected: [],
          available: [],
          onSelect: () => undefined,
          onRemove: () => undefined,
        },
      }),
      start,
    },
  };
}

describe('design-run canvas generation', () => {
  it.each(['signal', 'terminate'] as const)(
    'keeps a completed proposal available for human review after the agent connection ends (%s)',
    async (ending) => {
      const fake = fakeSession();
      const { source: run, start } = source(fake);
      const generation = createDesignRunCanvasGeneration(run);
      const controller = new AbortController();
      const outcome = generation.execute({
        prompt: 'A rectangle',
        model: 'luna',
        signal: controller.signal,
      });
      await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
      fake.set({
        phase: 'ACTIVE',
        runId: 'run-1',
        viewState: activeView({ pendingInteraction: { kind: 'APPROVAL' } }),
      });
      if (ending === 'signal') controller.abort('disconnected');
      else generation.terminate('disconnected');
      await outcome;
      expect(fake.dispatchCommand).not.toHaveBeenCalled();
      expect(fake.session.getState().viewState?.pendingInteraction?.kind).toBe(
        'APPROVAL',
      );
    },
  );
  it('starts a design run for the agent prompt with the published defaults and settles on the server commit', async () => {
    const fake = fakeSession();
    const { source: run, start } = source(fake);
    const generation = createDesignRunCanvasGeneration(run);

    const outcome = generation.execute({
      prompt: 'A pricing page',
      model: 'ignored',
    });
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(start.mock.calls[0]![0]).toMatchObject({
      prompt: 'A pricing page',
      destination: { kind: 'NEW_ARTBOARD', parentId: null },
      autonomy: 'DRAFT',
      latencyPriority: 'BALANCED',
      requestedDiversity: 'MEDIUM',
      explanationDepth: 'EXPANDED',
      evidenceIds: [],
    });

    fake.set({ phase: 'ACTIVE', runId: 'run-1', viewState: activeView() });
    fake.set({
      viewState: activeView({
        authoritativeCommit: {
          transactionId: 'transaction-1',
          committedRevision: 'revision-9',
        },
      }),
    });
    await expect(outcome).resolves.toEqual({
      kind: 'committed',
      runId: 'run-1',
      transactionId: 'transaction-1',
      committedRevision: 'revision-9',
    });
  });

  it('reports a discarded design as cancelled and a run that could not finish as failed', async () => {
    const fake = fakeSession();
    const generation = createDesignRunCanvasGeneration(source(fake).source);

    const rejected = generation.execute({ prompt: 'One', model: 'm' });
    await vi.waitFor(() => expect(fake.session.getState().phase).toBe('IDLE'));
    fake.set({ phase: 'ACTIVE', viewState: activeView() });
    fake.set({
      phase: 'TERMINAL',
      viewState: activeView({ outcome: { code: 'REJECTED' } }),
    });
    await expect(rejected).resolves.toEqual({ kind: 'cancelled' });

    fake.set({ phase: 'IDLE', viewState: null });
    const blocked = generation.execute({ prompt: 'Two', model: 'm' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    fake.set({ phase: 'ACTIVE', viewState: activeView({ runId: 'run-2' }) });
    fake.set({
      phase: 'TERMINAL',
      viewState: activeView({ runId: 'run-2', outcome: { code: 'BLOCKED' } }),
    });
    await expect(blocked).resolves.toEqual({ kind: 'failed' });
  });

  it('cancels the run on the server when the agent terminates the work', async () => {
    const fake = fakeSession();
    const generation = createDesignRunCanvasGeneration(source(fake).source);
    const outcome = generation.execute({ prompt: 'Three', model: 'm' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    fake.set({ phase: 'ACTIVE', viewState: activeView() });

    expect(generation.terminate('cancelled')).toBe(true);
    await expect(outcome).resolves.toEqual({ kind: 'cancelled' });
    expect(fake.dispatchCommand).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'CANCEL' }),
    );
    expect(generation.terminate('cancelled')).toBe(false);
  });

  it('fails without starting when the document never becomes startable', async () => {
    const fake = fakeSession();
    const { source: run, start } = source(fake, { readiness: 'POLICY_FAILED' });
    const generation = createDesignRunCanvasGeneration(run, {
      readinessTimeoutMs: 50,
    });
    await expect(
      generation.execute({ prompt: 'Four', model: 'm' }),
    ).resolves.toEqual({ kind: 'failed' });
    expect(start).not.toHaveBeenCalled();
  });

  it('refuses a second invocation while one is in flight', async () => {
    const fake = fakeSession();
    const generation = createDesignRunCanvasGeneration(source(fake).source);
    const first = generation.execute({ prompt: 'Five', model: 'm' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(
      generation.execute({ prompt: 'Six', model: 'm' }),
    ).resolves.toEqual({ kind: 'failed' });
    await generation.dispose();
    await expect(first).resolves.toEqual({ kind: 'disconnected' });
  });
});
