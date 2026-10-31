import type {
  CrystalLocalBoxWire,
  LocalAgentEditorRequest,
  LocalAgentGeometryResult,
} from '@repo/api-contracts/local-ai/helper';
import { parse } from '@repo/crystal-format';
import { buildRasterScene, subtreeIds } from '@repo/design-render/rasterScene';
import { createRendererGeometryEnvironment } from '@repo/design-render/geometryEnvironment';
import { measureSceneGeometry } from '@repo/design-render/measureSceneGeometry';
import type { CrystalLocalBox } from '@repo/design-render/types';
import type { TextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import { LocalAgentEditorRequestError } from '@/platform';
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
 * parsed (leniently) and materialized on its own, never read from the open document, then the
 * canvas's scene-geometry projection and text metrics run over it.
 */
export async function measureLocalGeometry(
  request: Extract<LocalAgentEditorRequest, { op: 'geometry' }>,
  deps: LocalGeometryDeps,
): Promise<LocalAgentGeometryResult> {
  const provider = deps.provider;
  if (!provider) throw canvasNotReady();
  const parsed = parse(request.crystal, { mode: 'lenient' });
  const built = await buildRasterScene(parsed.doc, {
    rootIds: request.rootIds,
    maxNodes: LOCAL_GEOMETRY_LIMITS.maxNodes,
  });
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
  const { scene } = built;
  try {
    const nodeIds = scene.roots.flatMap((root) => subtreeIds(scene.graph, root));
    const fonts = await collectSceneFonts(scene.graph, deps.fonts, deps.signal);
    const measured = measureSceneGeometry({
      graph: scene.graph,
      nodeIds,
      environment: createRendererGeometryEnvironment(measurableFaces(fonts.faces)),
      textLayoutMetrics: provider,
      maxPasses: LOCAL_GEOMETRY_LIMITS.maxPasses,
      maxTextBytesPerPass: LOCAL_GEOMETRY_LIMITS.maxTextBytesPerPass,
    });
    return {
      op: 'geometry',
      boxes: [...measured.boxes].map(([id, box]) => [id, wireBox(box)]),
      textExtents: [...measured.textExtents].map(([id, extent]) => [
        id,
        { width: extent.width, height: extent.height },
      ]),
      substitutedFontIds: substitutedTextIds(scene.graph, nodeIds, fonts.missing),
      diagnostics: boundedDiagnostics([...scene.diagnostics, ...measured.diagnostics]),
    };
  } finally {
    await scene.dispose();
  }
}
