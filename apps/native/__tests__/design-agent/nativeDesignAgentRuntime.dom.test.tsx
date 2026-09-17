import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  createEditorDocumentObserver,
  createNoEvidenceAttachmentSource,
  createUnobservedCanonicalRenderer,
  type DesignRunGatewayV2,
  type DesignRunProjectionTargetSourceV2,
} from '@repo/product/design-agent';
import {
  createNativeDesignAgentRuntime,
  NativeDesignAgentCompositionError,
  type NativeDesignAgentRuntimeInput,
} from '../../src/design-agent/createNativeDesignAgentRuntime';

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
  override: Partial<NativeDesignAgentRuntimeInput> = {},
): NativeDesignAgentRuntimeInput {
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

describe('native design agent runtime composition', () => {
  it('binds a document and exposes no canonical mutation capability', () => {
    const runtime = createNativeDesignAgentRuntime(runtimeInput());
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
      } as unknown as NativeDesignAgentRuntimeInput;

      expect(() => createNativeDesignAgentRuntime(input)).toThrowError(
        NativeDesignAgentCompositionError,
      );
      expect(() => createNativeDesignAgentRuntime(input)).toThrowError(
        expect.objectContaining({ code }),
      );
    },
  );

  it('refuses to start a run while the application is signed out', async () => {
    const runtime = createNativeDesignAgentRuntime(runtimeInput());
    const session = runtime.registry.forDocument(SCOPE);
    const binding = runtime.bindDocument(SCOPE, session);

    await expect(
      binding.start({
        prompt: 'Design a billing screen',
        evidenceIds: [],
        destination: { kind: 'NEW_ARTBOARD', parentId: null },
        autonomy: 'DRAFT',
        latencyPriority: 'BALANCED',
        requestedDiversity: 'MEDIUM',
        explanationDepth: 'EXPANDED',
      }),
    ).rejects.toThrowError(
      expect.objectContaining({ code: 'NOT_AUTHENTICATED' }),
    );
  });

  it('refuses to start when the verified document head is unavailable', async () => {
    const runtime = createNativeDesignAgentRuntime(
      runtimeInput({
        session: { getSnapshot: () => ({ status: 'authenticated' }) },
      }),
    );
    const session = runtime.registry.forDocument(SCOPE);
    const binding = runtime.bindDocument(SCOPE, session);

    // No realtime provider has published a head for this document, so the
    // registry facade reports none and the start is refused before any request
    // is assembled.
    await expect(
      binding.start({
        prompt: 'Design a billing screen',
        evidenceIds: [],
        destination: { kind: 'NEW_ARTBOARD', parentId: null },
        autonomy: 'DRAFT',
        latencyPriority: 'BALANCED',
        requestedDiversity: 'MEDIUM',
        explanationDepth: 'EXPANDED',
      }),
    ).rejects.toBeInstanceOf(Error);
  });
});

describe('native design agent composition root', () => {
  const compositionSource = readFileSync(
    join(process.cwd(), 'src/productComposition.ts'),
    'utf8',
  );
  const runtimeSource = readFileSync(
    join(process.cwd(), 'src/design-agent/createNativeDesignAgentRuntime.ts'),
    'utf8',
  );

  it('injects the authenticated runtime into the native product composition', () => {
    expect(compositionSource).toContain('createNativeDesignAgentRuntime');
    expect(compositionSource).toContain('designAgent:');
    expect(compositionSource).toContain('satisfies ProductComposition');
  });

  it('keeps every canonical writer out of the native design runtime', () => {
    for (const source of [compositionSource, runtimeSource]) {
      // The claim is about what the module can REACH, so it is stated over
      // imports and call sites rather than over prose that may name the type
      // it deliberately does not use.
      const imports = source
        .split('\n')
        .filter((line) => /^import\b/.test(line) || /^\s+.*from '/.test(line));
      expect(imports.join('\n')).not.toContain('@repo/workspace');
      expect(source).not.toMatch(/\bWorkspaceDoc\s*[.(]/);
      expect(source).not.toMatch(/\bcommitDesignAgentTransaction\b/);
      expect(source).not.toMatch(/\bapplyCandidateOperations\b/);
      expect(source).not.toMatch(/\bdoc\.atomic\b/);
    }
  });
});
