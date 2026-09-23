import {
  RUN_DECISION_SCENE_SCHEMA_ID,
  RunDecisionSceneSchema,
  type RunDecisionSceneV1,
  type RunReviewArtifactV1,
} from '@repo/api-contracts';
import { sha256Bytes } from '@repo/shared';
import { createWorkspaceFromNativeSnapshot } from '@repo/workspace';
import type { WorkspacePreviewRenderer } from '@/features/workspace-preview/generation/types';
import {
  WORKSPACE_PREVIEW_WIDTH,
  WORKSPACE_PREVIEW_HEIGHT,
  WORKSPACE_PREVIEW_FILL_RATIO,
  WORKSPACE_PREVIEW_MAX_SCALE,
} from '@/features/workspace-preview/config';
import type { DesignRunGatewayV2 } from '../transport/designRunGateway';
import type { DesignRunViewStateV2 } from '../runtime/designRunReducer';
import { designRunReviewBindingMatches } from './reviewArtifact';

export type DesignRunPreviewImageV2 = Readonly<{
  src: string;
  width: number;
  height: number;
}>;
export type DesignRunPreviewRendererV2 = (
  scene: RunDecisionSceneV1,
  signal: AbortSignal,
) => Promise<DesignRunPreviewImageV2>;

export async function loadDesignRunDecisionScene(
  gateway: Pick<DesignRunGatewayV2, 'readRunArtifact'>,
  artifact: RunReviewArtifactV1,
  view: DesignRunViewStateV2,
  signal: AbortSignal,
): Promise<RunDecisionSceneV1> {
  const ref = artifact.review.preview?.sceneSnapshotRef,
    published = view.reviewArtifacts?.previewSceneRef;
  if (
    !ref ||
    !published ||
    ref.schemaId !== RUN_DECISION_SCENE_SCHEMA_ID ||
    ref.artifactId !== published.artifactId ||
    ref.artifactHash !== published.artifactHash ||
    ref.schemaId !== published.schemaId ||
    !designRunReviewBindingMatches(artifact.binding, view)
  )
    throw new Error(
      'The visual preview has not been published for this design yet.',
    );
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
    throw new Error('The visual preview does not match this design.');
  const bytes = Uint8Array.from(atob(response.body), (c) => c.charCodeAt(0));
  if (
    bytes.byteLength !== response.byteLength ||
    `sha256:${sha256Bytes(bytes)}` !== ref.artifactHash
  )
    throw new Error('The visual preview could not be verified. Please retry.');
  const scene = RunDecisionSceneSchema.parse(
    JSON.parse(new TextDecoder().decode(bytes)),
  );
  if (
    scene.runId !== artifact.binding.runId ||
    scene.candidateId !== artifact.binding.candidateId ||
    scene.candidateHash !== artifact.binding.candidateHash
  )
    throw new Error('The visual preview belongs to a different design.');
  return scene;
}

async function browserRenderer(): Promise<WorkspacePreviewRenderer> {
  const { createWorkspacePreviewRenderer } =
    await import('@/features/workspace-preview/generation/previewRenderer');
  const renderer = createWorkspacePreviewRenderer();
  if (!renderer)
    throw new Error(
      'The visual preview renderer is unavailable. Please retry.',
    );
  return renderer;
}

/** Uses the existing native-scene renderer on an isolated complete workspace. */
export async function renderDesignRunDecisionScene(
  scene: RunDecisionSceneV1,
  signal: AbortSignal,
  createRenderer: () =>
    | WorkspacePreviewRenderer
    | Promise<WorkspacePreviewRenderer> = browserRenderer,
): Promise<DesignRunPreviewImageV2> {
  signal.throwIfAborted();
  const isolated = await createWorkspaceFromNativeSnapshot(
    scene.snapshot,
    scene.resources,
  );
  let renderer: WorkspacePreviewRenderer | null = null;
  try {
    signal.throwIfAborted();
    renderer = await createRenderer();
    signal.throwIfAborted();
    const abort = () => {
      void renderer?.destroy().catch(() => undefined);
    };
    signal.addEventListener('abort', abort, { once: true });
    try {
      const rendered = await renderer.render({
        snapshot: isolated.workspace.captureSnapshot(),
        width: WORKSPACE_PREVIEW_WIDTH,
        height: WORKSPACE_PREVIEW_HEIGHT,
        fillRatio: WORKSPACE_PREVIEW_FILL_RATIO,
        maxScale: WORKSPACE_PREVIEW_MAX_SCALE,
        background: '#f5f5f5',
      });
      signal.throwIfAborted();
      if (rendered.mimeType !== 'image/jpeg' || rendered.bytes.byteLength === 0)
        throw new Error('The preview renderer did not return an image.');
      const chunks: string[] = [];
      for (let i = 0; i < rendered.bytes.length; i += 8192)
        chunks.push(
          String.fromCharCode(...rendered.bytes.subarray(i, i + 8192)),
        );
      return {
        src: `data:image/jpeg;base64,${btoa(chunks.join(''))}`,
        width: WORKSPACE_PREVIEW_WIDTH,
        height: WORKSPACE_PREVIEW_HEIGHT,
      };
    } finally {
      signal.removeEventListener('abort', abort);
    }
  } finally {
    try {
      await renderer?.destroy();
    } finally {
      await isolated.dispose();
    }
  }
}
