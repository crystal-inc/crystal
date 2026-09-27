import { createDesignRunCanvasGeneration } from '@/features/design-agent/canvas-work/designRunCanvasGeneration';
import { createCanvasWorkExecutor } from '@/features/canvas-work/canvasWorkExecutor';
import { ORPCError } from '@orpc/client';
import { describe, expect, it, vi } from 'vitest';
import type {
  RequestEvidenceRefV1,
  RunStartPolicyV1,
} from '@repo/api-contracts';
import type { WorkspaceHeadStore } from '@/features/editor/core/workspace/workspaceHead';
import {
  createWorkspaceHeadController,
  WorkspaceHeadUnavailableError,
} from '@/features/editor/core/workspace/workspaceHead';
import {
  createDesignRunProductRuntime,
  DesignRunRuntimeCompositionError,
  type DesignRunRuntimeInputV2,
} from '@/features/design-agent/runtime/designRunRuntime';
import type { DesignRunGatewayV2 } from '@/features/design-agent/transport/designRunGateway';
import type { DesignRunStartInputV2 } from '@/features/design-agent/ui/types';
import { useDesignAuthoringMode } from '@/features/design-agent/ui/designAuthoringMode';
import { digest, snapshot } from './_eventFixtures';

const SCOPE = Object.freeze({
  workspaceId: 'workspace-1',
  documentId: 'document-1',
});

it('reattaches document observations after React unsubscribes and resubscribes the same binding', async () => {
  const controller = createWorkspaceHeadController(SCOPE.documentId);
  const runtime = createDesignRunProductRuntime(
    runtimeInput({ workspaceHead: { forDocument: () => controller.store } }),
  );
  const binding = runtime.bindDocument(
    SCOPE,
    runtime.registry.forDocument(SCOPE),
  );
  const unsubscribe = binding.subscribe(() => undefined);
  await vi.waitFor(() =>
    expect(binding.getSnapshot().startReadiness.status).toBe(
      'DOCUMENT_UNAVAILABLE',
    ),
  );
  unsubscribe();
  const listener = vi.fn();
  const release = binding.subscribe(listener);
  controller.publishApplied({
    generation: 1,
    serverSequence: 0,
    stateHash: digest('a'),
    lastDesignAgentReceipt: null,
  });
  expect(binding.getSnapshot().startReadiness.status).toBe('READY');
  expect(listener).toHaveBeenCalled();
  expect(runtime.bindDocument(SCOPE, runtime.registry.forDocument(SCOPE))).toBe(
    binding,
  );
  release();
  controller.setConnectivity('offline');
  const again = binding.subscribe(() => undefined);
  expect(binding.getSnapshot().startReadiness.status).toBe(
    'DOCUMENT_UNAVAILABLE',
  );
  again();
});

function policy(override: Partial<RunStartPolicyV1> = {}): RunStartPolicyV1 {
  return {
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
    ...override,
  };
}

function evidenceRef(
  scope: Readonly<{
    requestId: string;
    workspaceId: string;
    documentId: string;
  }>,
): RequestEvidenceRefV1 {
  return {
    schemaVersion: 1,
    evidenceId: 'evidence-1',
    ownerScope: scope,
    sha256: digest('d'),
    mediaType: 'image/png',
    byteLength: 8,
    displayName: 'reference.png',
    intendedUse: { kind: 'DIRECTION' },
    policyBinding: { policyVersion: 4, policyHash: digest('b') },
    artifact: {
      artifactId: 'artifact-evidence-1',
      artifactVersion: 1,
      contentHash: digest('d'),
    },
  };
}

function workspaceHead(
  authoritative: boolean,
): WorkspaceHeadStore & { publishedGeneration: number } {
  return {
    publishedGeneration: 3,
    getSnapshot: () => ({
      documentId: SCOPE.documentId,
      generation: 3,
      serverSequence: authoritative ? 12 : null,
      stateHash: authoritative ? digest('a') : null,
      connectivity: 'online',
      syncFailure: null,
      lastDesignAgentReceipt: null,
    }),
    subscribe: () => () => undefined,
    requireAuthoritativeHead: () => {
      if (!authoritative) {
        throw new WorkspaceHeadUnavailableError(SCOPE.documentId);
      }
      return { serverSequence: 12, stateHash: digest('a') };
    },
    waitForDesignAgentReceipt: () => new Promise(() => {}),
  };
}

const startInput: DesignRunStartInputV2 = Object.freeze({
  prompt: 'Design a billing screen',
  evidenceIds: [],
  destination: { kind: 'NEW_ARTBOARD' as const, parentId: null },
  autonomy: 'DRAFT',
  latencyPriority: 'BALANCED',
  requestedDiversity: 'MEDIUM',
  explanationDepth: 'EXPANDED',
});

function runtimeInput(
  override: Partial<DesignRunRuntimeInputV2> = {},
  options: Readonly<{
    authoritativeHead?: boolean;
    policies?: readonly RunStartPolicyV1[];
    evidenceRefs?: readonly RequestEvidenceRefV1[];
    destinations?: readonly string[];
  }> = {},
): DesignRunRuntimeInputV2 {
  const policies = [...(options.policies ?? [policy(), policy()])];
  const gateway = {
    readStartPolicy: vi.fn(async () => policies.shift() ?? policy()),
    start: vi.fn(async () => ({
      schemaVersion: 1 as const,
      requestId: 'request-1',
      runId: 'run-1',
      acceptedAt: '2026-08-31T12:00:00.000Z',
      snapshot: snapshot(),
    })),
  } as unknown as DesignRunGatewayV2;

  return {
    gateway,
    authority: { isAuthenticated: () => true },
    workspaceHead: {
      forDocument: () => workspaceHead(options.authoritativeHead ?? true),
    },
    checkpointProjection: {
      forDocument: () =>
        ({
          applyReplayableEvent: vi.fn(async () => undefined),
          reconcileSnapshot: vi.fn(async () => undefined),
          reprojectLastGood: vi.fn(async () => undefined),
          releaseViews: vi.fn(),
          publishCheckpoint: vi.fn(),
          currentCheckpointId: () => null,
          markLastGoodStale: vi.fn(),
          getSnapshot: () => ({
            lastGoodCheckpoint: null,
            blockedCheckpoint: null,
            viewProjected: false,
            bounds: null,
          }),
          subscribe: () => () => undefined,
          clearAfterCanonicalHandoff: () => false,
          dispose: vi.fn(),
        }) as never,
    },
    canonicalHandoff: {
      forDocument: () => ({
        wait: vi.fn(async () => ({
          kind: 'HANDED_OFF' as const,
          transactionId: 'transaction-1',
        })),
      }),
    },
    documentObserver: {
      getSnapshot: () => ({
        requestedScope: { mode: 'GREENFIELD', entityIds: [] },
        selectedEntityIds: [],
        ownedRootIds: [],
        gestureInputs: [],
        references: [],
        protectedEntityIds: [],
        explicitConstraints: [],
        destinations: (options.destinations ?? ['artboard-1']).map((id) => ({
          optionId: id,
          label: 'New artboard',
          destination: { kind: 'NEW_ARTBOARD' as const, parentId: null },
        })),
      }),
      subscribe: () => () => undefined,
    },
    evidence: {
      getSnapshot: () => ({
        requestId: 'request-1',
        selected: [],
        available: [],
        refs: options.evidenceRefs ?? [],
      }),
      subscribe: () => () => undefined,
      select: vi.fn(),
      remove: vi.fn(),
      rotateRequest: vi.fn(),
    },
    clientCapabilities: {
      checkpointSchemaVersions: [1],
      maxCheckpointBytes: 10_000_000,
      supportsAtomicProjection: true,
    },
    createRequestId: () => 'request-1',
    createConnectionId: () => 'connection-1',
    createCommandId: () => 'command-1',
    createSteeredIntentIdentity: async () => ({
      intentRevisionId: 'intent-1',
      intentHash: digest('1'),
    }),
    resolveApprovalGrantId: () => 'grant-1',
    ...override,
  };
}

function bind(input: DesignRunRuntimeInputV2) {
  const runtime = createDesignRunProductRuntime(input);
  const session = runtime.registry.forDocument(SCOPE);
  const binding = runtime.bindDocument(SCOPE, session);
  binding.subscribe(() => undefined);
  return { runtime, session, binding };
}

describe('design run product runtime composition', () => {
  it('reports a failed policy request and recovers when the user retries', async () => {
    const input = runtimeInput();
    vi.mocked(input.gateway.readStartPolicy).mockRejectedValueOnce(
      new ORPCError('DESIGN_RUN_AUTHENTICATION_REQUIRED', { status: 403 }),
    );
    const { binding } = bind(input);
    await vi.waitFor(() =>
      expect(binding.getSnapshot().startReadiness.status).toBe('POLICY_FAILED'),
    );
    expect(binding.getSnapshot().startReadiness.message).toContain('access');
    binding.getSnapshot().onRetryStartPolicy();
    await vi.waitFor(() =>
      expect(binding.getSnapshot().startReadiness.status).toBe('READY'),
    );
    expect(binding.getSnapshot().startOptions).not.toBeNull();
  });

  it('refuses a retained head if document connectivity drops during policy refresh', async () => {
    const controller = createWorkspaceHeadController(SCOPE.documentId);
    controller.publishApplied({
      generation: 3,
      serverSequence: 12,
      stateHash: digest('a'),
      lastDesignAgentReceipt: null,
    });
    controller.setConnectivity('online');
    const input = runtimeInput({
      workspaceHead: { forDocument: () => controller.store },
    });
    const { binding } = bind(input);
    await vi.waitFor(() =>
      expect(binding.getSnapshot().startReadiness.status).toBe('READY'),
    );
    vi.mocked(input.gateway.readStartPolicy).mockImplementationOnce(
      async () => {
        controller.setConnectivity('offline');
        return policy();
      },
    );
    await expect(binding.start(startInput)).rejects.toMatchObject({
      code: 'DOCUMENT_NOT_SYNCED',
    });
    expect(input.gateway.start).not.toHaveBeenCalled();
  });

  it('blocks the UI while the document has no authoritative head', async () => {
    const { binding } = bind(runtimeInput({}, { authoritativeHead: false }));
    await vi.waitFor(() =>
      expect(binding.getSnapshot().startOptions).not.toBeNull(),
    );
    expect(binding.getSnapshot().startReadiness.status).toBe(
      'DOCUMENT_UNAVAILABLE',
    );
  });

  it('exposes only a registry and a document binding, with no canonical mutation capability', () => {
    const runtime = createDesignRunProductRuntime(runtimeInput());

    expect(Object.keys(runtime).sort()).toEqual([
      'bindDocument',
      'disposeApplication',
      'registry',
    ]);
    expect(runtime).not.toHaveProperty('doc');
    expect(runtime).not.toHaveProperty('commit');
    expect(
      runtime.bindDocument(SCOPE, runtime.registry.forDocument(SCOPE)),
    ).toMatchObject({
      getSnapshot: expect.any(Function),
      subscribe: expect.any(Function),
      start: expect.any(Function),
    });
  });

  it.each([
    ['gateway', 'GATEWAY_MISSING'],
    ['authority', 'AUTHORITY_MISSING'],
    ['workspaceHead', 'WORKSPACE_HEAD_MISSING'],
    ['checkpointProjection', 'CHECKPOINT_PROJECTION_MISSING'],
    ['canonicalHandoff', 'CANONICAL_HANDOFF_MISSING'],
    ['documentObserver', 'DOCUMENT_OBSERVER_MISSING'],
    ['evidence', 'EVIDENCE_SOURCE_MISSING'],
    ['clientCapabilities', 'CLIENT_CAPABILITIES_MISSING'],
  ] as const)(
    'throws a typed composition error rather than undefined without %s',
    (dependency, code) => {
      const input = {
        ...runtimeInput(),
        [dependency]: undefined,
      } as unknown as DesignRunRuntimeInputV2;

      expect(() => createDesignRunProductRuntime(input)).toThrowError(
        expect.objectContaining({ code }),
      );
      expect(() => createDesignRunProductRuntime(input)).toThrowError(
        DesignRunRuntimeCompositionError,
      );
    },
  );

  it.each([
    'createRequestId',
    'createConnectionId',
    'createCommandId',
    'createSteeredIntentIdentity',
    'resolveApprovalGrantId',
  ] as const)('refuses a missing %s identity factory', (factory) => {
    expect(() =>
      createDesignRunProductRuntime({
        ...runtimeInput(),
        [factory]: undefined,
      } as unknown as DesignRunRuntimeInputV2),
    ).toThrowError(
      expect.objectContaining({ code: 'IDENTITY_FACTORY_MISSING' }),
    );
  });
});

describe('design run product runtime fail-closed start', () => {
  it('refuses to start while signed out', async () => {
    const { binding } = bind(
      runtimeInput({ authority: { isAuthenticated: () => false } }),
    );

    await expect(binding.start(startInput)).rejects.toThrowError(
      expect.objectContaining({ code: 'NOT_AUTHENTICATED' }),
    );
  });

  it('refuses to start while the document head is unverified', async () => {
    const { binding } = bind(runtimeInput({}, { authoritativeHead: false }));

    await expect(binding.start(startInput)).rejects.toThrowError(
      expect.objectContaining({
        code: 'AUTHORITATIVE_WORKSPACE_HEAD_UNAVAILABLE',
      }),
    );
  });

  it('refuses to start when the document publishes no destination', async () => {
    const { binding } = bind(runtimeInput({}, { destinations: [] }));

    await expect(binding.start(startInput)).rejects.toThrowError(
      expect.objectContaining({ code: 'DESTINATION_REQUIRED' }),
    );
  });

  it('refuses to start when the server policy digest changed under the form', async () => {
    const { binding } = bind(
      runtimeInput(
        {},
        {
          policies: [policy(), policy({ policyDefaultsHash: digest('e') })],
        },
      ),
    );
    // The binding reads the policy once on creation; the change is only
    // detectable once that first read has landed.
    while (binding.getSnapshot().startOptions === null) {
      await Promise.resolve();
    }

    await expect(binding.start(startInput)).rejects.toThrowError(
      expect.objectContaining({ code: 'START_POLICY_CHANGED' }),
    );
  });

  it('refuses evidence owned by another request, workspace or document', async () => {
    const foreign = evidenceRef({
      requestId: 'request-2',
      workspaceId: SCOPE.workspaceId,
      documentId: SCOPE.documentId,
    });
    const { binding } = bind(runtimeInput({}, { evidenceRefs: [foreign] }));

    await expect(
      binding.start({ ...startInput, evidenceIds: ['evidence-1'] }),
    ).rejects.toThrowError(
      expect.objectContaining({ code: 'EVIDENCE_OWNER_SCOPE_MISMATCH' }),
    );
  });

  it('sends the selected model with the server budget and bound digest', async () => {
    const input = runtimeInput();
    const { binding } = bind(input);

    await binding.start({ ...startInput, requestedModel: 'gpt-5.6-luna' });

    const start = vi.mocked(input.gateway.start);
    expect(start).toHaveBeenCalledTimes(1);
    const request = start.mock.calls[0]?.[0];
    expect(request?.requestedModel).toBe('gpt-5.6-luna');
    expect(request?.budget).toEqual(policy().budget);
    expect(request?.policyDefaultsHash).toBe(digest('c'));
    expect(request?.observedDocumentHead).toEqual({
      serverSequence: 12,
      stateHash: digest('a'),
    });
  });

  it('hands a crystal start the roots the selection lives under, and leaves an unmarked start a candidate run', async () => {
    const onPageWithSelection = (): DesignRunRuntimeInputV2 => {
      const input = runtimeInput();
      const observe = input.documentObserver.getSnapshot;
      return {
        ...input,
        documentObserver: {
          ...input.documentObserver,
          getSnapshot: (scope) => ({
            ...observe(scope),
            logicalPageId: 'page-1',
            ownedRootIds: ['hero', 'footer'],
          }),
        },
      };
    };

    const crystal = onPageWithSelection();
    await bind(crystal).binding.start({ ...startInput, authoring: 'crystal' });
    expect(vi.mocked(crystal.gateway.start).mock.calls[0]?.[0]).toMatchObject({
      authoring: 'crystal',
      ownedRootIds: ['hero', 'footer'],
      logicalPageId: 'page-1',
    });

    const candidate = onPageWithSelection();
    await bind(candidate).binding.start(startInput);
    expect(vi.mocked(candidate.gateway.start).mock.calls[0]?.[0]).toMatchObject(
      { authoring: 'candidate', ownedRootIds: [] },
    );
  });

  it('records single-agent authoring with one direction in the accepted request', async () => {
    const singlePolicy = policy({ diversityOptions: ['NONE', 'MEDIUM'] });
    const input = runtimeInput({}, { policies: [singlePolicy, singlePolicy] });
    const { binding } = bind(input);

    await binding.start({ ...startInput, authoringMode: 'SINGLE' });

    const request = vi.mocked(input.gateway.start).mock.calls[0]?.[0];
    expect(request?.authoringMode).toBe('SINGLE');
    expect(request?.requestedDiversity).toBe('NONE');
  });

  it('uses the authoring choice saved in the chat for a new run', async () => {
    const singlePolicy = policy({ diversityOptions: ['NONE', 'MEDIUM'] });
    const input = runtimeInput({}, { policies: [singlePolicy, singlePolicy] });
    const { binding } = bind(input);
    useDesignAuthoringMode.getState().choose('SINGLE');

    try {
      await binding.start(startInput);

      const request = vi.mocked(input.gateway.start).mock.calls[0]?.[0];
      expect(request?.authoringMode).toBe('SINGLE');
      expect(request?.requestedDiversity).toBe('NONE');
    } finally {
      useDesignAuthoringMode.getState().choose('AUTO');
    }
  });
});

function committedSnapshot() {
  return snapshot({
    status: 'RECONCILING',
    snapshotSequence: 1,
    durableEventHeadSequence: 1,
    durableEventHeadHash: digest('1'),
    acknowledgedSequence: 1,
    commitSequence: 1,
    lastCheckpointSequence: 1,
    fences: {
      ...snapshot().fences,
      checkpointHash: digest('5'),
      candidateId: 'candidate-1',
      candidateHash: digest('6'),
      authoritativeCommitId: 'commit-1',
      authoritativeCommitHash: digest('c'),
    },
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
    authoritativeCommit: {
      transactionId: 'transaction-1',
      commitId: 'commit-1',
      resultVersionId: 'version-8',
      canonicalDocumentVersion: 8,
      canonicalDocumentHash: digest('d'),
      persistenceReceiptId: 'receipt-1',
      authoritativeCommitEventId: 'event-commit-1',
      authoritativeCommitHash: digest('c'),
      receiptHash: digest('b'),
      patchHash: digest('a'),
      committedRevision: 'yjs-state:revision-8',
    },
  });
}

describe('document-owned projections and canonical delivery', () => {
  it('acquires and releases only the projection belonging to that document', async () => {
    const input = runtimeInput();
    const first = input.checkpointProjection.forDocument(SCOPE);
    const secondScope = { ...SCOPE, documentId: 'document-2' };
    const second = input.checkpointProjection.forDocument(secondScope);
    const runtime = createDesignRunProductRuntime({
      ...input,
      checkpointProjection: {
        forDocument: (scope) =>
          scope.documentId === SCOPE.documentId ? first : second,
      },
      gateway: {
        ...input.gateway,
        start: async (request) => ({
          schemaVersion: 1,
          requestId: request.requestId,
          runId: request.documentId,
          acceptedAt: '2026-08-31T12:00:00.000Z',
          snapshot: snapshot({
            documentId: request.documentId,
            runId: request.documentId,
          }),
        }),
      },
    });
    const firstSession = runtime.registry.forDocument(SCOPE);
    const secondSession = runtime.registry.forDocument(secondScope);
    await firstSession.start({ ...SCOPE, requestId: 'request-1' } as Parameters<
      typeof firstSession.start
    >[0]);
    await secondSession.start({
      ...secondScope,
      requestId: 'request-1',
    } as Parameters<typeof secondSession.start>[0]);
    try {
      await secondSession.acquireView('second');
      expect(first.reprojectLastGood).not.toHaveBeenCalled();
      expect(second.reprojectLastGood).toHaveBeenCalledOnce();
      await firstSession.acquireView('first');
      firstSession.disposeView('first');
      expect(second.releaseViews).not.toHaveBeenCalled();
      expect(secondSession.getState().viewReady).toBe(true);
    } finally {
      await Promise.all([
        firstSession.disposeApplication(),
        secondSession.disposeApplication(),
      ]);
    }
  });

  it('observes a commit without panel subscribers and retries syncing when collaboration advances', async () => {
    const controller = createWorkspaceHeadController(SCOPE.documentId);
    controller.publishApplied({
      generation: 1,
      serverSequence: 7,
      stateHash: digest('2'),
      lastDesignAgentReceipt: null,
    });
    const wait = vi
      .fn()
      .mockResolvedValueOnce({
        kind: 'COMMITTED_SYNCING',
        transactionId: 'transaction-1',
      })
      .mockResolvedValue({
        kind: 'HANDED_OFF',
        transactionId: 'transaction-1',
      });
    const input = runtimeInput();
    const runtime = createDesignRunProductRuntime({
      ...input,
      workspaceHead: { forDocument: () => controller.store },
      canonicalHandoff: { forDocument: () => ({ wait }) },
      gateway: {
        ...input.gateway,
        start: async () => ({
          schemaVersion: 1,
          requestId: 'request-1',
          runId: 'run-1',
          acceptedAt: '2026-08-31T12:00:00.000Z',
          snapshot: committedSnapshot(),
        }),
      },
    });
    const session = runtime.registry.forDocument(SCOPE);
    const binding = runtime.bindDocument(SCOPE, session);
    await session.start({ ...SCOPE, requestId: 'request-1' } as Parameters<
      typeof session.start
    >[0]);
    try {
      await vi.waitFor(() => expect(wait).toHaveBeenCalledOnce());
      expect(binding.getSnapshot().canonicalSyncStatus).toBe('SYNCING');
      controller.publishApplied({
        generation: 1,
        serverSequence: 8,
        stateHash: digest('d'),
        lastDesignAgentReceipt: {
          schemaVersion: 1,
          runId: 'run-1',
          transactionId: 'transaction-1',
          committedRevision: 'yjs-state:revision-8',
          patchHash: digest('a'),
          receiptHash: digest('b'),
        } as never,
      });
      await vi.waitFor(() => expect(wait).toHaveBeenCalledTimes(2));
      await vi.waitFor(() =>
        expect(binding.getSnapshot().canonicalSyncStatus).toBe('SYNCED'),
      );
      controller.publishApplied({
        generation: 1,
        serverSequence: 9,
        stateHash: digest('e'),
        lastDesignAgentReceipt: null,
      });
      expect(binding.getSnapshot().canonicalSyncStatus).toBe('SYNCED');
      expect(wait).toHaveBeenCalledTimes(2);
    } finally {
      await session.disposeApplication();
    }
  });
});

it('disposes cached document sessions and creates a fresh owner for a later signed-in application', async () => {
  const { runtime, session, binding } = bind(runtimeInput());
  binding.composer?.updateDraft({ prompt: 'private draft' });
  await runtime.disposeApplication();
  expect(session.getState().phase).toBe('DISPOSED');
  const nextSession = runtime.registry.forDocument(SCOPE);
  expect(nextSession).not.toBe(session);
  const nextBinding = runtime.bindDocument(SCOPE, nextSession);
  expect(nextBinding).not.toBe(binding);
  expect(nextBinding.composer?.getSnapshot().draft.prompt).toBe('');
});

it('refuses canvas work when its originating page changes while admission policy is loading', async () => {
  const input = runtimeInput();
  let page = 'page-A';
  const performStart = vi.mocked(input.gateway.start).getMockImplementation()!;
  let admitted!: () => void;
  const admission = new Promise<void>((resolve) => {
    admitted = resolve;
  });
  vi.mocked(input.gateway.start).mockImplementation(async (request, signal) => {
    admitted();
    return performStart(request, signal);
  });
  let releasePolicy!: () => void;
  const policyGate = new Promise<void>((resolve) => {
    releasePolicy = resolve;
  });
  vi.mocked(input.gateway.readStartPolicy).mockImplementation(async () => {
    await policyGate;
    return policy();
  });
  const baseObserve = input.documentObserver.getSnapshot;
  const { runtime, session, binding } = bind({
    ...input,
    documentObserver: {
      ...input.documentObserver,
      getSnapshot: (scope) => ({ ...baseObserve(scope), logicalPageId: page }),
    },
  });
  const generation = createDesignRunCanvasGeneration({
    session,
    getSnapshot: binding.getSnapshot,
    start: binding.start,
  });
  const executor = createCanvasWorkExecutor({
    run: generation,
    ownsTarget: (scope) => scope.target.canvasTargetId === page,
  });
  const result = executor.execute({
    invocationId: 'invocation-page-A',
    kind: 'canvas-generation',
    model: 'luna',
    prompt: 'Draw on A',
    scope: {
      workspaceId: SCOPE.workspaceId,
      conversationId: 'chat-1',
      rootRunId: 'root-1',
      target: { kind: 'canvas', canvasTargetId: 'page-A' },
    },
  });
  page = 'page-B';
  releasePolicy();
  // Observe admission without waiting forever for a mistakenly started server run.
  await Promise.race([admission, result.then(() => undefined)]);
  const requests = vi.mocked(input.gateway.start).mock.calls;
  await generation.dispose();
  await result;
  await runtime.disposeApplication();
  expect(requests).toHaveLength(0);
});
