import { decisionSceneFixture } from './_decisionSceneFixtures';
import type { RunReviewArtifactV1 } from '@repo/api-contracts';
import { sha256Bytes } from '@repo/shared';
import { createDesignRunViewState } from '@/features/design-agent/runtime/designRunReducer';
import { digest, fences, snapshot } from './_eventFixtures';

export function reviewFixture(grantId?: string) {
  const scene = decisionSceneFixture({
    runId: 'run-1',
    candidateId: 'candidate-1',
    candidateHash: digest('5'),
  });
  const artifact: RunReviewArtifactV1 = {
    schemaVersion: 1,
    binding: {
      runId: 'run-1',
      candidateId: 'candidate-1',
      candidateHash: digest('5'),
      evaluationId: 'evaluation-1',
      evaluationHash: digest('6'),
      transactionHash: digest('7'),
    },
    review: {
      preview: { sceneSnapshotRef: scene.ref, previewHash: digest('9') },
      ...(grantId === undefined
        ? {}
        : {
            approval: {
              grantId,
              approvalId: 'approval-1',
              approvalHash: digest('8'),
              evaluationId: 'evaluation-1',
              evaluationHash: digest('6'),
              transactionHash: digest('7'),
              expiresAt: '2030-01-01T00:00:00.000Z',
              authority: 'UNKNOWN' as const,
              limitOptions: [],
            },
          }),
      semanticDiff: [
        {
          operationId: 'op-1',
          operationKind: 'INSERT',
          target: 'Rectangle',
          summary: 'Add a rectangle to the current page.',
        },
      ],
      scope: { affectedEntityIds: ['rectangle-1'], protectedEntityIds: [] },
      validation: [
        { construct: 'Geometry', status: 'PASS', detail: 'Bounds are valid.' },
      ],
      provenance: [],
      budget: { status: 'UNKNOWN', reason: 'Final cost is not available yet.' },
    },
  };
  const bytes = new TextEncoder().encode(JSON.stringify(artifact));
  const artifactHash = `sha256:${sha256Bytes(bytes)}`;
  const ref = {
    artifactId: 'review-1',
    artifactHash,
    schemaId: 'design-run-review.v1',
  };
  const view = createDesignRunViewState(
    snapshot({
      status: 'AWAITING_APPROVAL',
      snapshotSequence: 1,
      durableEventHeadSequence: 1,
      acknowledgedSequence: 1,
      lastCheckpointSequence: 1,
      activeCheckpoint: {
        checkpointId: 'checkpoint-1',
        checkpointHash: digest('3'),
        candidateId: 'candidate-1',
        candidateHash: digest('5'),
        branchId: 'branch-1',
        artifactId: 'checkpoint-artifact-1',
        placementHash: digest('2'),
        rendererCapabilityId: 'native-scene-v4',
      },
      fences: fences({
        checkpointHash: digest('3'),
        candidateId: 'candidate-1',
        candidateHash: digest('5'),
        evaluationId: 'evaluation-1',
        evaluationHash: digest('6'),
        approvalId: 'approval-1',
        approvalHash: digest('8'),
      }),
      pendingInteraction: {
        kind: 'APPROVAL',
        approvalId: 'approval-1',
        approvalHash: digest('8'),
        evaluationId: 'evaluation-1',
        evaluationHash: digest('6'),
        transactionHash: digest('7'),
        expiresAt: '2030-01-01T00:00:00.000Z',
      },
      reviewArtifacts: {
        schemaVersion: 1,
        completeReviewRef: ref,
        previewSceneRef: scene.ref,
        directionsRef: null,
        semanticDiffRef: null,
        dependencyClosureRef: null,
        validationVectorRef: null,
        affectedScopeRef: null,
        provenanceRef: null,
        budgetRef: null,
      },
      allowedCommands: ['APPROVE'],
    }),
  );
  return {
    scene: scene.scene,
    sceneResponse: scene.response,
    presentedPreview: {
      status: 'PRESENTED' as const,
      reviewArtifactHash: artifactHash,
      sceneArtifactHash: scene.ref.artifactHash,
      image: {
        src: 'data:image/jpeg;base64,/9j/2Q==',
        width: 960,
        height: 600,
      },
    },
    artifact,
    view,
    response: {
      schemaVersion: 1 as const,
      ...ref,
      mediaType: 'application/json',
      byteLength: bytes.length,
      body: Buffer.from(bytes).toString('base64'),
    },
  };
}
