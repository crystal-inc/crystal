import { describe, expect, it, vi } from 'vitest';
import {
  createDesignAgentRuntime,
  DesignAgentCompositionError,
  type DesignAgentRuntimeInput,
} from '@/features/design-agent/composition/createDesignAgentRuntime';
import {
  createEditorDocumentObserver,
  createNoEvidenceAttachmentSource,
  createUnobservedCanonicalRenderer,
} from '@/features/design-agent/composition/editorDocumentObserver';
import type { DesignRunGatewayV2 } from '@/features/design-agent/transport/designRunGateway';
import type { DesignRunProjectionTargetSourceV2 } from '@/features/design-agent/checkpoints/checkpointProjection';
import { canCommitAutomaticGeometry } from '@/features/editor/core/engine/automaticGeometryPolicy';
import type { ResumableRunLocatorResultV1 } from '@repo/api-contracts';

const SCOPE = Object.freeze({
  workspaceId: 'workspace-1',
  documentId: 'document-1',
});

function localSceneTarget(): DesignRunProjectionTargetSourceV2 {
  return {
    getTarget: () => null,
    subscribeTarget: () => () => undefined,
  };
}

function runtimeInput(
  override: Partial<DesignAgentRuntimeInput> = {},
): DesignAgentRuntimeInput {
  const gateway = {
    readStartPolicy: vi.fn(async () => {
      throw new Error('no server in this test');
    }),
    snapshot: vi.fn(),
    start: vi.fn(),
  } as unknown as DesignRunGatewayV2;

  return {
    session: { getSnapshot: () => ({ status: 'unauthenticated' }) },
    localScene: localSceneTarget(),
    documentObserver: createEditorDocumentObserver(),
    evidence: createNoEvidenceAttachmentSource(() => 'request-1'),
    renderer: createUnobservedCanonicalRenderer('document-1'),
    gateway,
    ...override,
  };
}

const START = {
  prompt: 'Design a billing screen',
  evidenceIds: [],
  destination: { kind: 'NEW_ARTBOARD', parentId: null },
  autonomy: 'DRAFT',
  latencyPriority: 'BALANCED',
  requestedDiversity: 'MEDIUM',
  explanationDepth: 'EXPANDED',
} as const;

describe('design agent runtime composition', () => {
  it('wires session suspension to the canonical document identity during restoration', async () => {
    let resolveLookup!: (result: ResumableRunLocatorResultV1) => void;
    const pending = new Promise<ResumableRunLocatorResultV1>((resolve) => {
      resolveLookup = resolve;
    });
    const input = runtimeInput();
    const runtime = createDesignAgentRuntime({
      ...input,
      gateway: { ...input.gateway!, locateResumable: () => pending },
    });
    const restoring = runtime.registry.forDocument(SCOPE).restore();
    try {
      expect(canCommitAutomaticGeometry(SCOPE.documentId)).toBe(false);
      expect(canCommitAutomaticGeometry(SCOPE.workspaceId)).toBe(true);
      expect(canCommitAutomaticGeometry('another-document')).toBe(true);
      resolveLookup({ schemaVersion: 1, kind: 'NONE' });
      await restoring;
      expect(canCommitAutomaticGeometry(SCOPE.documentId)).toBe(true);
    } finally {
      resolveLookup({ schemaVersion: 1, kind: 'NONE' });
      await restoring;
      await runtime.disposeApplication();
    }
  });

  it('binds a document and exposes no canonical mutation capability', () => {
    const runtime = createDesignAgentRuntime(runtimeInput());
    const session = runtime.registry.forDocument(SCOPE);
    const binding = runtime.bindDocument(SCOPE, session);

    expect(Object.keys(runtime).sort()).toEqual([
      'bindDocument',
      'disposeApplication',
      'registry',
    ]);
    expect(binding.getSnapshot()).toMatchObject({
      allowedCommands: [],
      reviewArtifacts: null,
      // No server policy has been published to this test, so the surface
      // states it has none rather than assembling a local budget.
      startReadiness: { status: 'LOADING', message: 'Connecting to AI…' },
      onRetryStartPolicy: expect.any(Function),
      startOptions: null,
      canonicalSyncStatus: 'UNKNOWN',
      checkpointPresentation: { status: 'NONE' },
    });
    for (const forbidden of ['doc', 'commit', 'workspaceDoc', 'atomic']) {
      expect(runtime).not.toHaveProperty(forbidden);
      expect(binding).not.toHaveProperty(forbidden);
    }
  });

  it.each([
    ['session', 'AUTH_SESSION_MISSING'],
    ['localScene', 'LOCAL_SCENE_TARGET_MISSING'],
    ['documentObserver', 'DOCUMENT_OBSERVER_MISSING'],
    ['evidence', 'EVIDENCE_SOURCE_MISSING'],
    ['renderer', 'RENDERER_OBSERVATION_MISSING'],
  ] as const)(
    'throws a typed composition error rather than undefined without %s',
    (dependency, code) => {
      const input = {
        ...runtimeInput(),
        [dependency]: undefined,
      } as unknown as DesignAgentRuntimeInput;

      expect(() => createDesignAgentRuntime(input)).toThrowError(
        DesignAgentCompositionError,
      );
      expect(() => createDesignAgentRuntime(input)).toThrowError(
        expect.objectContaining({ code }),
      );
    },
  );

  it('refuses to start a run while the application is signed out', async () => {
    const runtime = createDesignAgentRuntime(runtimeInput());
    const session = runtime.registry.forDocument(SCOPE);
    const binding = runtime.bindDocument(SCOPE, session);

    await expect(binding.start(START)).rejects.toThrowError(
      expect.objectContaining({ code: 'NOT_AUTHENTICATED' }),
    );
  });

  it('refuses to start when the verified document head is unavailable', async () => {
    const runtime = createDesignAgentRuntime(
      runtimeInput({
        session: { getSnapshot: () => ({ status: 'authenticated' }) },
      }),
    );
    const session = runtime.registry.forDocument(SCOPE);
    const binding = runtime.bindDocument(SCOPE, session);

    // No realtime provider has published a head for this document, so the
    // registry facade reports none and the start is refused before any request
    // is assembled.
    await expect(binding.start(START)).rejects.toBeInstanceOf(Error);
  });
});
