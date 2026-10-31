import type {
  LocalAgentEditorRequest,
  LocalAgentRenderResult,
} from '@repo/api-contracts/local-ai/helper';
import { parse } from '@repo/crystal-format';
import {
  buildRasterScene,
  rootPaintsNothing,
  sceneImageKeys,
  subtreeIds,
} from '@repo/design-render/rasterScene';
import { createRendererGeometryEnvironment } from '@repo/design-render/geometryEnvironment';
import { measureSceneGeometry } from '@repo/design-render/measureSceneGeometry';
import { getNodeRotatedVisualBounds, type Bounds } from '@repo/engine/geometry';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
  NATIVE_SCENE_RESOURCE_LIMITS,
  type NativeSceneImageResourceV1,
} from '@repo/engine/serialization';
import type { SceneGraph } from '@repo/engine/scene';
import type { SceneRasterizerV1 } from '@repo/renderer';
import { parseCandidateImageDimensions } from '@repo/renderer/render-core/browserCandidateRuntime';
import type { TextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import {
  boundedDiagnostics,
  canvasNotReady,
  LOCAL_GEOMETRY_LIMITS,
} from './measureLocalGeometry';
import {
  collectSceneFonts,
  measurableFaces,
  type FontResourceSource,
  type LocalEditorFontFace,
} from './localEditorFonts';

/** The server rasterizer's scene bound (`render-core-design-rasterizer`). */
export const LOCAL_LOOK_MAX_NODES = 5000;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;

export interface LocalLookDeps {
  /** The canvas's canonical text metrics; `null` until the canvas is ready. */
  readonly provider: TextLayoutMetricsProvider | null;
  readonly rasterizer: SceneRasterizerV1;
  /** The open document's image bytes by key; `undefined` when it cannot load one. */
  images(key: string): Promise<Uint8Array | undefined>;
  readonly fonts: FontResourceSource;
  readonly signal?: AbortSignal;
}

type RenderRequest = Extract<LocalAgentEditorRequest, { op: 'render' }>;

const failure = (
  reason: Extract<LocalAgentRenderResult, { ok: false }>['reason'],
  detail: string,
): LocalAgentRenderResult => ({
  op: 'render',
  ok: false,
  reason,
  detail: detail.slice(0, 2000),
});

/**
 * Draws the design in the request the way the canvas would: its `.crystal` text is materialized
 * on its own (never the open document), the canvas's scene-geometry projection settles it with
 * the canvas's text metrics and font residency, and the editor's detached render-core rasterizer
 * paints the requested roots into one picture no larger than `maxEdgePx` on its longer edge.
 */
export async function renderLocalLook(
  request: RenderRequest,
  deps: LocalLookDeps,
): Promise<LocalAgentRenderResult> {
  const provider = deps.provider;
  if (!provider) throw canvasNotReady();
  const parsed = parse(request.crystal, { mode: 'lenient' });
  const built = await buildRasterScene(parsed.doc, {
    ...(request.pageId === undefined ? {} : { pageId: request.pageId }),
    rootIds: request.rootIds,
    maxNodes: LOCAL_LOOK_MAX_NODES,
  });
  if (!built.ok) return failure(built.reason, built.detail);
  const { scene } = built;
  try {
    const { graph } = scene;
    const diagnostics = new Set(scene.diagnostics);
    const nodeIds = scene.roots.flatMap((root) => subtreeIds(graph, root));
    const stated = new Map(
      nodeIds.map((id) => [id, graph.getNode(id)!.components.transform]),
    );

    const fonts = await collectSceneFonts(graph, deps.fonts, deps.signal);
    const measured = measureSceneGeometry({
      graph,
      nodeIds,
      environment: createRendererGeometryEnvironment(measurableFaces(fonts.faces)),
      textLayoutMetrics: provider,
      maxPasses: LOCAL_GEOMETRY_LIMITS.maxPasses,
      maxTextBytesPerPass: LOCAL_GEOMETRY_LIMITS.maxTextBytesPerPass,
    });
    for (const code of measured.diagnostics) diagnostics.add(code);
    if (measured.patches.size > 0) {
      // Settle the scene as the canvas would before painting it.
      await scene.workspace.atomic('Local look geometry', () => {
        for (const [id, box] of measured.patches)
          graph.updateComponent(id, 'transform', box, {
            preserveFractionalTransform: true,
          });
      });
    }

    const unpaintedRoots = scene.roots.filter((id) => rootPaintsNothing(graph, id));
    const paintedRoots = scene.roots.filter((id) => !unpaintedRoots.includes(id));
    if (paintedRoots.length === 0)
      return failure(
        'nothing-painted',
        `no requested root paints anything: ${unpaintedRoots.join(', ')}`,
      );
    const rootBounds = new Map(
      paintedRoots.map((id) => [id, getNodeRotatedVisualBounds(graph, id)]),
    );
    const bounds = union([...rootBounds.values()]);
    const scale = Math.min(
      request.maxScale,
      request.maxEdgePx / Math.max(bounds.width, bounds.height, 1e-9),
    );
    const width = Math.max(1, Math.ceil(bounds.width * scale));
    const height = Math.max(1, Math.ceil(bounds.height * scale));

    // Reported in the design's own coordinates, before the picture is moved to its origin.
    const geometry: [string, ReturnType<typeof rotatedBox>][] = nodeIds.map((id) => [
      id,
      rotatedBox(graph.getNode(id)!.components.transform),
    ]);
    const geometryChangedIds = nodeIds.filter(
      (id) => !sameBox(stated.get(id)!, graph.getNode(id)!.components.transform),
    );

    // The rasterizer draws world (0, 0) at the picture's top-left: move the page there.
    if (bounds.x !== 0 || bounds.y !== 0) {
      await scene.workspace.atomic('Local look origin', () => {
        for (const rootId of graph.getRootIds()) {
          const transform = graph.getNode(rootId)!.components.transform;
          graph.updateComponent(
            rootId,
            'transform',
            { x: transform.x - bounds.x, y: transform.y - bounds.y },
            { preserveFractionalTransform: true },
          );
        }
      });
    }

    const { images, missingImages } = await collectImages(graph, deps.images);
    const snapshotRoots = canonicalRoots(graph, paintedRoots);
    const snapshot = encodeNativeSceneSnapshot(graph, snapshotRoots);
    const resources = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: fonts.faces.map(fontResource),
      images,
      tokenSets: [],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    });
    const rendered = await deps.rasterizer.rasterize({
      materialization: {
        snapshot,
        resources,
        snapshotHash: hashNativeSceneSnapshot(snapshot),
      },
      selection: { rootIds: snapshotRoots },
      viewport: {
        scale,
        // World units: the rasterizer paints `width × scale` device pixels.
        width: bounds.width,
        height: bounds.height,
        contentsOnly: false,
        background:
          request.background === null
            ? { kind: 'transparent' }
            : { kind: 'solid', rgba: solidRgba(request.background) },
        maxOutputBytes: MAX_OUTPUT_BYTES,
      },
      ...(deps.signal ? { signal: deps.signal } : {}),
    });
    if (!rendered.ok)
      return failure(
        'render-failed',
        rendered.failures.map(describeFailure).join('; ') || 'render failed',
      );
    for (const entry of rendered.artifact.diagnostics)
      diagnostics.add(`render:${(entry as { code?: string }).code ?? 'diagnostic'}`);

    return {
      op: 'render',
      ok: true,
      pngBase64: bytesToBase64(rendered.artifact.pngBytes),
      width,
      height,
      scale,
      bounds,
      roots: paintedRoots.map((id) => {
        const root = rootBounds.get(id)!;
        return {
          id,
          bounds: root,
          pixels: {
            x: (root.x - bounds.x) * scale,
            y: (root.y - bounds.y) * scale,
            width: root.width * scale,
            height: root.height * scale,
          },
        };
      }),
      unpaintedRoots,
      geometry,
      geometryChangedIds,
      fontSubstitutions: fonts.missing.map((requested) => ({
        requested,
        used: fallbackFor(requested, fonts.faces),
        reason: 'unknown-family' as const,
      })),
      missingImages,
      diagnostics: boundedDiagnostics(diagnostics),
    };
  } finally {
    await scene.dispose();
  }
}

function union(boxes: readonly Bounds[]): Bounds {
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Painted roots minus those inside another one: a snapshot root may not nest. */
function canonicalRoots(graph: SceneGraph, roots: readonly string[]): string[] {
  const selected = new Set(roots);
  return roots.filter(
    (id) => !graph.getAncestors(id).some((ancestor) => selected.has(ancestor.id)),
  );
}

function rotatedBox(transform: {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
}) {
  return {
    x: transform.x,
    y: transform.y,
    width: transform.width,
    height: transform.height,
    rotation: transform.rotation ?? 0,
  };
}

function sameBox(
  left: Parameters<typeof rotatedBox>[0],
  right: Parameters<typeof rotatedBox>[0],
): boolean {
  const close = (a: number, b: number) => Math.abs(a - b) < 1e-3;
  return (
    close(left.x, right.x) &&
    close(left.y, right.y) &&
    close(left.width, right.width) &&
    close(left.height, right.height) &&
    close(left.rotation ?? 0, right.rotation ?? 0)
  );
}

/** `#rrggbb` as the rasterizer's packed straight-alpha `0xRRGGBBAA`, opaque. */
function solidRgba(hex: string): number {
  return (Number.parseInt(hex.slice(1), 16) * 256 + 0xff) >>> 0;
}

function fontResource(face: LocalEditorFontFace) {
  return {
    id: `font:${face.family}:${face.weight}:${face.italic ? 'italic' : 'normal'}`,
    family: face.family,
    weight: face.weight,
    style: face.italic ? ('italic' as const) : ('normal' as const),
    bytes: Array.from(face.bytes),
    ...(face.subsetTag === undefined ? {} : { subsetTag: face.subsetTag }),
    ...(face.isFallback ? { isFallback: true } : {}),
  };
}

function fallbackFor(
  requested: { family: string; weight: number; italic: boolean },
  faces: readonly LocalEditorFontFace[],
): { family: string; weight: number; italic: boolean } {
  const fallbacks = faces.filter((face) => face.isFallback);
  const face =
    fallbacks.find(
      (candidate) =>
        candidate.weight === requested.weight && candidate.italic === requested.italic,
    ) ?? fallbacks[0];
  return face
    ? { family: face.family, weight: face.weight, italic: face.italic }
    : requested;
}

type ImageMime = NativeSceneImageResourceV1['mimeType'];

function sniffImageMime(bytes: Uint8Array): ImageMime | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
    return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (
    String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
  )
    return 'image/webp';
  return null;
}

/** Every image the scene draws that the document can serve; the rest are named, not fatal. */
async function collectImages(
  graph: SceneGraph,
  read: LocalLookDeps['images'],
): Promise<{
  images: Omit<NativeSceneImageResourceV1, 'contentHash'>[];
  missingImages: string[];
}> {
  const images: Omit<NativeSceneImageResourceV1, 'contentHash'>[] = [];
  const missingImages: string[] = [];
  for (const key of sceneImageKeys(graph)) {
    let bytes: Uint8Array | undefined;
    try {
      bytes = await read(key);
    } catch {
      bytes = undefined;
    }
    const mimeType = bytes ? sniffImageMime(bytes) : null;
    if (!bytes || !mimeType || bytes.byteLength > NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes) {
      missingImages.push(key);
      continue;
    }
    try {
      const { width, height } = parseCandidateImageDimensions(bytes, mimeType);
      images.push({ id: key, mimeType, width, height, bytes: Array.from(bytes) });
    } catch {
      missingImages.push(key);
    }
  }
  return { images, missingImages };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

function describeFailure(failure: unknown): string {
  if (typeof failure !== 'object' || failure === null) return String(failure);
  const record = failure as { kind?: unknown; message?: unknown };
  const kind = typeof record.kind === 'string' ? record.kind : 'failure';
  return typeof record.message === 'string' ? `${kind}: ${record.message}` : kind;
}
