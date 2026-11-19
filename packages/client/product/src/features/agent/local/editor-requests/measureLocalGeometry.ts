import type {
  CrystalLocalBoxWire,
  LocalAgentEditorRequest,
  LocalAgentEditorWorkObserver,
  LocalAgentGeometryResult,
} from '@repo/api-contracts/local-ai/helper';
import { canonicalNumber, parse } from '@repo/crystal-format';
import {
  buildRasterScene,
  subtreeIds,
  type RasterScene,
} from '@repo/design-render/rasterScene';
import { createRendererGeometryEnvironment } from '@repo/design-render/geometryEnvironment';
import { measureSceneGeometry } from '@repo/design-render/measureSceneGeometry';
import { normalizeTransformForWrite, type BaseNode } from '@repo/engine/nodes';
import type { CrystalLocalBox } from '@repo/design-render/types';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { matchLiveAgentScene } from './matchLiveAgentScene';
import type { TextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import { LocalAgentEditorRequestError } from '@/platform';
import { localAgentEditorWork } from './localAgentEditorWork';
import {
  collectSceneFonts,
  measurableFaces,
  substitutedTextIds,
  type FontResourceSource,
} from './localEditorFonts';

/** The server's own geometry bounds (`renderer-crystal-geometry`), so both answer alike. */
export const LOCAL_GEOMETRY_LIMITS = {
  maxNodes: 2000,
  maxPasses: 8,
  maxTextBytesPerPass: 1024 * 1024,
} as const;

/** The helper's caps on one answer's diagnostics. */
const MAX_DIAGNOSTICS = 1000;
const MAX_DIAGNOSTIC_CHARS = 2000;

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

export function boundedDiagnostics(diagnostics: Iterable<string>): string[] {
  return [...new Set(diagnostics)]
    .sort()
    .slice(0, MAX_DIAGNOSTICS)
    .map((entry) => entry.slice(0, MAX_DIAGNOSTIC_CHARS));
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

/**
 * The geometry the editor would show for the design in the request: its `.crystal` text is
 * parsed leniently. Measure the matching canonical graph or materialize the request in isolation.
 * Local drag and presentation overlays never participate in canonical geometry.
 */
export async function measureLocalGeometry(
  request: Extract<LocalAgentEditorRequest, { op: 'geometry' }>,
  deps: LocalGeometryDeps,
): Promise<LocalAgentGeometryResult> {
  if (!deps.provider) throw canvasNotReady();
  const provider = deps.provider;
  const work = localAgentEditorWork(deps.observer, deps.signal);
  try {
    work.start('parse', 'sync');
    const parsed = parse(request.crystal, { mode: 'lenient' });
    work.end();
    const canvas = deps.liveCanvas;
    if (
      canvas?.document.id === request.documentId &&
      parsed.diagnostics.length === 0
    ) {
      work.start('build', 'sync');
      const candidate = matchLiveAgentScene(
        canvas,
        parsed.doc,
        request,
        LOCAL_GEOMETRY_LIMITS.maxNodes,
      );
      work.end();
      if (candidate) {
        const { graph, roots, sourceMatcher } = candidate;
        const nodeIds = roots.flatMap((root) => subtreeIds(graph, root));
        // Include fonts from component libraries participating in layout as well.
        const nodes = new Map(
          [...sourceMatcher.scope.nodes.keys()].map((id) => [
            id,
            graph.getNode(id)!,
          ]),
        );
        // Font loading can yield to document edits. Re-certify the captured inputs before
        // the synchronous projection and fall back to the original request on any mismatch.
        const version = graph.getVersion();
        if (
          nodeIds.every((id) => preservesRequestedTransform(nodes.get(id)!))
        ) {
          const fonts = await loadFonts({ getAllNodes: () => nodes });
          if (
            canvas.binding.isCurrent() &&
            canvas.binding.getGraph() === graph &&
            graph.getVersion() === version &&
            sourceMatcher.matches()
          ) {
            return measure(graph, nodeIds, [], fonts);
          }
        }
      }
    }
    work.start('build', 'async');
    const built = await buildRasterScene(parsed.doc, {
      rootIds: request.rootIds,
      maxNodes: LOCAL_GEOMETRY_LIMITS.maxNodes,
    });
    work.end(
      built.ok || built.reason === 'empty-scope' ? 'completed' : 'failed',
    );
    if (!built.ok) {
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
    try {
      const nodeIds = scene.roots.flatMap((root) =>
        subtreeIds(scene.graph, root),
      );
      return measure(
        scene.graph,
        nodeIds,
        scene.diagnostics,
        await loadFonts(scene.graph),
      );
    } finally {
      await scene.dispose();
    }
  } finally {
    work.fail();
  }

  async function loadFonts(graph: Parameters<typeof collectSceneFonts>[0]) {
    work.start('fonts', 'async');
    const fonts = await collectSceneFonts(graph, deps.fonts, deps.signal);
    work.end('completed', { itemCount: fonts.faces.length });
    return fonts;
  }
  function measure(
    graph: RasterScene['graph'],
    nodeIds: readonly string[],
    diagnostics: readonly string[],
    fonts: Awaited<ReturnType<typeof collectSceneFonts>>,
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
      diagnostics: boundedDiagnostics([
        ...diagnostics,
        ...measured.diagnostics,
      ]),
    };
  }
}

/** A retained native transform may have more precision than a .crystal import.
 * In that case only the request-owned materializer can supply its stated geometry. */
function preservesRequestedTransform(node: BaseNode): boolean {
  const transform = node.components.transform;
  const imported = normalizeTransformForWrite(node.type, transform);
  return (['x', 'y', 'width', 'height', 'rotation', 'skew'] as const).every(
    (key) =>
      imported[key] === undefined ||
      canonicalNumber(imported[key]!) === transform[key],
  );
}
