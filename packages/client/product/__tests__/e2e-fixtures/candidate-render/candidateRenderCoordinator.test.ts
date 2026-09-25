import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

import { createNode } from '@repo/engine/nodes';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type {
  CandidateRenderedArtifactV1,
  CandidateRenderSetRequestV1,
  CandidateRenderSetResultV1,
} from '@/features/e2e-fixtures/candidate-render/contracts';
import {
  CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS,
  CandidateRenderCoordinator,
} from '@/features/e2e-fixtures/candidate-render/candidateRenderCoordinator';
import {
  CANDIDATE_RENDER_CAPABILITY_ROOT_ID,
  type CandidateRenderCorpus,
} from '@/features/e2e-fixtures/candidate-render/buildCandidateRenderCorpus';

const RENDERER = Object.freeze({
  rendererId: 'render-core',
  buildId: `sha256:${'b'.repeat(64)}`,
  backend: 'wasm-skia',
  colorProfile: 'srgb',
});

function materialization() {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame', {
    transform: { x: 0, y: 0, width: 960, height: 640, rotation: 0 },
  });
  root.id = CANDIDATE_RENDER_CAPABILITY_ROOT_ID;
  graph.addNode(root);
  const snapshot = encodeNativeSceneSnapshot(graph, [root.id]);
  return {
    snapshot,
    resources: createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [],
      images: [],
      tokenSets: [],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    }),
    snapshotHash: hashNativeSceneSnapshot(snapshot),
  };
}

function artifact(
  pngBytes = Uint8Array.of(1, 2, 3),
): CandidateRenderedArtifactV1 {
  const source = materialization();
  return {
    artifactKind: 'root',
    artifactId: 'canonical-root:0000',
    rootId: CANDIDATE_RENDER_CAPABILITY_ROOT_ID,
    sourceSnapshotHash: source.snapshotHash,
    rootIds: [CANDIDATE_RENDER_CAPABILITY_ROOT_ID],
    pngBytes,
    sha256: `sha256:${createHash('sha256').update(pngBytes).digest('hex')}`,
    width: 960,
    height: 640,
    renderer: RENDERER,
    diagnostics: [],
    degradations: [],
  };
}

function setup(
  produce: (
    request: CandidateRenderSetRequestV1,
    signal: AbortSignal,
  ) => Promise<CandidateRenderSetResultV1>,
) {
  const createRasterizer = vi.fn(() => ({ rasterize: vi.fn() }) as never);
  const buildCorpus = vi.fn(
    async (): Promise<CandidateRenderCorpus> => ({
      rootId: CANDIDATE_RENDER_CAPABILITY_ROOT_ID,
      materialization: materialization(),
    }),
  );
  const coordinator = new CandidateRenderCoordinator({
    buildCorpus,
    createRasterizer,
    produce: async (_rasterizer, request, signal) => produce(request, signal),
  });
  return { coordinator, createRasterizer, buildCorpus };
}

describe('CandidateRenderCoordinator', () => {
  it('uses one canonical root, fixed viewport/budgets, and immutable bounded chunks', async () => {
    let captured: CandidateRenderSetRequestV1 | undefined;
    const bytes = new Uint8Array(
      CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.chunkBytes + 3,
    ).fill(7);
    const { coordinator, createRasterizer } = setup(async (request) => {
      captured = request;
      return { ok: true, artifacts: [artifact(bytes)], degradations: [] };
    });

    const snapshot = await coordinator.request('capability-corpus');
    expect(createRasterizer).toHaveBeenCalledTimes(1);
    expect(captured).toMatchObject({
      canonical: {
        selection: { rootIds: [CANDIDATE_RENDER_CAPABILITY_ROOT_ID] },
        viewport: {
          scale: 1,
          width: 960,
          height: 640,
          contentsOnly: true,
          background: { kind: 'solid' },
          maxOutputBytes: 4 * 1024 * 1024,
        },
      },
      variants: [],
      contextual: null,
      contactSheet: false,
      budget: {
        maxArtifacts: 1,
        maxOutputBytes: 4 * 1024 * 1024,
        maxWallTimeMs: 30_000,
      },
    });
    expect(snapshot.status).toMatchObject({
      schemaVersion: 1,
      state: 'succeeded',
      runId: 1,
      scenario: 'capability-corpus',
      artifact: { byteLength: bytes.length, chunkCount: 2 },
    });
    expect(snapshot.chunks).toHaveLength(2);
    expect(Buffer.from(snapshot.chunks[0]!, 'base64')).toHaveLength(
      CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.chunkBytes,
    );
    expect(Buffer.from(snapshot.chunks[1]!, 'base64')).toHaveLength(3);
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.status)).toBe(true);
    expect(Object.isFrozen(snapshot.chunks)).toBe(true);
  });

  it('is single-flight and publishes only the monotonic accepted completion', async () => {
    let resolveProduce!: (result: CandidateRenderSetResultV1) => void;
    const pending = new Promise<CandidateRenderSetResultV1>((resolve) => {
      resolveProduce = resolve;
    });
    const { coordinator, createRasterizer } = setup(async () => pending);

    const first = coordinator.request('capability-corpus');
    const repeated = coordinator.request('missing-font-readiness');
    expect(repeated).toBe(first);
    expect(coordinator.getSnapshot().status).toMatchObject({
      state: 'rendering',
      runId: 1,
      scenario: 'capability-corpus',
    });
    resolveProduce({ ok: true, artifacts: [artifact()], degradations: [] });
    await first;
    expect(createRasterizer).toHaveBeenCalledTimes(1);

    const second = await coordinator.request('capability-corpus');
    expect(second.status.runId).toBe(2);
    expect(createRasterizer).toHaveBeenCalledTimes(2);
  });

  it('projects a typed missing-font failure with no PNG chunks', async () => {
    const { coordinator } = setup(async () => ({
      ok: false,
      degradations: [],
      errors: [
        {
          kind: 'rasterizer-failed',
          stage: 'canonical-root',
          artifactId: 'canonical-root:0000',
          failures: [
            {
              kind: 'missing-font',
              resourceId: 'font:candidate-render-missing',
            },
          ],
        },
      ],
    }));
    const snapshot = await coordinator.request('missing-font-readiness');
    expect(snapshot.status).toMatchObject({
      state: 'failed',
      errors: [
        {
          kind: 'candidate-failure',
          failure: {
            kind: 'missing-font',
            resourceId: 'font:candidate-render-missing',
          },
        },
      ],
    });
    expect(snapshot.chunks).toEqual([]);
  });

  it('fails closed on unexpected artifacts/degradations and bounds ordinary messages without stacks', async () => {
    const oversizedMessage = `safe:${'x'.repeat(10_000)}\nSTACK secret`;
    const { coordinator } = setup(async () => ({
      ok: false,
      degradations: [],
      errors: [
        {
          kind: 'cancelled',
          message: oversizedMessage,
        },
      ],
    }));
    const failure = await coordinator.request('capability-corpus');
    expect(failure.status.state).toBe('failed');
    if (failure.status.state !== 'failed') return;
    expect(failure.status.errors).toHaveLength(1);
    expect(JSON.stringify(failure.status.errors)).not.toContain('STACK secret');
    expect(JSON.stringify(failure.status.errors).length).toBeLessThanOrEqual(
      CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxErrorMessageCodeUnits + 128,
    );

    const unexpected = setup(async () => ({
      ok: true,
      artifacts: [artifact(), artifact()],
      degradations: [],
    }));
    const invalid = await unexpected.coordinator.request('capability-corpus');
    expect(invalid.status).toMatchObject({
      state: 'failed',
      errors: [{ kind: 'bridge-failure' }],
    });
    expect(invalid.chunks).toEqual([]);
  });
});
