import { agentSceneSourceMatcher, areIndependentFrameRoots, hasLivePreview } from './matchLiveAgentScene';
import type { LocalAgentEditorWorkObserver } from '@repo/api-contracts/local-ai/helper';
import { localAgentEditorWork } from './localAgentEditorWork';
import {
  capturePreparedScene,
  frameSceneSelection,
} from '@repo/renderer/render-core/capture';
import { type CrystalDocument } from '@repo/crystal-format';
import { devTrace, measureDevWork } from '@repo/shared';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import {
  effectiveSceneGraph,
  preflightSceneRasterizerRequest,
  type SceneRasterizerArtifactV1,
  type SceneRasterizerRequestV1,
} from '@repo/renderer';
import {
  createDetachedPngComposer,
  type DetachedPngComposer,
} from '@repo/renderer/render-core/browserCandidateRuntime';

export type LocalLookCapture = Pick<
  SceneRasterizerArtifactV1,
  'pngBytes' | 'width' | 'height' | 'framing' | 'diagnostics'
>;

/** Reuse a current canvas only while it certifies the exact request-owned scene.
 * A miss returns to isolated rendering; it never changes the live document or camera.
 */
export async function captureLiveLook(
  request: SceneRasterizerRequestV1,
  source: CrystalDocument,
  canvas: CanvasSession,
  pngComposer?: DetachedPngComposer,
  observer?: LocalAgentEditorWorkObserver,
  sourceMatcher?: ReturnType<typeof agentSceneSourceMatcher>,
): Promise<LocalLookCapture | null> {
  const work = localAgentEditorWork(observer, request.signal);
  work.start('live-capture', 'async');
  const miss = (reason: string): null => {
    work.end();
    devTrace('design-agent.look-live-miss', { reason });
    return null;
  };
  const prepared = measureDevWork('agent.look.preflight', () =>
    preflightSceneRasterizerRequest(request),
  );
  if (!prepared.ok || !prepared.value.framing || !canvas.binding.isCurrent())
    return miss('request-or-view-unavailable');
  const { selection, framing, viewport, timeoutMs } = prepared.value;
  const canonical = canvas.binding.getGraph();
  const page = canvas.binding.getPage();
  const engine = canvas.getEngine();
  const channel = canvas.getExportChannel();
  const exportSelection = channel?.exportSelection?.bind(channel);
  const local = canvas.getLocalScene();
  const graph = local ? effectiveSceneGraph(canonical, local) : canonical;
  const hasPreview = () => hasLivePreview(canvas, page.id);
  if (!engine || !exportSelection) return miss('renderer-unavailable');
  if (hasPreview()) return miss('active-preview');
  const expected =
    sourceMatcher ?? agentSceneSourceMatcher(canvas, source, selection.rootIds);
  if (!expected.matches()) return miss('different-source');
  // Settling publishes derived layout. Pin framing only after that publication.
  try {
    if (!(await engine.settleApplied())) return miss('scene-unsettled');
  } catch {
    request.signal?.throwIfAborted();
    return miss('scene-unavailable');
  }
  request.signal?.throwIfAborted();
  if (
    !canvas.binding.isCurrent() ||
    canvas.binding.getGraph() !== canonical ||
    canvas.binding.getPage() !== page ||
    canvas.getEngine() !== engine ||
    canvas.getLocalScene() !== local ||
    canvas.getExportChannel() !== channel ||
    hasPreview() ||
    !expected.matches()
  )
    return miss('scene-changed-during-settle');
  const roots = selection.rootIds;
  if (!areIndependentFrameRoots(graph, source, page.id, roots))
    return miss('non-independent-roots');
  if (prepared.value.nodeIds.some((id) => !graph.getNode(id)))
    return miss('missing-layout-context');
  const fitted = measureDevWork('agent.look.frame-selection', () =>
    frameSceneSelection(
      graph,
      roots,
      prepared.value.nodeIds,
      viewport,
      framing,
    ),
  );
  if (!fitted.ok) return miss('invalid-framing');
  const { bounds, scale } = fitted.framing;
  let invalidated = false;
  const invalidate = () => {
    invalidated = true;
  };
  const previewChanged = () => {
    if (hasPreview()) invalidate();
  };
  const unsubscribeLocal = local?.subscribe(invalidate);
  const unsubscribePresence = canvas.presence.subscribe(previewChanged);
  // A document write must not synchronously serialize the selection for every
  // pending export. Pin the inputs that can change rendered pixels, including
  // changes reverted before export returns. Compare authored content at delivery.
  const tokenVersion = canvas.document.tokenStore.getStoreVersion();
  const releasePrograms = canvas.document.programs.subscribe(invalidate);
  const dependencies = expected.pages
    .filter((dependency) => dependency.id !== page.id)
    .map(({ id }) => {
      const dependency = canvas.document.getPage(id)?.sceneGraph;
      return { id, graph: dependency, version: dependency?.getVersion() };
    });
  const version = canonical.getVersion();
  const current = () =>
    !invalidated &&
    !request.signal?.aborted &&
    canvas.binding.isCurrent() &&
    canvas.binding.getGraph() === canonical &&
    canvas.getLocalScene() === local &&
    canvas.binding.getPage() === page &&
    canvas.getEngine() === engine &&
    canvas.getExportChannel() === channel &&
    canonical.getVersion() === version &&
    canvas.document.tokenStore.getStoreVersion() === tokenVersion &&
    dependencies.every(
      ({ id, graph, version }) =>
        canvas.document.getPage(id)?.sceneGraph === graph &&
        graph?.getVersion() === version,
    ) &&
    !hasPreview();
  try {
    const composer = pngComposer ?? createDetachedPngComposer();
    const result = await capturePreparedScene({
      kind: 'selection',
      channel: { exportSelection },
      composer,
      origin: {
        deviceLeft: Math.floor(bounds.x * scale),
        deviceTop: Math.floor(bounds.y * scale),
      },
      rootIds: roots,
      viewport: fitted.viewport,
      signal: request.signal ?? new AbortController().signal,
      remainingMs: timeoutMs,
    });
    request.signal?.throwIfAborted();
    if (!current()) {
      devTrace('design-agent.look-live-invalidated', {
        invalidated,
        currentBinding: canvas.binding.isCurrent(),
        sameGraph: canvas.binding.getGraph() === canonical,
        sameLocal: canvas.getLocalScene() === local,
        samePage: canvas.binding.getPage() === page,
        sameEngine: canvas.getEngine() === engine,
        sameChannel: canvas.getExportChannel() === channel,
        sameVersion: canonical.getVersion() === version,
        preview: hasPreview(),
      });
      return miss('capture-changed');
    }
    if (!expected.matches()) return miss('source-changed');
    work.end('completed', {
      byteCount: result.bytes.length,
      pixelCount: result.width * result.height,
    });
    return {
      pngBytes: result.bytes,
      width: result.width,
      height: result.height,
      diagnostics: result.diagnostics,
      framing: fitted.framing,
    };
  } catch (error) {
    request.signal?.throwIfAborted();
    devTrace('design-agent.look-live-error', {
      detail: error instanceof Error ? error.message : String(error),
    });
    return miss('capture-failed');
  } finally {
    work.fail();
    releasePrograms();
    unsubscribeLocal?.();
    unsubscribePresence();
  }
}
