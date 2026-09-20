import { describe, expect, it, vi } from 'vitest';
import type {
  CheckpointArtifactV1,
  RunEventFencesV1,
} from '@repo/api-contracts';
import {
  encodeNativeSceneSnapshot,
  hashNativeScenePlacement,
  NATIVE_SCENE_SERIALIZED_DOCUMENT_MAX_LENGTH,
  type NativeSceneSnapshotV4,
} from '@repo/engine/serialization';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { hashCanonicalJsonValue } from '@repo/shared';
import {
  CheckpointArtifactError,
  checkpointManifestHash,
  prepareCheckpointArtifact,
  type CheckpointArtifactExpectationsV2,
  type CheckpointResourcePreparerV2,
} from '@/features/design-agent/checkpoints/checkpointArtifact';
import { createCheckpointProjection } from '@/features/design-agent/checkpoints/checkpointProjection';
import { snapshot as runSnapshot } from './_eventFixtures';

const digest = (fill: string) => `sha256:${fill.repeat(64)}`;

function fences(override: Partial<RunEventFencesV1> = {}): RunEventFencesV1 {
  return {
    runEpoch: 2,
    intentRevision: 3,
    intentRevisionId: 'intent-revision-3',
    intentHash: digest('1'),
    cancelEpoch: 1,
    baseDocumentVersion: 7,
    baseDocumentHash: digest('2'),
    contextProfileHash: digest('3'),
    policyVersion: 4,
    policyHash: digest('4'),
    branchVersion: 5,
    leaseGeneration: 6,
    checkpointHash: digest('5'),
    candidateId: 'candidate-1',
    candidateHash: digest('6'),
    evaluationId: null,
    evaluationHash: null,
    approvalId: null,
    approvalHash: null,
    conflictId: null,
    conflictHash: null,
    authoritativeCommitId: null,
    authoritativeCommitHash: null,
    rollbackResultId: null,
    rollbackResultHash: null,
    outcomeId: null,
    outcomeHash: null,
    ...override,
  };
}

function sceneSnapshot(rootX = 20): NativeSceneSnapshotV4 {
  const graph = createStandaloneSceneGraph();
  const root = createTestNode('frame');
  root.id = 'root';
  root.name = 'root';
  root.components.transform.x = rootX;
  const child = createTestNode('rect');
  child.id = 'child';
  child.name = 'child';
  graph.addNode(root);
  graph.addNode(child, root.id);
  return encodeNativeSceneSnapshot(graph, [root.id]);
}

/** One root carrying `childCount` children — the shape and size of a real page. */
function pageSnapshot(childCount: number): NativeSceneSnapshotV4 {
  const graph = createStandaloneSceneGraph();
  const root = createTestNode('frame');
  root.id = 'root';
  root.name = 'root';
  root.components.transform.x = 20;
  graph.addNode(root);
  for (let index = 0; index < childCount; index++) {
    const child = createTestNode(index % 2 === 0 ? 'rect' : 'ellipse');
    child.id = `child-${index}`;
    child.name = `Section ${index}`;
    graph.addNode(child, root.id);
  }
  return encodeNativeSceneSnapshot(graph, [root.id]);
}

function artifact(
  override: Partial<CheckpointArtifactV1> = {},
  snapshot = sceneSnapshot(),
): CheckpointArtifactV1 {
  const serializedDocument = JSON.stringify(snapshot);
  const resources = [
    {
      resourceId: 'font-1',
      contentHash: digest('7'),
      mediaType: 'font/woff2',
      byteLength: 12,
    },
  ];
  // The server's own pre-image and its own stated budget. Nothing here may be
  // relaxed independently: if the two sides disagreed about the bound, a large
  // checkpoint would fail VERIFICATION rather than fail to be built.
  const artifactHash = hashCanonicalJsonValue(
    { serializedDocument, resources },
    { maxStringLength: NATIVE_SCENE_SERIALIZED_DOCUMENT_MAX_LENGTH },
  );
  const manifest: CheckpointArtifactV1['manifest'] = {
    schemaVersion: 1,
    runId: 'run-1',
    checkpointId: 'checkpoint-1',
    checkpointHash: digest('5'),
    candidateId: 'candidate-1',
    candidateHash: digest('6'),
    branchId: 'branch-1',
    artifactId: 'artifact-1',
    artifactHash,
    placementHash: hashNativeScenePlacement(snapshot, ['root']),
    rendererCapabilityId: 'native-scene-v4',
    rootIds: ['root'],
    dependencyHashes: [digest('7'), digest('8')],
    validationHash: digest('9'),
    fences: fences(),
    createdAt: '2026-08-31T08:00:00.000Z',
  };
  const checkpointHash = checkpointManifestHash(manifest);
  return {
    schemaVersion: 1,
    manifest: {
      ...manifest,
      checkpointHash,
      fences: { ...manifest.fences, checkpointHash },
    },
    serializedDocument,
    resources,
    ...override,
  };
}

function expectations(
  checkpoint = artifact(),
): CheckpointArtifactExpectationsV2 {
  return {
    runId: checkpoint.manifest.runId,
    checkpointId: checkpoint.manifest.checkpointId,
    checkpointHash: checkpoint.manifest.checkpointHash,
    candidateId: checkpoint.manifest.candidateId,
    candidateHash: checkpoint.manifest.candidateHash,
    artifactId: checkpoint.manifest.artifactId,
    branchId: checkpoint.manifest.branchId,
    fences: checkpoint.manifest.fences,
    placementHash: checkpoint.manifest.placementHash,
    rendererCapabilityId: checkpoint.manifest.rendererCapabilityId,
  };
}

function resourcePreparer(dispose = vi.fn()): CheckpointResourcePreparerV2 {
  return {
    prepare: vi.fn(async (resources: CheckpointArtifactV1['resources']) => ({
      resources: resources.map((resource) => ({ ...resource })),
      dispose,
    })),
  };
}

describe('checkpoint artifact validation', () => {
  it('requires exact event fences even when the artifact and checkpoint hashes are valid', async () => {
    const checkpoint = artifact();
    await expect(
      prepareCheckpointArtifact({
        artifact: checkpoint,
        expectations: {
          ...expectations(checkpoint),
          fences: {
            ...checkpoint.manifest.fences,
            evaluationId: 'new-evaluation',
            evaluationHash: digest('e'),
          },
        },
        resourcePreparer: resourcePreparer(),
        dependencyVerifier: { verify: async () => [digest('7'), digest('8')] },
        renderer: {
          capabilityId: 'native-scene-v4',
          assertSupported: () => undefined,
        },
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: 'FENCE_MISMATCH' });
  });

  it.each([false, true])(
    'restores an approval-stage checkpoint using its published hash (tampered fences: %s)',
    async (tampered) => {
      const checkpoint = artifact();
      const manifest = checkpoint.manifest;
      const projection = createCheckpointProjection({
        gateway: {
          readCheckpoint: async () =>
            tampered
              ? {
                  ...checkpoint,
                  manifest: {
                    ...manifest,
                    fences: { ...manifest.fences, policyVersion: 99 },
                  },
                }
              : checkpoint,
        },
        artifactPreparer: {
          prepare: (value, expected, signal) =>
            prepareCheckpointArtifact({
              artifact: value,
              expectations: expected,
              signal,
              resourcePreparer: resourcePreparer(),
              dependencyVerifier: {
                verify: async () => [digest('7'), digest('8')],
              },
              renderer: {
                capabilityId: 'native-scene-v4',
                assertSupported: () => undefined,
              },
            }),
        },
        getTarget: () => null,
        subscribeTarget: () => () => undefined,
        initialViewActive: false,
        retry: {
          maxAttempts: 1,
          delayMs: () => 0,
          sleep: async () => undefined,
        },
      });
      const restoring = projection.reconcileSnapshot(
        runSnapshot({
          status: 'AWAITING_APPROVAL',
          snapshotSequence: 9,
          lastCheckpointSequence: 5,
          fences: {
            ...manifest.fences,
            evaluationId: 'evaluation-1',
            evaluationHash: digest('e'),
            approvalId: 'approval-1',
            approvalHash: digest('a'),
          },
          activeCheckpoint: {
            checkpointId: manifest.checkpointId,
            checkpointHash: manifest.checkpointHash,
            candidateId: manifest.candidateId,
            candidateHash: manifest.candidateHash,
            artifactId: manifest.artifactId,
            branchId: manifest.branchId,
            placementHash: manifest.placementHash,
            rendererCapabilityId: manifest.rendererCapabilityId,
          },
        }),
        new AbortController().signal,
      );
      try {
        if (tampered) {
          await expect(restoring).rejects.toMatchObject({
            cause: { code: 'CHECKPOINT_HASH_MISMATCH' },
          });
          expect(projection.getSnapshot().lastGoodCheckpoint).toBeNull();
        } else {
          await expect(restoring).resolves.toBeUndefined();
          expect(
            projection.getSnapshot().lastGoodCheckpoint?.checkpointHash,
          ).toBe(manifest.checkpointHash);
        }
      } finally {
        projection.dispose();
      }
    },
  );

  it('verifies a page-sized document hashed under the published bound', async () => {
    const snapshot = pageSnapshot(140);
    const checkpoint = artifact({}, snapshot);
    expect(checkpoint.serializedDocument.length).toBeGreaterThan(56_000);

    const prepared = await prepareCheckpointArtifact({
      artifact: checkpoint,
      expectations: expectations(checkpoint),
      resourcePreparer: resourcePreparer(),
      dependencyVerifier: {
        verify: vi.fn(async () => [digest('7'), digest('8')]),
      },
      renderer: { capabilityId: 'native-scene-v4', assertSupported: vi.fn() },
      signal: new AbortController().signal,
    });

    expect(prepared.ghosts).toHaveLength(141);
    expect(prepared.ghosts[0]?.node.id).toBe('root');
  });

  it.each([true, false])(
    'anchors review to artwork instead of a transparent layout wrapper (transparent=%s)',
    async (transparent) => {
      const graph = createStandaloneSceneGraph();
      const root = createTestNode('frame');
      root.id = 'root';
      root.components.transform = {
        x: 20,
        y: 30,
        width: 1440,
        height: 900,
        rotation: 0,
      };
      root.components.children = { clipContent: false };
      root.components.fills = {
        fills: [
          {
            visible: true,
            opacity: 1,
            paint: {
              type: 'solid',
              color: { r: 1, g: 1, b: 1, a: transparent ? 0 : 1 },
            },
          },
        ],
      };
      const child = createTestNode('rect');
      child.id = 'child';
      child.components.transform = {
        x: 40,
        y: 50,
        width: 240,
        height: 160,
        rotation: 0,
      };
      graph.addNode(root);
      graph.addNode(child, root.id);
      const checkpoint = artifact(
        {},
        encodeNativeSceneSnapshot(graph, [root.id]),
      );
      graph.destroy();
      const prepared = await prepareCheckpointArtifact({
        artifact: checkpoint,
        expectations: expectations(checkpoint),
        resourcePreparer: resourcePreparer(),
        dependencyVerifier: {
          verify: vi.fn(async () => [digest('7'), digest('8')]),
        },
        renderer: { capabilityId: 'native-scene-v4', assertSupported: vi.fn() },
        signal: new AbortController().signal,
      });
      expect(prepared.bounds).toEqual(
        transparent
          ? { x: 60, y: 80, width: 240, height: 160 }
          : { x: 20, y: 30, width: 1440, height: 900 },
      );
      expect(prepared.ghosts).toHaveLength(2);
      prepared.dispose();
    },
  );

  it('verifies the complete immutable artifact and prepares parent-first ghosts off-scene', async () => {
    const checkpoint = artifact();
    const preparer = resourcePreparer();
    const renderer = {
      capabilityId: 'native-scene-v4',
      assertSupported: vi.fn(),
    };

    const prepared = await prepareCheckpointArtifact({
      artifact: checkpoint,
      expectations: expectations(checkpoint),
      resourcePreparer: preparer,
      dependencyVerifier: {
        verify: vi.fn(async () => [digest('7'), digest('8')]),
      },
      renderer,
      signal: new AbortController().signal,
    });

    expect(prepared.ghosts.map(({ node }) => node.id)).toEqual([
      'root',
      'child',
    ]);
    expect(prepared.ghosts.map(({ parentId }) => parentId)).toEqual([
      null,
      'root',
    ]);
    expect(prepared.ghosts[0]?.node.components.transform.x).toBe(20);
    expect(prepared.bounds).toEqual({ x: 20, y: 0, width: 100, height: 100 });
    expect(prepared.activityNodes?.root).toMatchObject({
      parentId: null,
      visible: true,
      bounds: { x: 20, y: 0, width: 100, height: 100 },
      contentHash: expect.stringMatching(/^sha256:/),
    });
    expect(prepared.activityNodes?.child?.parentId).toBe('root');
    expect(prepared.manifest.fences).toEqual(checkpoint.manifest.fences);
    expect(prepared.placementHash).toBe(
      hashNativeScenePlacement(
        JSON.parse(checkpoint.serializedDocument) as NativeSceneSnapshotV4,
        checkpoint.manifest.rootIds,
      ),
    );
    expect(renderer.assertSupported).toHaveBeenCalledTimes(1);
    expect(preparer.prepare).toHaveBeenCalledWith(checkpoint.resources, {
      signal: expect.any(AbortSignal),
      runId: 'run-1',
      checkpointId: 'checkpoint-1',
      artifactId: 'artifact-1',
    });
  });

  it.each([
    [
      'cross-owner run',
      (value: CheckpointArtifactV1) => ({
        ...value,
        manifest: { ...value.manifest, runId: 'foreign-run' },
      }),
    ],
    [
      'stale complete fence bundle',
      (value: CheckpointArtifactV1) => ({
        ...value,
        manifest: {
          ...value.manifest,
          fences: { ...value.manifest.fences, runEpoch: 99 },
        },
      }),
    ],
    [
      'tampered artifact bytes',
      (value: CheckpointArtifactV1) => ({
        ...value,
        serializedDocument: `${value.serializedDocument} `,
      }),
    ],
  ])('rejects %s', async (_name, mutate) => {
    const checkpoint = artifact();
    await expect(
      prepareCheckpointArtifact({
        artifact: mutate(checkpoint),
        expectations: expectations(checkpoint),
        resourcePreparer: resourcePreparer(),
        dependencyVerifier: { verify: async () => [digest('7'), digest('8')] },
        renderer: {
          capabilityId: 'native-scene-v4',
          assertSupported: () => {},
        },
        signal: new AbortController().signal,
      }),
    ).rejects.toBeInstanceOf(CheckpointArtifactError);
  });

  it('rejects a resource whose fetched bytes do not match its immutable metadata', async () => {
    const checkpoint = artifact();
    await expect(
      prepareCheckpointArtifact({
        artifact: checkpoint,
        expectations: expectations(checkpoint),
        resourcePreparer: {
          prepare: async () => ({
            resources: [
              {
                ...checkpoint.resources[0]!,
                contentHash: digest('0'),
              },
            ],
            dispose: () => {},
          }),
        },
        dependencyVerifier: { verify: async () => [digest('7'), digest('8')] },
        renderer: {
          capabilityId: 'native-scene-v4',
          assertSupported: () => {},
        },
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_HASH_MISMATCH' });
  });

  it('fails closed when roots/resources are not dependency-closed and disposes prepared resources', async () => {
    const checkpoint = artifact();
    const dispose = vi.fn();
    await expect(
      prepareCheckpointArtifact({
        artifact: checkpoint,
        expectations: expectations(checkpoint),
        resourcePreparer: resourcePreparer(dispose),
        dependencyVerifier: { verify: async () => [digest('7')] },
        renderer: {
          capabilityId: 'native-scene-v4',
          assertSupported: () => {},
        },
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: 'DEPENDENCY_CLOSURE_MISMATCH' });
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('rejects stale placement and unsupported renderer capability before publication', async () => {
    const checkpoint = artifact();
    await expect(
      prepareCheckpointArtifact({
        artifact: checkpoint,
        expectations: {
          ...expectations(checkpoint),
          placementHash: digest('0'),
        },
        resourcePreparer: resourcePreparer(),
        dependencyVerifier: { verify: async () => [digest('7'), digest('8')] },
        renderer: {
          capabilityId: 'native-scene-v4',
          assertSupported: () => {},
        },
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: 'PLACEMENT_MISMATCH' });

    await expect(
      prepareCheckpointArtifact({
        artifact: checkpoint,
        expectations: {
          ...expectations(checkpoint),
          rendererCapabilityId: 'future-renderer-v5',
        },
        resourcePreparer: resourcePreparer(),
        dependencyVerifier: { verify: async () => [digest('7'), digest('8')] },
        renderer: {
          capabilityId: 'native-scene-v4',
          assertSupported: () => {},
        },
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: 'RENDERER_CAPABILITY_MISMATCH' });
  });

  it('recomputes the server checkpoint hash from the manifest alone', async () => {
    const checkpoint = artifact();
    const checkpointHash = checkpointManifestHash(checkpoint.manifest);
    const bound: CheckpointArtifactV1 = {
      ...checkpoint,
      manifest: {
        ...checkpoint.manifest,
        checkpointHash,
        fences: {
          ...checkpoint.manifest.fences,
          checkpointHash,
        },
      },
    };
    const tampered: CheckpointArtifactV1 = {
      ...bound,
      manifest: {
        ...bound.manifest,
        validationHash: digest('0'),
      },
    };

    await expect(
      prepareCheckpointArtifact({
        artifact: tampered,
        expectations: expectations(bound),
        resourcePreparer: resourcePreparer(),
        dependencyVerifier: {
          verify: async () => [digest('7'), digest('8')],
        },
        renderer: {
          capabilityId: 'native-scene-v4',
          assertSupported: () => {},
        },
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: 'CHECKPOINT_HASH_MISMATCH' });
  });
});
