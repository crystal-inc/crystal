import type {
  CrystalLocalBoxWire,
  LocalAgentEditorRequest,
  LocalAgentEditorWorkObserver,
  LocalAgentGeometryResult,
} from '@repo/api-contracts/local-ai/helper';
import { parse } from '@repo/crystal-format';
import { createRendererGeometryEnvironment } from '@repo/design-render/geometryEnvironment';
import { measureSceneGeometry } from '@repo/design-render/measureSceneGeometry';
import {
  materializeRasterScene,
  prepareRasterSceneScope,
  subtreeIds,
  type RasterScene,
  type RasterSceneScope,
} from '@repo/design-render/rasterScene';
import type { CrystalLocalBox } from '@repo/design-render/types';
import type { UsedFontUsage } from '@repo/engine/nodes';
import type { TextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import type { WriteSlices } from '@repo/workspace/operations';
import { LocalAgentEditorRequestError } from '../../../../platform/localAgentEditorRequestError';
import { localAgentEditorWork } from './localAgentEditorWork';
import {
  measurableFaces,
  sceneFontUsages,
  substitutedTextIds,
  type SceneFonts,
} from '@/features/detached-render/scene/sceneFonts';
import {
  createRetainedGeometryScene,
  type GeometrySceneOutcome,
} from './retainedGeometryScene';
export { LocalAgentEditorRequestError };
export type {
  LocalEditorFontFace,
  SceneFonts,
} from '@/features/detached-render/scene/sceneFonts';

/** The same bounds as the server's renderer-crystal-geometry. */
export const LOCAL_GEOMETRY_LIMITS = {
  maxNodes: 2000,
  maxPasses: 8,
  maxTextBytesPerPass: 1024 * 1024,
} as const;

export type LocalGeometryRequest = Extract<
  LocalAgentEditorRequest,
  { op: 'geometry' }
>;
type GeometryWork = ReturnType<typeof localAgentEditorWork>;

export interface GeometryFontContext {
  fonts: SceneFonts;
  provider: TextLayoutMetricsProvider;
}

function unexpectedText(): never {
  throw new Error('A textless geometry scope requested font metrics');
}
const textlessGeometry: GeometryFontContext = {
  fonts: { faces: [], missing: [] },
  provider: { internFont: unexpectedText, measureText: unexpectedText },
};

export interface IsolatedGeometryDeps {
  loadFonts(
    usages: readonly UsedFontUsage[],
    signal?: AbortSignal,
  ): Promise<GeometryFontContext>;
  signal?: AbortSignal;
  observer?: LocalAgentEditorWorkObserver;
  buildSlices?: WriteSlices;
}

export function boundedDiagnostics(diagnostics: Iterable<string>): string[] {
  return [...new Set(diagnostics)]
    .sort()
    .slice(0, 1000)
    .map((entry) => entry.slice(0, 2000));
}

export function wireBox(box: CrystalLocalBox): CrystalLocalBoxWire {
  return {
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    rotation: box.rotation ?? 0,
    skew: box.skew ?? 0,
    flipHorizontal: box.flipHorizontal ?? false,
  };
}

type ReadGeometryScene = (
  scope: RasterSceneScope,
  maxNodes: number,
  consume: (outcome: GeometrySceneOutcome) => Promise<LocalAgentGeometryResult>,
  slices?: WriteSlices,
) => Promise<LocalAgentGeometryResult>;

const readFreshScene: ReadGeometryScene = async (
  scope,
  maxNodes,
  consume,
  slices,
) => {
  const built = await materializeRasterScene(scope, maxNodes, slices);
  try {
    return await consume(built);
  } finally {
    if (built.ok) await built.scene.dispose();
  }
};

/** A worker keeps one certified scratch scene across related requests. */
export function createIsolatedGeometrySession() {
  const scenes = createRetainedGeometryScene();
  return {
    measure: <Declined = never>(
      request: LocalGeometryRequest,
      deps: IsolatedGeometryDeps,
      declineIncompleteRevision?: () => Declined,
    ) =>
      measureGeometrySource(
        request,
        deps,
        (scope, limit, consume) =>
          scenes.read(
            request.documentId,
            scope,
            limit,
            request.crystal.length,
            consume,
          ),
        declineIncompleteRevision,
      ),
    dispose: scenes.dispose,
  };
}

/** Parse and measure the original request entirely in the realm that owns the scratch scene. */
export function measureIsolatedGeometry(
  request: LocalGeometryRequest,
  deps: IsolatedGeometryDeps,
): Promise<LocalAgentGeometryResult> {
  return measureGeometrySource(request, deps, readFreshScene);
}

async function measureGeometrySource<Declined = never>(
  request: LocalGeometryRequest,
  deps: IsolatedGeometryDeps,
  read: ReadGeometryScene,
  declineIncompleteRevision?: () => Declined,
): Promise<LocalAgentGeometryResult | Declined> {
  const work = localAgentEditorWork(deps.observer, deps.signal);
  try {
    deps.signal?.throwIfAborted();
    work.start('parse', 'sync');
    const parsed = parse(request.crystal, { mode: 'lenient' });
    work.end();
    // A revision can be answered from the open graph even if its companion
    // text is missing or only partially parsed. Check once in the worker.
    if (
      declineIncompleteRevision &&
      request.revision !== undefined &&
      (parsed.diagnostics.length > 0 ||
        parsed.doc.nodes.size === 0 ||
        request.rootIds.some((id) => !parsed.doc.nodes.has(id)))
    )
      return declineIncompleteRevision();
    work.start('build', 'async');
    return await measureIsolatedGeometryScope(
      prepareRasterSceneScope(parsed.doc, { rootIds: [...request.rootIds] }),
      deps,
      work,
      read,
    );
  } finally {
    work.fail();
  }
}

/** Finish the build stage for an already scoped request, including a failed live match. */
export async function measureIsolatedGeometryScope(
  scope: RasterSceneScope,
  deps: IsolatedGeometryDeps,
  work: GeometryWork,
  read: ReadGeometryScene = readFreshScene,
): Promise<LocalAgentGeometryResult> {
  deps.signal?.throwIfAborted();
  return read(
    scope,
    LOCAL_GEOMETRY_LIMITS.maxNodes,
    async (built) => {
      if (!built.ok) {
        deps.signal?.throwIfAborted();
        work.end(built.reason === 'empty-scope' ? 'completed' : 'failed');
        if (built.reason === 'too-large')
          throw new LocalAgentEditorRequestError('too-large', built.detail);
        return {
          op: 'geometry',
          boxes: [],
          textExtents: [],
          substitutedFontIds: [],
          diagnostics: ['empty-scope'],
        };
      }
      const scene = built.scene;
      deps.signal?.throwIfAborted();
      work.end();
      const nodeIds = scene.roots.flatMap((root) =>
        subtreeIds(scene.graph, root),
      );
      const { scopedNodes } = scene;
      const context = await loadGeometryFonts(
        scopedNodes ? { getAllNodes: () => scopedNodes } : scene.graph,
        deps,
        work,
      );
      return measureGeometryResult(
        scene.graph,
        nodeIds,
        scene.diagnostics,
        context,
        work,
      );
    },
    deps.buildSlices,
  );
}

export async function loadGeometryFonts(
  graph: Parameters<typeof sceneFontUsages>[0],
  deps: IsolatedGeometryDeps,
  work: GeometryWork,
): Promise<GeometryFontContext> {
  deps.signal?.throwIfAborted();
  work.start('fonts', 'async');
  const usages = sceneFontUsages(graph);
  if (!usages.length) {
    // An empty paragraph has no font usage but still needs a baseline measurement.
    let hasText = false;
    for (const node of graph.getAllNodes().values()) {
      if (node.components.text) {
        hasText = true;
        break;
      }
    }
    if (!hasText) {
      work.end('completed', { itemCount: 0 });
      return textlessGeometry;
    }
  }
  const context = await deps.loadFonts(usages, deps.signal);
  deps.signal?.throwIfAborted();
  work.end('completed', { itemCount: context.fonts.faces.length });
  return context;
}

export function measureGeometryResult(
  graph: RasterScene['graph'],
  nodeIds: readonly string[],
  diagnostics: readonly string[],
  { fonts, provider }: GeometryFontContext,
  work: GeometryWork,
): LocalAgentGeometryResult {
  work.start('geometry', 'sync', { itemCount: nodeIds.length });
  const measured = measureSceneGeometry({
    graph,
    nodeIds,
    environment: createRendererGeometryEnvironment(
      measurableFaces(fonts.faces),
    ),
    textLayoutMetrics: provider,
    maxPasses: LOCAL_GEOMETRY_LIMITS.maxPasses,
    maxTextBytesPerPass: LOCAL_GEOMETRY_LIMITS.maxTextBytesPerPass,
  });
  work.end('completed', { itemCount: measured.boxes.size });
  return {
    op: 'geometry',
    boxes: [...measured.boxes].map(([id, box]) => [id, wireBox(box)]),
    textExtents: [...measured.textExtents].map(([id, extent]) => [
      id,
      { width: extent.width, height: extent.height },
    ]),
    substitutedFontIds: substitutedTextIds(graph, nodeIds, fonts.missing),
    diagnostics: boundedDiagnostics([...diagnostics, ...measured.diagnostics]),
  };
}
