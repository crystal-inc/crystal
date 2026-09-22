import {
  RunReviewArtifactSchema,
  RUN_REVIEW_ARTIFACT_SCHEMA_ID,
  type RunReviewArtifactV1,
  type RunReviewBindingV1,
} from '@repo/api-contracts';
import { sha256Bytes } from '@repo/shared';
import type { DesignRunGatewayV2 } from '../transport/designRunGateway';
import type { DesignRunViewStateV2 } from '../runtime/designRunReducer';

export function designRunReviewBindingMatches(
  binding: RunReviewBindingV1,
  view: DesignRunViewStateV2,
): boolean {
  const approval = view.pendingInteraction;
  return (
    approval?.kind === 'APPROVAL' &&
    binding.runId === view.runId &&
    binding.candidateId === view.fences.candidateId &&
    binding.candidateHash === view.fences.candidateHash &&
    binding.evaluationId === view.fences.evaluationId &&
    binding.evaluationHash === view.fences.evaluationHash &&
    binding.evaluationId === approval.evaluationId &&
    binding.evaluationHash === approval.evaluationHash &&
    binding.transactionHash === approval.transactionHash
  );
}

export async function loadDesignRunReviewArtifact(
  gateway: Pick<DesignRunGatewayV2, 'readRunArtifact'>,
  view: DesignRunViewStateV2,
  signal: AbortSignal,
): Promise<RunReviewArtifactV1> {
  const ref = view.reviewArtifacts?.completeReviewRef;
  if (!ref || ref.schemaId !== RUN_REVIEW_ARTIFACT_SCHEMA_ID)
    throw new Error('Review content is not available for this design yet.');
  const response = await gateway.readRunArtifact(
    {
      schemaVersion: 1,
      runId: view.runId,
      artifactId: ref.artifactId,
      artifactHash: ref.artifactHash,
      checkpointId: null,
    },
    signal,
  );
  signal.throwIfAborted();
  if (
    response.artifactId !== ref.artifactId ||
    response.artifactHash !== ref.artifactHash ||
    response.schemaId !== ref.schemaId ||
    response.mediaType !== 'application/json'
  )
    throw new Error('The review did not match the requested design.');
  const bytes = Uint8Array.from(atob(response.body), (character) =>
    character.charCodeAt(0),
  );
  if (
    bytes.byteLength !== response.byteLength ||
    `sha256:${sha256Bytes(bytes)}` !== ref.artifactHash
  )
    throw new Error('The review could not be verified. Please retry.');
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error('The review content could not be read. Please retry.');
  }
  const parsed = RunReviewArtifactSchema.safeParse(body);
  if (!parsed.success)
    throw new Error('The review is incomplete and cannot be approved.');
  const artifact = parsed.data;
  if (!designRunReviewBindingMatches(artifact.binding, view))
    throw new Error('The design changed before its review was ready.');
  const approval = artifact.review.approval;
  if (
    approval &&
    view.pendingInteraction?.kind === 'APPROVAL' &&
    (approval.approvalId !== view.pendingInteraction.approvalId ||
      approval.approvalHash !== view.pendingInteraction.approvalHash ||
      approval.evaluationId !== artifact.binding.evaluationId ||
      approval.evaluationHash !== artifact.binding.evaluationHash ||
      approval.transactionHash !== artifact.binding.transactionHash)
  )
    throw new Error('The approval no longer matches this review.');
  return artifact;
}
