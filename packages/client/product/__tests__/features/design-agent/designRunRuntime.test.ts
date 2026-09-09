import { describe, expect, it, vi } from 'vitest';
import type {
  RequestEvidenceRefV1,
  RunStartPolicyV1,
} from '@repo/api-contracts';
import type { WorkspaceHeadStore } from '@/features/editor/core/workspace/workspaceHead';
import { WorkspaceHeadUnavailableError } from '@/features/editor/core/workspace/workspaceHead';
import {
  createDesignRunProductRuntime,
  DesignRunRuntimeCompositionError,
  type DesignRunRuntimeInputV2,
} from '@/features/design-agent/designRunRuntime';
import type { DesignRunGatewayV2 } from '@/features/design-agent/designRunGateway';
import type { DesignRunStartInputV2 } from '@/features/design-agent/ui/types';
import { digest, snapshot } from './_eventFixtures';

const SCOPE = Object.freeze({
  workspaceId: 'workspace-1',
  documentId: 'document-1',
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
          getSnapshot: vi.fn(),
          subscribe: () => () => undefined,
          currentCheckpointId: () => null,
          markLastGoodStale: vi.fn(),
          clearAfterCanonicalHandoff: () => false,
          dispose: vi.fn(),
        }) as never,
    },
    canonicalHandoff: {
      forDocument: () => ({ wait: vi.fn(async () => ({ kind: 'HANDED_OFF' as const, transactionId: 'transaction-1' })) }),
    },
    documentObserver: {
      getSnapshot: () => ({
        requestedScope: { mode: 'GREENFIELD', entityIds: [] },
        selectedEntityIds: [],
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
  it('exposes only a registry and a document binding, with no canonical mutation capability', () => {
    const runtime = createDesignRunProductRuntime(runtimeInput());

    expect(Object.keys(runtime).sort()).toEqual(['bindDocument', 'registry']);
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
    ).toThrowError(expect.objectContaining({ code: 'IDENTITY_FACTORY_MISSING' }));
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
    const { binding } = bind(
      runtimeInput({}, { evidenceRefs: [foreign] }),
    );

    await expect(
      binding.start({ ...startInput, evidenceIds: ['evidence-1'] }),
    ).rejects.toThrowError(
      expect.objectContaining({ code: 'EVIDENCE_OWNER_SCOPE_MISMATCH' }),
    );
  });

  it('sends the server budget and bound digest, never a local one', async () => {
    const input = runtimeInput();
    const { binding } = bind(input);

    await binding.start(startInput);

    const start = vi.mocked(input.gateway.start);
    expect(start).toHaveBeenCalledTimes(1);
    const request = start.mock.calls[0]?.[0];
    expect(request?.budget).toEqual(policy().budget);
    expect(request?.policyDefaultsHash).toBe(digest('c'));
    expect(request?.observedDocumentHead).toEqual({
      serverSequence: 12,
      stateHash: digest('a'),
    });
  });
});
