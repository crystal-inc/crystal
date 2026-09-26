import { bindDesignRunConversation } from '@/features/design-agent/runtime/designRunConversationOwnership';
import { useDesignApprovalMode } from '@/features/design-agent/ui/designApprovalMode';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDesignRunCanvasGeneration } from '@/features/design-agent/canvas-work/designRunCanvasGeneration';
import type {
  DesignRunSessionStateV2,
  DesignRunSessionV2,
} from '@/features/design-agent/runtime/designRunSession';
import type { DesignRunStartOptionsV2 } from '@/features/design-agent/ui/types';

const digest = (fill: string) => `sha256:${fill.repeat(64)}`;

/** `authoringOptions` null: a policy published before crystal authoring. */
function startOptions(
  authoringOptions:
    | DesignRunStartOptionsV2['policy']['authoringOptions']
    | null = ['candidate', 'crystal'],
): DesignRunStartOptionsV2 {
  return {
    policy: {
      ...(authoringOptions ? { authoringOptions } : {}),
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
    readiness?: 'READY' | 'LOADING' | 'POLICY_FAILED' | 'DOCUMENT_UNAVAILABLE';
    start?: (input: unknown) => boolean | Promise<boolean>;
    options?: DesignRunStartOptionsV2;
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
        startOptions: options.options ?? startOptions(),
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

afterEach(() => {
  useDesignApprovalMode.setState({ preferred: 'accept', runs: {} });
  vi.useRealTimers();
});

describe('design-run canvas generation', () => {
  it.each(['cancelled', 'failed', 'timed-out', 'disconnected'] as const)(
    'retains the caller abort reason %s during admission',
    async (reason) => {
      const fake = fakeSession();
      const { source: run, start } = source(fake, { readiness: 'LOADING' });
      const generation = createDesignRunCanvasGeneration(run);
      const controller = new AbortController();
      const result = generation.execute({
        prompt: 'A page',
        model: 'm',
        signal: controller.signal,
      });
      controller.abort(reason);
      await expect(result).resolves.toEqual({ kind: reason });
      expect(start).not.toHaveBeenCalled();
    },
  );

  it('waits for an authoritative cancellation outcome after its receipt before completing reset', async () => {
    const fake = fakeSession();
    let acceptCancel!: () => void;
    fake.dispatchCommand.mockImplementation(
      () =>
        new Promise((resolve) => {
          acceptCancel = () =>
            resolve({ accepted: true, commandId: 'cancel-1' });
        }),
    );
    const { source: run, start } = source(fake);
    const generation = createDesignRunCanvasGeneration(run);
    const result = generation.execute({ prompt: 'A page', model: 'm' });
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    fake.set({ phase: 'ACTIVE', runId: 'run-1', viewState: activeView() });
    let resetCompleted = false;
    const resetting = generation.reset().then(() => {
      resetCompleted = true;
    });
    await Promise.resolve();
    expect(resetCompleted).toBe(false);
    acceptCancel();
    await new Promise((resolve) => setImmediate(resolve));
    expect(resetCompleted).toBe(false);
    fake.set({
      phase: 'TERMINAL',
      viewState: activeView({ outcome: { code: 'CANCELLED_NO_COMMIT' } }),
    });
    await resetting;
    await expect(result).resolves.toEqual({ kind: 'cancelled' });
  });

  it.each(['terminate', 'signal', 'reset', 'dispose'] as const)(
    'prevents admission when %s ends the invocation while readiness is loading',
    async (ending) => {
      vi.useFakeTimers();
      const fake = fakeSession();
      const options = { readiness: 'LOADING' as 'LOADING' | 'READY' };
      const { source: run, start } = source(fake, options);
      const generation = createDesignRunCanvasGeneration(run);
      const controller = new AbortController();
      const result = generation.execute({
        prompt: 'Create a page',
        model: 'm',
        signal: controller.signal,
      });
      if (ending === 'signal') controller.abort('cancelled');
      else if (ending === 'terminate')
        expect(generation.terminate('cancelled')).toBe(true);
      else await generation[ending]();
      options.readiness = 'READY';
      await vi.advanceTimersByTimeAsync(100);
      expect(start).not.toHaveBeenCalled();
      await expect(result).resolves.toEqual({
        kind: ending === 'dispose' ? 'disconnected' : 'cancelled',
      });
      if (ending === 'dispose') {
        await expect(
          generation.execute({ prompt: 'Too late', model: 'm' }),
        ).resolves.toEqual({ kind: 'disconnected' });
        expect(start).not.toHaveBeenCalled();
      }
    },
  );

  it.each(['terminate', 'signal'] as const)(
    'cancels a late accepted server start after %s',
    async (ending) => {
      const fake = fakeSession();
      let accept!: () => void;
      fake.dispatchCommand.mockImplementation(async () => {
        // Production dispatch publishes command progress synchronously.
        fake.set({ pendingCommandIds: ['cancel-1'] });
        return { accepted: true, commandId: 'cancel-1' };
      });
      const pending = new Promise<void>((resolve) => {
        accept = resolve;
      });
      const { source: run, start } = source(fake, {
        start: async () => {
          await pending;
          fake.set({
            phase: 'ACTIVE',
            runId: 'run-1',
            viewState: activeView(),
          });
          return true;
        },
      });
      const generation = createDesignRunCanvasGeneration(run);
      const controller = new AbortController();
      const result = generation.execute({
        prompt: 'Create a page',
        model: 'm',
        signal: controller.signal,
      });
      await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
      if (ending === 'signal') controller.abort('cancelled');
      else if (ending === 'terminate')
        expect(generation.terminate('cancelled')).toBe(true);
      accept();
      await vi.waitFor(() =>
        expect(fake.dispatchCommand).toHaveBeenCalledOnce(),
      );
      fake.set({
        phase: 'TERMINAL',
        viewState: activeView({ outcome: { code: 'CANCELLED_NO_COMMIT' } }),
      });
      await expect(result).resolves.toEqual({
        kind: 'cancelled',
      });
      expect(fake.dispatchCommand).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ kind: 'CANCEL' }),
      );
    },
  );

  it('does not cancel a late accepted start when its view disconnects', async () => {
    const fake = fakeSession();
    let accept!: () => void;
    const pending = new Promise<void>((resolve) => {
      accept = resolve;
    });
    const { source: run, start } = source(fake, {
      start: async () => {
        await pending;
        fake.set({ phase: 'ACTIVE', runId: 'run-1', viewState: activeView() });
        return true;
      },
    });
    const generation = createDesignRunCanvasGeneration(run);
    const result = generation.execute({ prompt: 'Create a page', model: 'm' });
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    await generation.dispose();
    accept();
    await expect(result).resolves.toEqual({ kind: 'disconnected' });
    expect(fake.dispatchCommand).not.toHaveBeenCalled();
    expect(fake.session.getState().phase).toBe('ACTIVE');
  });

  it('steers only its owned active design run and reports authoritative rejection', async () => {
    const fake = fakeSession();
    const { source: run, start } = source(fake);
    const generation = createDesignRunCanvasGeneration(run);
    await expect(generation.steer?.('Change the hero')).resolves.toBe(
      'unavailable',
    );
    const outcome = generation.execute({
      prompt: 'Create a page',
      model: 'gpt-5.6-luna',
    });
    await vi.waitFor(() => expect(start).toHaveBeenCalled());
    fake.set({
      phase: 'ACTIVE',
      viewState: activeView({ allowedCommands: ['STEER'] }),
    });
    await expect(generation.steer?.('  Change the hero  ')).resolves.toBe(
      'accepted',
    );
    expect(fake.dispatchCommand).toHaveBeenCalledWith({
      kind: 'STEER',
      userText: 'Change the hero',
    });
    fake.dispatchCommand.mockResolvedValueOnce({
      accepted: false,
      commandId: 'command-2',
    });
    await expect(generation.steer?.('Change the footer')).resolves.toBe(
      'rejected',
    );
    fake.set({
      phase: 'ACTIVE',
      viewState: activeView({
        runId: 'another-run',
        allowedCommands: ['STEER'],
      }),
    });
    await expect(generation.steer?.('Do not touch another run')).resolves.toBe(
      'unavailable',
    );
    await generation.dispose();
    await outcome;
  });

  it('captures the approval mode for this run and clears it when execution settles', async () => {
    const fake = fakeSession();
    const { source: run, start } = source(fake);
    useDesignApprovalMode.getState().choose('full');
    const generation = createDesignRunCanvasGeneration(run);
    const outcome = generation.execute({
      prompt: 'Create a page',
      model: 'gpt-5.6-luna',
    });
    await vi.waitFor(() => expect(start).toHaveBeenCalled());
    useDesignApprovalMode.getState().choose('accept');
    fake.set({ phase: 'ACTIVE', runId: 'run-1', viewState: activeView() });
    expect(useDesignApprovalMode.getState().runs['run-1']?.mode).toBe('full');
    expect(start.mock.calls[0]?.[0]).toMatchObject({
      autonomy: 'DRAFT',
      applicationMode: 'LIVE',
    });
    generation.terminate('cancelled');
    expect(useDesignApprovalMode.getState().runs['run-1']?.mode).toBe('full');
    fake.set({
      phase: 'TERMINAL',
      viewState: activeView({ outcome: { code: 'CANCELLED_NO_COMMIT' } }),
    });
    await outcome;
    expect(useDesignApprovalMode.getState().runs['run-1']).toBeUndefined();
  });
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
      model: 'gpt-5.6-luna',
      invocationId: 'invocation-1',
      rootRunId: 'root-run-1',
      conversationId: 'conversation-1',
    });
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(start.mock.calls[0]![0]).toMatchObject({
      prompt: 'A pricing page',
      requestedModel: 'gpt-5.6-luna',
      canvasInvocation: {
        invocationId: 'invocation-1',
        rootRunId: 'root-run-1',
        conversationId: 'conversation-1',
      },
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
  });

  it.each([
    ['PREVIEW_READY', 'preview-ready', 'unverified'],
    ['PARTIAL_VALID', 'partial-valid', 'partial'],
  ])(
    'preserves %s without claiming application or full completion',
    async (code, kind, completion) => {
      const fake = fakeSession();
      const { source: run, start } = source(fake);
      const generation = createDesignRunCanvasGeneration(run);
      const result = generation.execute({
        prompt: 'A complete website',
        model: 'm',
      });
      await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
      fake.set({
        phase: 'TERMINAL',
        viewState: activeView({
          outcome: {
            code,
            resultIds: ['result-1'],
            diagnosticIds: ['diagnostic-1'],
            humanReviewRequirementIds: ['review-1'],
          },
        }),
      });
      await expect(result).resolves.toMatchObject({
        kind,
        runId: 'run-1',
        report: {
          completion,
          requirementCoverage: 'unavailable',
          missingRequirements: null,
          visualVerification: 'unavailable',
          resultIds: ['result-1'],
          diagnosticIds: ['diagnostic-1'],
          humanReviewRequirementIds: ['review-1'],
        },
      });
    },
  );

  it('does not claim a canvas commit for a non-design resource commit', async () => {
    const fake = fakeSession();
    const { source: run, start } = source(fake);
    const generation = createDesignRunCanvasGeneration(run);
    const result = generation.execute({ prompt: 'Create a page', model: 'm' });
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    fake.set({
      phase: 'TERMINAL',
      viewState: activeView({
        outcome: {
          code: 'COMMITTED',
          payload: { kind: 'NON_DESIGN_RESOURCE_COMMIT' },
        },
      }),
    });
    await expect(result).resolves.toEqual({ kind: 'failed' });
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
    await expect(blocked).resolves.toMatchObject({
      kind: 'failed',
      failure: { runId: 'run-2', code: 'BLOCKED', canonicalChange: 'unknown' },
    });
  });

  it.each(['NOT_STARTED', 'UNKNOWN'])(
    'preserves authoritative failure diagnostics and %s persistence evidence',
    async (canonicalKind) => {
      const fake = fakeSession();
      const { source: run, start } = source(fake);
      const result = createDesignRunCanvasGeneration(run).execute({
        prompt: 'Create a page',
        model: 'm',
      });
      await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
      fake.set({
        phase: 'TERMINAL',
        viewState: activeView({
          outcome: {
            code: 'FAILED_NO_COMMIT',
            diagnosticIds: [
              'CANDIDATE_COMPILER_REJECTED: BUTTON_LABEL_REQUIRES_EXPLICIT_TEXT_CHILD',
            ],
            resultIds: ['candidate-set-1'],
            canonicalVersionTruth: { kind: canonicalKind },
          },
        }),
      });
      await expect(result).resolves.toMatchObject({
        kind: 'failed',
        failure: {
          runId: 'run-1',
          code: 'FAILED_NO_COMMIT',
          canonicalChange: canonicalKind === 'NOT_STARTED' ? 'none' : 'unknown',
          report: {
            completion: 'unverified',
            requirementCoverage: 'unavailable',
            diagnosticIds: [
              'CANDIDATE_COMPILER_REJECTED: BUTTON_LABEL_REQUIRES_EXPLICIT_TEXT_CHILD',
            ],
            resultIds: ['candidate-set-1'],
            missingRequirements: null,
          },
        },
      });
    },
  );

  it('cancels the run on the server when the agent terminates the work', async () => {
    const fake = fakeSession();
    const generation = createDesignRunCanvasGeneration(source(fake).source);
    const outcome = generation.execute({ prompt: 'Three', model: 'm' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    fake.set({ phase: 'ACTIVE', viewState: activeView() });

    expect(generation.terminate('cancelled')).toBe(true);
    const settled = vi.fn();
    void outcome.then(settled);
    await new Promise((resolve) => setImmediate(resolve));
    expect(settled).not.toHaveBeenCalled();
    fake.set({
      phase: 'TERMINAL',
      viewState: activeView({ outcome: { code: 'CANCELLED_NO_COMMIT' } }),
    });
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
    ).resolves.toMatchObject({
      kind: 'failed',
      failure: {
        runId: null,
        code: 'START_POLICY_UNAVAILABLE',
        canonicalChange: 'none',
      },
    });
    expect(start).not.toHaveBeenCalled();
  });

  it.each([
    ['DOCUMENT_UNAVAILABLE', 'DOCUMENT_NOT_SYNCED'],
    ['LOADING', 'START_POLICY_TIMEOUT'],
  ] as const)(
    'reports %s when rectangle admission times out before any run starts',
    async (readiness, code) => {
      vi.useFakeTimers();
      const fake = fakeSession();
      const { source: run, start } = source(fake, { readiness });
      const generation = createDesignRunCanvasGeneration(run);
      const result = generation.execute({
        prompt: 'add rect to canvas',
        model: 'gpt-5.6-luna',
      });
      await vi.advanceTimersByTimeAsync(30_000);
      await expect(result).resolves.toMatchObject({
        kind: 'failed',
        failure: {
          runId: null,
          code,
          canonicalChange: 'none',
        },
      });
      expect(start).not.toHaveBeenCalled();
    },
  );

  it('starts once the document reconnects during admission', async () => {
    vi.useFakeTimers();
    const fake = fakeSession();
    const options = {
      readiness: 'DOCUMENT_UNAVAILABLE' as 'DOCUMENT_UNAVAILABLE' | 'READY',
    };
    const { source: run, start } = source(fake, options);
    const generation = createDesignRunCanvasGeneration(run);
    const result = generation.execute({
      prompt: 'add rect to canvas',
      model: 'gpt-5.6-luna',
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(start).not.toHaveBeenCalled();
    options.readiness = 'READY';
    await vi.advanceTimersByTimeAsync(100);
    expect(start).toHaveBeenCalledOnce();
    fake.set({
      phase: 'TERMINAL',
      viewState: activeView({ outcome: { code: 'REJECTED' } }),
    });
    await expect(result).resolves.toEqual({ kind: 'cancelled' });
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

it('steers a restored run only for its persisted conversation and matching bound document', async () => {
  const saved = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  });
  const original = fakeSession();
  bindDesignRunConversation(
    original.session,
    'run-restored',
    'conversation-owner',
  );
  const restored = fakeSession();
  restored.set({
    phase: 'ACTIVE',
    runId: 'run-restored',
    viewState: activeView({
      runId: 'run-restored',
      workspaceId: 'workspace-1',
      documentId: 'document-1',
      allowedCommands: ['STEER'],
    }),
  });
  const generation = createDesignRunCanvasGeneration(source(restored).source);
  try {
    await expect(
      generation.steerRestoredOwnedBy?.(
        'conversation-other',
        'Change the hero',
      ),
    ).resolves.toBe('unavailable');
    expect(restored.dispatchCommand).not.toHaveBeenCalled();
    await expect(
      generation.steerRestoredOwnedBy?.(
        'conversation-owner',
        '  Change the hero  ',
      ),
    ).resolves.toBe('accepted');
    expect(restored.dispatchCommand).toHaveBeenCalledExactlyOnceWith({
      kind: 'STEER',
      userText: 'Change the hero',
    });
    vi.spyOn(restored.session, 'commandAvailability').mockReturnValueOnce({
      enabled: false,
      reason: 'RUN_UNAVAILABLE',
    });
    await expect(
      generation.steerRestoredOwnedBy?.(
        'conversation-owner',
        'Revoked authority',
      ),
    ).resolves.toBe('rejected');
    expect(restored.dispatchCommand).toHaveBeenCalledTimes(1);
    restored.set({ runId: 'another-run' });
    await expect(
      generation.steerRestoredOwnedBy?.('conversation-owner', 'Mismatched run'),
    ).resolves.toBe('unavailable');
    restored.set({ runId: 'run-restored' });
    await generation.dispose();
    await expect(
      generation.steerRestoredOwnedBy?.(
        'conversation-owner',
        'Disposed adapter',
      ),
    ).resolves.toBe('unavailable');
    const rebound = createDesignRunCanvasGeneration(source(restored).source);
    restored.set({
      viewState: activeView({
        runId: 'run-restored',
        workspaceId: 'workspace-1',
        documentId: 'other-document',
        allowedCommands: ['STEER'],
      }),
    });
    await expect(
      rebound.steerRestoredOwnedBy?.('conversation-owner', 'Wrong document'),
    ).resolves.toBe('unavailable');
    expect(restored.dispatchCommand).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(['unverified', 'partial'] as const)(
  'reports persisted LIVE layers with %s completion rather than no commit',
  async (completion) => {
    const fake = fakeSession();
    const { source: run, start } = source(fake);
    const result = createDesignRunCanvasGeneration(run).execute({
      prompt: 'Create a page',
      model: 'm',
    });
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    fake.set({
      phase: 'TERMINAL',
      viewState: activeView({
        outcome: {
          code: 'LIVE_APPLIED',
          canonicalVersionTruth: {
            kind: 'LIVE_APPLIED',
            application: {
              applicationId: 'saved-checkpoint-1',
              serverSequence: 42,
            },
          },
          payload: {
            kind: 'LIVE_APPLICATION',
            completion,
            stopReason: completion === 'partial' ? 'failed' : 'completed',
          },
          diagnosticIds:
            completion === 'partial' ? ['FINAL_VALIDATION_FAILED'] : [],
        },
      }),
    });
    await expect(result).resolves.toMatchObject({
      kind: 'committed',
      runId: 'run-1',
      transactionId: 'saved-checkpoint-1',
      committedRevision: '42',
      report: {
        completion,
        requirementCoverage: 'unavailable',
        visualVerification: 'unavailable',
      },
    });
  },
);

it('retains acknowledged LIVE persistence in the agent result when the transport stops', async () => {
  const fake = fakeSession();
  const { source: run, start } = source(fake);
  const generation = createDesignRunCanvasGeneration(run);
  const result = generation.execute({ prompt: 'Create a page', model: 'm' });
  await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
  fake.set({
    phase: 'ACTIVE',
    runId: 'run-1',
    viewState: activeView({
      activeCheckpoint: {
        liveApplication: { applicationId: 'saved-1', serverSequence: 17 },
      },
    }),
  });
  generation.terminate('disconnected');
  await expect(result).resolves.toMatchObject({
    kind: 'committed',
    transactionId: 'saved-1',
    committedRevision: '17',
    report: { completion: 'partial' },
  });
});

it('can detach the view while an earlier Stop is still awaiting an authoritative outcome', async () => {
  const fake = fakeSession();
  const { source: run, start } = source(fake);
  const generation = createDesignRunCanvasGeneration(run);
  const result = generation.execute({ prompt: 'Page', model: 'm' });
  await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
  fake.set({ phase: 'ACTIVE', runId: 'run-1', viewState: activeView() });
  generation.terminate('cancelled');
  const detached = vi.fn();
  const disposing = generation.dispose().then(detached);
  await new Promise((resolve) => setImmediate(resolve));
  const completedBeforeTerminal = detached.mock.calls.length;
  fake.set({
    phase: 'TERMINAL',
    viewState: activeView({ outcome: { code: 'CANCELLED_NO_COMMIT' } }),
  });
  await disposing;
  const ending = await result;
  expect(completedBeforeTerminal).toBe(1);
  expect(ending).toEqual({ kind: 'disconnected' });
  expect(fake.dispatchCommand).toHaveBeenCalledTimes(1);
});

it('detaches promptly when Stop is followed by disposal during an unconfirmed admission', async () => {
  const fake = fakeSession();
  let accept!: () => void;
  const pending = new Promise<void>((resolve) => {
    accept = resolve;
  });
  const { source: run, start } = source(fake, {
    start: async () => {
      await pending;
      fake.set({ phase: 'ACTIVE', runId: 'run-1', viewState: activeView() });
      return true;
    },
  });
  const generation = createDesignRunCanvasGeneration(run);
  const result = generation.execute({ prompt: 'Page', model: 'm' });
  await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
  generation.terminate('cancelled');
  const detached = vi.fn();
  const disposing = generation.dispose().then(detached);
  await new Promise((resolve) => setImmediate(resolve));
  const completedBeforeAdmission = detached.mock.calls.length;
  accept();
  await vi.waitFor(() => expect(fake.dispatchCommand).toHaveBeenCalledOnce());
  fake.set({
    phase: 'TERMINAL',
    viewState: activeView({ outcome: { code: 'CANCELLED_NO_COMMIT' } }),
  });
  await disposing;
  await result;
  expect(completedBeforeAdmission).toBe(1);
});

it('retains terminal verification even when an authoritative commit is already present', async () => {
  const fake = fakeSession();
  const { source: run, start } = source(fake);
  const result = createDesignRunCanvasGeneration(run).execute({
    prompt: 'Create a page',
    model: 'm',
  });
  await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
  const verification = {
    checkpointHash: `sha256:${'a'.repeat(64)}`,
    requirements: { measured: 16, satisfied: 16, unverified: 0, missing: [] },
    visual: { required: 3, inspected: 3, unavailableReasons: [] },
  };
  fake.set({
    phase: 'TERMINAL',
    viewState: activeView({
      authoritativeCommit: { transactionId: 'tx', committedRevision: '5' },
      outcome: {
        code: 'LIVE_APPLIED',
        canonicalVersionTruth: {
          kind: 'LIVE_APPLIED',
          application: { applicationId: 'tx', serverSequence: 5 },
        },
        payload: {
          kind: 'LIVE_APPLICATION',
          completion: 'complete',
          stopReason: 'completed',
          verification,
        },
      },
    }),
  });
  await expect(result).resolves.toMatchObject({
    kind: 'committed',
    report: {
      completion: 'complete',
      requirementCoverage: 'measured',
      visualVerification: 'inspected',
      verification,
    },
  });
});

describe('crystal canvas work', () => {
  const crystalOutcome = (
    stopReason: 'completed' | 'cancelled' | 'failed',
  ) => ({
    code: 'CRYSTAL_APPLIED',
    resultIds: [],
    diagnosticIds: [],
    humanReviewRequirementIds: [],
    derivedCanonicalVersionChanged: true,
    payload: {
      kind: 'CRYSTAL_APPLICATION',
      createdRootIds: ['footer'],
      steps: 3,
      lastAppliedServerSequence: 42,
      stateHash: digest('e'),
      stopReason,
    },
  });

  async function started() {
    const fake = fakeSession();
    const { source: run, start } = source(fake);
    const generation = createDesignRunCanvasGeneration(run);
    const result = generation.execute({ prompt: 'Add a footer', model: 'm' });
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    return { fake, generation, result, start };
  }

  it('starts canvas work as a crystal-authoring run where the deployment admits it', async () => {
    const { start, generation } = await started();
    expect(start.mock.calls[0]![0]).toMatchObject({ authoring: 'crystal' });
    generation.terminate('cancelled');
  });

  it.each([
    ['publishes candidate authoring only', startOptions(['candidate'])],
    ['predates crystal authoring', startOptions(null)],
  ])(
    'falls back to a candidate run, routed to the requested model, when the policy %s',
    async (_label, options) => {
      const fake = fakeSession();
      const { source: run, start } = source(fake, { options });
      const generation = createDesignRunCanvasGeneration(run);
      void generation.execute({
        prompt: 'Add a footer',
        model: 'provider-model',
      });
      await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
      const input = start.mock.calls[0]![0] as Record<string, unknown>;
      expect(input).not.toHaveProperty('authoring');
      expect(input).toMatchObject({
        requestedModel: 'provider-model',
        applicationMode: 'REVIEW',
      });
      generation.terminate('cancelled');
    },
  );

  it('reports a completed crystal run as committed at its last applied row', async () => {
    const { fake, result } = await started();
    fake.set({
      phase: 'TERMINAL',
      viewState: activeView({
        authoring: 'crystal',
        steps: [],
        outcome: crystalOutcome('completed'),
      }),
    });
    await expect(result).resolves.toEqual({
      kind: 'committed',
      runId: 'run-1',
      transactionId: digest('e'),
      committedRevision: '42',
      report: {
        completion: 'unverified',
        stopReason: 'completed',
        requirementCoverage: 'unavailable',
        missingRequirements: null,
        visualVerification: 'unavailable',
        resultIds: [],
        diagnosticIds: [],
        humanReviewRequirementIds: [],
      },
    });
  });

  it.each(['cancelled', 'failed'] as const)(
    'reports a crystal run that stopped as %s as partially committed work',
    async (stopReason) => {
      const { fake, result } = await started();
      fake.set({
        phase: 'TERMINAL',
        viewState: activeView({
          authoring: 'crystal',
          steps: [],
          outcome: crystalOutcome(stopReason),
        }),
      });
      await expect(result).resolves.toMatchObject({
        kind: 'committed',
        committedRevision: '42',
        report: { completion: 'partial', stopReason },
      });
    },
  );

  it('retains the persisted steps of a crystal run whose transport stops before its outcome', async () => {
    const { fake, generation, result } = await started();
    fake.set({
      phase: 'ACTIVE',
      runId: 'run-1',
      viewState: activeView({
        authoring: 'crystal',
        activeCheckpoint: null,
        steps: [{ serverSequence: 17 }, { serverSequence: 19 }],
      }),
    });
    generation.terminate('disconnected');
    await expect(result).resolves.toMatchObject({
      kind: 'committed',
      runId: 'run-1',
      committedRevision: '19',
      report: { completion: 'partial' },
    });
  });

  it('reports a crystal run that stops before writing anything as not committed', async () => {
    const { fake, generation, result } = await started();
    fake.set({
      phase: 'ACTIVE',
      runId: 'run-1',
      viewState: activeView({ authoring: 'crystal', steps: [] }),
    });
    generation.terminate('disconnected');
    await expect(result).resolves.toEqual({ kind: 'disconnected' });
  });
});
