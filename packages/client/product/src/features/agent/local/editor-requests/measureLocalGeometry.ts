import { attachedCanvasScene } from '@/features/editor/core/workspace/attachedCanvasScene';
import type {
  LocalAgentEditorRequest,
  LocalAgentEditorWorkObserver,
  LocalAgentGeometryResult,
} from '@repo/api-contracts/local-ai/helper';
import { parse } from '@repo/crystal-format';
import {
  prepareRasterSceneScope,
  subtreeIds,
} from '@repo/design-render/rasterScene';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import {
  abortableWriteSlices,
  MAIN_THREAD_WRITE_SLICES,
} from '@/shared/mainThreadWriteSlices';
import {
  agentSceneSourceMatcher,
  matchLiveAgentScene,
  revisionSceneSource,
  type LiveSceneSource,
} from './matchLiveAgentScene';
import type { TextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import { LocalAgentEditorRequestError } from '@/platform';
import { localAgentEditorWork } from './localAgentEditorWork';
import {
  collectUsedSceneFonts,
  type FontResourceSource,
} from '@/features/detached-render/scene/sceneFonts';
import {
  LOCAL_GEOMETRY_LIMITS,
  loadGeometryFonts,
  measureGeometryResult,
  measureIsolatedGeometryScope,
  type IsolatedGeometryDeps,
} from './measureIsolatedGeometry';
export {
  LOCAL_GEOMETRY_LIMITS,
  boundedDiagnostics,
  wireBox,
} from './measureIsolatedGeometry';

export interface LocalGeometryDeps {
  /** The canvas's canonical text metrics; `null` until the canvas is ready. */
  readonly provider: TextLayoutMetricsProvider | null;
  readonly fonts: FontResourceSource;
  readonly liveCanvas?: CanvasSession;
  readonly observer?: LocalAgentEditorWorkObserver;
  readonly signal?: AbortSignal;
}

export function canvasNotReady(): LocalAgentEditorRequestError {
  return new LocalAgentEditorRequestError('unavailable', 'canvas not ready');
}

type GeometryRequest = Extract<LocalAgentEditorRequest, { op: 'geometry' }>;
type GeometryWork = ReturnType<typeof localAgentEditorWork>;

function geometryDepsOf(
  deps: LocalGeometryDeps,
  provider: TextLayoutMetricsProvider,
): IsolatedGeometryDeps {
  return {
    signal: deps.signal,
    loadFonts: async (usages, signal) => ({
      fonts: await collectUsedSceneFonts(usages, deps.fonts, signal),
      provider,
    }),
  };
}

/**
 * The answer of an open canvas whose document is at the request's `revision`: it holds the
 * requested design exactly, so nothing is parsed or compared. `undefined` sends the request to
 * the isolated paths (another revision, another page, a scope the canvas cannot certify).
 */
export async function measureRevisionGeometry(
  request: GeometryRequest,
  deps: LocalGeometryDeps,
): Promise<LocalAgentGeometryResult | undefined> {
  const canvas = deps.liveCanvas;
  if (
    !deps.provider ||
    request.revision === undefined ||
    canvas?.document.id !== request.documentId
  )
    return undefined;
  const work = localAgentEditorWork(deps.observer, deps.signal);
  try {
    deps.signal?.throwIfAborted();
    work.start('build', 'sync');
    return await measureLiveGeometry(
      canvas,
      request,
      revisionSceneSource(
        canvas,
        request.revision,
        request.rootIds,
        'geometry',
        LOCAL_GEOMETRY_LIMITS.maxNodes,
      ),
      geometryDepsOf(deps, deps.provider),
      work,
    );
  } finally {
    work.fail();
  }
}

/** Measure the canonical page when `source` certifies it; ends the open `build` stage. */
async function measureLiveGeometry(
  canvas: CanvasSession,
  request: Readonly<{ pageId?: string; rootIds: readonly string[] }>,
  source: LiveSceneSource,
  geometryDeps: IsolatedGeometryDeps,
  work: GeometryWork,
): Promise<LocalAgentGeometryResult | undefined> {
  const candidate = matchLiveAgentScene(
    canvas,
    request,
    LOCAL_GEOMETRY_LIMITS.maxNodes,
    source,
  );
  work.end();
  if (!candidate) return undefined;
  const { graph, roots, nodes } = candidate;
  const nodeIds = roots.flatMap((root) => subtreeIds(graph, root));
  // Font loading can yield to document edits. Re-certify the captured inputs before
  // the synchronous projection and fall back to the original request on any mismatch.
  const version = graph.getVersion();
  const context = await loadGeometryFonts(
    { getAllNodes: () => nodes },
    geometryDeps,
    work,
  );
  if (
    canvas.binding.isCurrent() &&
    attachedCanvasScene(canvas)?.graph === graph &&
    graph.getVersion() === version &&
    source.matches()
  )
    return measureGeometryResult(graph, nodeIds, [], context, work);
  return undefined;
}

/**
 * The geometry the editor would show for the design in the request: its `.crystal` text is
 * parsed leniently. Measure the matching canonical graph or materialize the request in isolation.
 * Local drag and presentation overlays never participate in canonical geometry.
 */
export async function measureLocalGeometry(
  request: GeometryRequest,
  deps: LocalGeometryDeps,
): Promise<LocalAgentGeometryResult> {
  if (!deps.provider) throw canvasNotReady();
  const geometryDeps = geometryDepsOf(deps, deps.provider);
  const work = localAgentEditorWork(deps.observer, deps.signal);
  try {
    deps.signal?.throwIfAborted();
    work.start('parse', 'sync');
    const parsed = parse(request.crystal, { mode: 'lenient' });
    work.end();
    const canvas = deps.liveCanvas;
    const canPrepareLive =
      canvas?.document.id === request.documentId &&
      parsed.diagnostics.length === 0;
    work.start('build', canPrepareLive ? 'sync' : 'async');
    const scope = prepareRasterSceneScope(parsed.doc, request);
    if (canPrepareLive) {
      const live = await measureLiveGeometry(
        canvas,
        scope,
        agentSceneSourceMatcher(canvas, scope, 'geometry'),
        geometryDeps,
        work,
      );
      if (live) return live;
      work.start('build', 'async');
    }
    return await measureIsolatedGeometryScope(
      scope,
      {
        ...geometryDeps,
        buildSlices: deps.signal
          ? abortableWriteSlices(deps.signal)
          : MAIN_THREAD_WRITE_SLICES,
      },
      work,
    );
  } finally {
    work.fail();
  }
}
