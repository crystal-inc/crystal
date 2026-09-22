import { describe, expect, it, vi } from 'vitest';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { canonicalJsonStringify, hashCanonicalJsonValue } from '@repo/shared';
import { WorkspaceDoc } from '@repo/workspace';
import {
  loadDesignRunDecisionScene,
  renderDesignRunDecisionScene,
} from '@/features/design-agent/review/decisionPreview';
import { reviewFixture } from './_reviewFixtures';

function fixture() {
  const f = reviewFixture();
  const graph = createStandaloneSceneGraph();
  const rectangle = createTestNode('rect');
  rectangle.id = 'actual-rectangle';
  rectangle.components.transform.x = 147;
  graph.addNode(rectangle);
  const scene = {
    schemaVersion: 1 as const,
    runId: f.artifact.binding.runId,
    candidateId: f.artifact.binding.candidateId,
    candidateHash: f.artifact.binding.candidateHash,
    snapshot: encodeNativeSceneSnapshot(graph, graph.getRootIds()),
    resources: createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [],
      images: [],
      tokenSets: [],
      tokenSetOrder: [],
      tokenSetStatuses: {},
      themes: [],
      themeGroups: [],
      activeThemes: [],
    }),
  };
  graph.destroy();
  const body = canonicalJsonStringify(scene);
  const ref = {
    artifactId: 'decision-scene',
    artifactHash: hashCanonicalJsonValue(scene),
    schemaId: 'design-agent.decision-scene.v1' as const,
  };
  const artifact = {
    ...f.artifact,
    review: {
      ...f.artifact.review,
      preview: {
        sceneSnapshotRef: ref,
        previewHash: f.artifact.binding.evaluationHash,
      },
    },
  };
  const view = {
    ...f.view,
    reviewArtifacts: { ...f.view.reviewArtifacts!, previewSceneRef: ref },
  };
  const response = {
    schemaVersion: 1 as const,
    artifactId: ref.artifactId,
    artifactHash: ref.artifactHash,
    schemaId: ref.schemaId,
    mediaType: 'application/json',
    byteLength: new TextEncoder().encode(body).byteLength,
    body: Buffer.from(body).toString('base64'),
  };
  return { scene, artifact, view, response };
}

describe('actual decision scene preview', () => {
  it('verifies the published scene and renders its exact placed rectangle in an isolated native workspace', async () => {
    const f = fixture();
    const scene = await loadDesignRunDecisionScene(
      { readRunArtifact: vi.fn(async () => f.response) },
      f.artifact,
      f.view,
      new AbortController().signal,
    );
    const destroy = vi.fn(async () => {});
    const render = vi.fn(async (input) => {
      const clone = await WorkspaceDoc.createEphemeralFromSnapshot(
        input.snapshot,
      );
      try {
        expect(
          clone.getPages()[0]!.sceneGraph.getNode('actual-rectangle')
            ?.components.transform.x,
        ).toBe(147);
      } finally {
        await clone.destroy();
      }
      return {
        mimeType: 'image/jpeg' as const,
        bytes: new Uint8Array([255, 216, 255, 217]),
      };
    });
    const output = await renderDesignRunDecisionScene(
      scene,
      new AbortController().signal,
      () => ({ render, destroy }),
    );
    expect(output.src).toMatch(/^data:image\/jpeg;base64,/);
    expect(render).toHaveBeenCalledOnce();
    expect(destroy).toHaveBeenCalledOnce();
  });
  it('rejects changed scene bytes and an unpublished scene reference', async () => {
    const f = fixture();
    await expect(
      loadDesignRunDecisionScene(
        {
          readRunArtifact: vi.fn(async () => ({
            ...f.response,
            body: Buffer.from('changed').toString('base64'),
          })),
        },
        f.artifact,
        f.view,
        new AbortController().signal,
      ),
    ).rejects.toThrow('verified');
    const readRunArtifact = vi.fn(async () => f.response);
    await expect(
      loadDesignRunDecisionScene(
        { readRunArtifact },
        f.artifact,
        {
          ...f.view,
          reviewArtifacts: {
            ...f.view.reviewArtifacts!,
            previewSceneRef: undefined,
          },
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow('published');
    expect(readRunArtifact).not.toHaveBeenCalled();
  });
  it('reports renderer failure and releases its resources instead of presenting a placeholder', async () => {
    const f = fixture(),
      destroy = vi.fn(async () => {});
    await expect(
      renderDesignRunDecisionScene(
        f.scene,
        new AbortController().signal,
        () => ({
          render: vi.fn(async () => {
            throw new Error('render failed');
          }),
          destroy,
        }),
      ),
    ).rejects.toThrow('render failed');
    expect(destroy).toHaveBeenCalledOnce();
  });
});
