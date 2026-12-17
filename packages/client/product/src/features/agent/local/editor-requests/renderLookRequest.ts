import {
  prepareLiveLookScene,
  type LocalLookScene,
} from './prepareLiveLookScene';
import {
  agentSceneSourceMatcher,
  revisionSceneSource,
  type LiveSceneSource,
} from './matchLiveAgentScene';
import {
  LOCAL_AGENT_RENDER_RESULT_LIMITS,
  LocalAgentEditorRequestSchema,
  type LocalAgentEditorRequest,
  type LocalAgentRenderResult,
} from '@repo/api-contracts/local-ai/helper';
import {
  canonicalProgramDefinition,
  parse,
  referencedImageKeys,
} from '@repo/crystal-format';
import {
  materializeRasterScene,
  prepareRasterSceneScope,
  sceneImageKeys,
} from '@repo/design-render/rasterScene';
import { getNodeRotatedVisualBounds } from '@repo/engine/geometry';
import { projectedSceneGraph } from '@repo/renderer/rendering/helpers/projectedSceneGraph';
import { NATIVE_SCENE_RESOURCE_LIMITS } from '@repo/engine/serialization';
import {
  bytesToBase64,
  computeImageHash,
  isStoredImageKey,
  devTrace,
  devTraceId,
  measureDevWork,
} from '@repo/shared';
import {
  CANDIDATE_RENDER_LIMITS,
  type SceneRasterizerRequestV1,
  type SceneRasterizerResultV1,
} from '@repo/renderer';
import {
  parseProgramNotDrawn,
  parseProgramRenderDiagnostic,
} from '@repo/renderer/render-core/channels/scenePrograms';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import type { DetachedRenderRealm } from '@/features/detached-render/detachedRenderRealm';
import { DETACHED_RENDER_MAX_NODES } from '@/features/detached-render/detachedRenderLimits';
import { prepareDesignScene } from '@/features/detached-render/scene/prepareDesignScene';
import {
  describeRasterFailure,
  isTimeoutFailure,
  namesLimit,
} from '@/features/detached-render/rasterFailure';
import type { LocalEditorFontFace } from '@/features/detached-render/scene/sceneFonts';
import {
  resolvedInSceneSnapshot,
  sceneResourceBundle,
} from '@/features/detached-render/scene/sceneResources';
import {
  abortableWriteSlices,
  MAIN_THREAD_WRITE_SLICES,
} from '@/shared/mainThreadWriteSlices';
import { localAgentEditorWork } from './localAgentEditorWork';
import { captureLiveLook, type LocalLookCapture } from './captureLiveLook';
import { boundedDiagnostics } from './measureIsolatedGeometry';

const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;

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
 * An agent's look: the requested roots drawn as one picture fitted to the request, with the
 * settled geometry, fonts, images and programs it used. A canvas at the request's revision, or
 * one matching its text, exports the frames it already draws; any other scope renders in
 * isolation from the request-owned document. Runs in whichever realm `deps` is.
 */
export async function renderLookRequest(
  request: RenderRequest,
  deps: DetachedRenderRealm,
): Promise<LocalAgentRenderResult> {
  const work = localAgentEditorWork(deps.observer, deps.signal);
  const traceId = devTraceId('look');
  const start = performance.now();
  let phaseStart = start;
  const tracePhase = (operation: string): void => {
    const now = performance.now();
    try {
      devTrace('design-agent.look-phase', {
        requestId: traceId,
        operation,
        elapsedMs: now - phaseStart,
        requestElapsedMs: now - start,
      });
    } catch {
      /* Diagnostics cannot fail a look. */
    }
    phaseStart = now;
  };
  const checked = LocalAgentEditorRequestSchema.safeParse(request);
  if (!checked.success)
    return failure(
      checked.error.issues.some(
        (issue) =>
          issue.message.includes('too large') || issue.code === 'too_big',
      )
        ? 'too-large'
        : 'render-failed',
      'invalid request-owned render resources',
    );
  const canvas = deps.liveCanvas;
  const canCapture =
    canvas?.document.id === request.documentId &&
    !!canvas.getEngine() &&
    !!canvas.getExportChannel()?.exportSelection;
  // At the helper's revision the open canvas holds the request; no text is read.
  if (canCapture && request.revision !== undefined) {
    work.start('build', 'sync');
    const source = revisionSceneSource(
      canvas,
      request.revision,
      request.rootIds,
      'exact',
      DETACHED_RENDER_MAX_NODES,
    );
    const candidate = measureDevWork(
      'agent.look.prepare-live',
      () =>
        prepareLiveLookScene(
          canvas,
          request,
          DETACHED_RENDER_MAX_NODES,
          source,
          {
            get(id) {
              const def = canvas.document.programs.get(id);
              return def && canonicalProgramDefinition(def);
            },
          },
        ),
      () => ({ roots: request.rootIds.length }),
    );
    work.end(candidate ? 'completed' : 'failed');
    const supplied =
      candidate &&
      suppliedImages(request, () => new Set(sceneImageKeys(candidate.graph)));
    if (candidate && supplied instanceof Map) {
      tracePhase('prepare-revision');
      return captureLookScene(
        candidate,
        {
          request,
          deps,
          liveSource: () => source,
          suppliedImages: supplied,
          work,
          tracePhase,
        },
        canvas,
      );
    }
    // The request's own text decides what an image it supplies may be.
    await candidate?.dispose();
  }
  work.start('parse', 'sync');
  deps.signal?.throwIfAborted();
  const parsed = parse(request.crystal, { mode: 'lenient' });
  work.end();
  tracePhase('parse');
  work.start('resources', 'sync', { itemCount: request.images?.length ?? 0 });
  const supplied = suppliedImages(request, () =>
    referencedImageKeys(parsed.doc),
  );
  if (!(supplied instanceof Map)) return supplied;
  work.end('completed', {
    byteCount: [...supplied.values()].reduce(
      (total, bytes) => total + bytes.byteLength,
      0,
    ),
  });
  const canPrepareLive = canCapture && parsed.diagnostics.length === 0;
  work.start('build', canPrepareLive ? 'sync' : 'async');
  const scope = prepareRasterSceneScope(parsed.doc, request);
  const sourceMatcher =
    canvas?.document.id === request.documentId
      ? agentSceneSourceMatcher(canvas, scope)
      : undefined;
  const context = {
    request,
    deps,
    // Isolated preparation can discard unpainted or unavailable roots. Only that
    // reduced selection needs its own dependency closure.
    liveSource: (roots: readonly string[]) =>
      sourceMatcher &&
      (sameMembers(roots, scope.rootIds)
        ? sourceMatcher
        : agentSceneSourceMatcher(
            canvas!,
            prepareRasterSceneScope(scope.document, { rootIds: [...roots] }),
          )),
    suppliedImages: supplied,
    work,
    tracePhase,
  };
  const candidate =
    canPrepareLive && sourceMatcher
      ? measureDevWork(
          'agent.look.prepare-live',
          () =>
            prepareLiveLookScene(
              canvas,
              scope,
              DETACHED_RENDER_MAX_NODES,
              sourceMatcher,
              { get: (id) => scope.document.programs?.get(id) },
            ),
          () => ({
            nodes: parsed.doc.nodes.size,
            roots: request.rootIds.length,
          }),
        )
      : undefined;
  if (candidate) {
    work.end();
    return captureLookScene(candidate, context, canvas);
  }
  if (canPrepareLive) work.start('build', 'async');
  const built = await materializeRasterScene(
    scope,
    DETACHED_RENDER_MAX_NODES,
    deps.signal ? abortableWriteSlices(deps.signal) : MAIN_THREAD_WRITE_SLICES,
  );
  work.end(built.ok ? 'completed' : 'failed');
  if (!built.ok) return failure(built.reason, built.detail);
  const { scene } = built;
  return captureLookScene(
    { ...scene, programs: scene.workspace.programs },
    context,
    canvas,
  );
}

/** The image bytes a request supplies, each referenced by its design and true to its key. */
function suppliedImages(
  request: RenderRequest,
  references: () => ReadonlySet<string>,
): Map<string, Uint8Array> | LocalAgentRenderResult {
  const supplied = new Map<string, Uint8Array>();
  if (!request.images?.length) return supplied;
  const referenced = references();
  for (const resource of request.images) {
    if (!referenced.has(resource.key))
      return failure(
        'render-failed',
        'unreferenced request-owned image resource',
      );
    const bytes = Uint8Array.from(atob(resource.base64), (char) =>
      char.charCodeAt(0),
    );
    if (
      isStoredImageKey(resource.key) &&
      computeImageHash(bytes) !== resource.key
    )
      return failure('render-failed', 'request-owned image checksum mismatch');
    supplied.set(resource.key, bytes);
  }
  return supplied;
}

function sameMembers(
  left: readonly string[],
  right: readonly string[],
): boolean {
  const members = new Set(left);
  return (
    members.size === new Set(right).size && right.every((id) => members.has(id))
  );
}

async function captureLookScene(
  scene: LocalLookScene,
  {
    request,
    deps,
    liveSource,
    suppliedImages,
    work,
    tracePhase,
  }: {
    request: RenderRequest;
    deps: DetachedRenderRealm;
    /** What certifies the open canvas for these selected roots, when it may draw them. */
    liveSource: (roots: readonly string[]) => LiveSceneSource | undefined;
    suppliedImages: ReadonlyMap<string, Uint8Array>;
    work: ReturnType<typeof localAgentEditorWork>;
    tracePhase: (phase: string) => void;
  },
  canvas: CanvasSession | undefined,
): Promise<LocalAgentRenderResult> {
  tracePhase('build-scene');
  devTrace('design-agent.look-scene-prepared', () => ({
    source: scene.snapshot ? 'open-canvas' : 'request',
    rootCount: scene.roots.length,
  }));
  try {
    const { graph } = scene;
    const prepared = await prepareDesignScene(scene, {
      loadFonts: deps.loadFonts,
      imageScope: 'selection',
      images: async (key) => suppliedImages.get(key) ?? deps.images(key),
      ...(deps.createRasterByteSource
        ? { createRasterByteSource: deps.createRasterByteSource }
        : {}),
      ...(deps.observer ? { observer: deps.observer } : {}),
      ...(deps.signal ? { signal: deps.signal } : {}),
      work,
      trace: tracePhase,
    });
    if (!prepared.ok) return failure(prepared.reason, prepared.detail);
    const {
      nodeIds,
      paintedRoots,
      unpaintedRoots,
      selectedRoots,
      fonts,
      fontBytes,
      missingImages,
      snapshot,
      snapshotHash,
      usesPrograms,
      unrendered,
      diagnostics,
    } = prepared;
    const stated = new Map(
      nodeIds.map((id) => [id, graph.getNode(id)!.components.transform]),
    );
    let rendered:
      SceneRasterizerResultV1 | { ok: true; artifact: LocalLookCapture };
    try {
      const rasterRequest: Omit<SceneRasterizerRequestV1, 'materialization'> = {
        ...(deps.observer ? { onPhase: deps.observer } : {}),
        // Only the requested roots are drawn; component sources ride along in the snapshot.
        selection: { rootIds: [...selectedRoots] },
        layoutContext: 'snapshot',
        // Canonical candidate geometry owns the final bounds and scale, before one render.
        framing: {
          kind: 'fit-selection',
          maxEdgePx: request.maxEdgePx,
          maxScale: request.maxScale,
        },
        viewport: {
          scale: 1,
          width: 1,
          height: 1,
          contentsOnly: false,
          background:
            request.background === null
              ? { kind: 'transparent' }
              : { kind: 'solid', rgba: solidRgba(request.background) },
          maxOutputBytes: MAX_OUTPUT_BYTES,
        },
        ...(deps.signal ? { signal: deps.signal } : {}),
      };
      // The canvas reports no program it refused, so a look that uses programs is drawn in an
      // isolated session, which reports each one (`program-not-drawn:` diagnostics).
      const expected =
        !usesPrograms &&
        canvas?.document.id === request.documentId &&
        missingImages.length === 0 &&
        fonts.missing.length === 0 &&
        fonts.faces.length <= NATIVE_SCENE_RESOURCE_LIMITS.maxFonts &&
        fontBytes <= CANDIDATE_RENDER_LIMITS.maxInputResourceBytes &&
        fonts.faces.every(
          (font) =>
            font.bytes.byteLength <= NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes,
        ) &&
        (request.images ?? []).every((image) => isStoredImageKey(image.key))
          ? (scene.source ?? liveSource(selectedRoots))
          : undefined;
      // A miss renders this scene in isolation: a prepared live snapshot is already certified.
      const live = expected
        ? await captureLiveLook(
            {
              ...rasterRequest,
              materialization: {
                snapshot,
                snapshotHash,
                // Live capture uses the open renderer's resident fonts and images.
                resources: sceneResourceBundle([], [], []),
              },
            },
            expected,
            canvas!,
            deps.pngComposer,
            deps.observer,
          )
        : null;
      tracePhase(live ? 'capture-live' : 'capture-isolated');
      if (live) {
        rendered = { ok: true, artifact: live };
      } else {
        deps.signal?.throwIfAborted();
        let materialized: Awaited<ReturnType<typeof prepared.materialize>>;
        try {
          materialized = await prepared.materialize();
        } catch (error) {
          deps.signal?.throwIfAborted();
          const detail = error instanceof Error ? error.message : String(error);
          return failure(
            namesLimit(detail) ? 'too-large' : 'render-failed',
            detail,
          );
        }
        const requestWithResources = {
          ...rasterRequest,
          materialization: materialized.materialization,
        };
        rendered = materialized.binarySource
          ? await deps.rasterizer.rasterize(
              requestWithResources,
              materialized.binarySource,
            )
          : await deps.rasterizer.rasterize(requestWithResources);
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return failure(
        deps.signal?.aborted ? 'timeout' : 'render-failed',
        detail,
      );
    }
    tracePhase('rasterize');
    if (!rendered.ok) {
      const detail =
        rendered.failures.map(describeRasterFailure).join('; ') ||
        'render failed';
      const timedOut =
        deps.signal?.aborted === true ||
        rendered.failures.some(isTimeoutFailure);
      return failure(timedOut ? 'timeout' : 'render-failed', detail);
    }
    const frame = rendered.artifact.framing;
    if (!frame)
      return failure(
        'render-failed',
        'rasterizer did not return selection framing',
      );
    // Reuse the renderer's settled layout for metadata; no second measurement or render.
    work.start('geometry', 'async');
    const { bounds, scale } = frame;
    const settled = new Map(
      frame.geometry.map(({ id, transform }) => [id, transform]),
    );
    const rootBounds = new Map(
      frame.roots.map(({ id, bounds }) => [id, bounds]),
    );
    // Nested requested roots are painted by their ancestor. Frame them through the
    // same settled transforms without replaying layout as document edits.
    const settledGraph = projectedSceneGraph(graph, (id) => {
      const node = graph.getNode(id);
      const transform = settled.get(id);
      return node && transform
        ? { ...node, components: { ...node.components, transform } }
        : node;
    });
    const geometry: [string, ReturnType<typeof rotatedBox>][] = nodeIds.map(
      (id) => [id, rotatedBox(settled.get(id) ?? stated.get(id)!)],
    );
    const geometryChangedIds = geometry
      .filter(([id, box]) => !sameBox(stated.get(id)!, box))
      .map(([id]) => id);
    // One entry per program, whatever the session reported more than once.
    const programsNotDrawn = new Map<
      string,
      { programId: string; reason: string }
    >(unrendered.map((entry) => [entry.programId, { ...entry }]));
    for (const entry of rendered.artifact.diagnostics) {
      // A program the session refused is answered as such, not as an opaque diagnostic.
      const feature = (entry as { feature?: unknown }).feature;
      const refused =
        typeof feature === 'string' ? parseProgramNotDrawn(feature) : null;
      const warning =
        typeof feature === 'string'
          ? parseProgramRenderDiagnostic(feature)
          : null;
      if (refused) {
        if (!programsNotDrawn.has(refused.programId))
          programsNotDrawn.set(refused.programId, { ...refused });
      } else if (warning) {
        diagnostics.add(`program ${warning.programId}: ${warning.reason}`);
      } else if (
        typeof feature === 'string' &&
        resolvedInSceneSnapshot(feature)
      ) {
        continue;
      } else {
        // What was drawn lossily, and where: `missing-resource:image:<id> on <nodeId>`.
        const nodeId = (entry as { nodeId?: unknown }).nodeId;
        diagnostics.add(
          `render:${typeof feature === 'string' ? feature : 'diagnostic'}${
            typeof nodeId === 'string' ? ` on ${nodeId}` : ''
          }`,
        );
      }
    }

    work.end('completed', { itemCount: nodeIds.length });
    work.start('png', 'sync', { byteCount: rendered.artifact.pngBytes.length });
    const pngBase64 = bytesToBase64(rendered.artifact.pngBytes);
    work.end();
    return {
      op: 'render',
      ok: true,
      pngBase64,
      width: rendered.artifact.width,
      height: rendered.artifact.height,
      scale,
      bounds,
      // Approximate by design: a root's pixels are its rotated visual bounds scaled, not the
      // device rect render-core actually exported (which snaps to whole pixels and may differ
      // by a pixel). Multi-root capture shares one raster job, preserving those edge pixels.
      roots: paintedRoots.map((id) => {
        const root =
          rootBounds.get(id) ?? getNodeRotatedVisualBounds(settledGraph, id);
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
      unpaintedRoots: [...unpaintedRoots],
      geometry,
      geometryChangedIds,
      fontSubstitutions: fonts.missing.map((requested) => ({
        requested,
        used: fallbackFor(requested, fonts.faces),
        reason: 'unknown-family' as const,
      })),
      missingImages: [...missingImages],
      ...(programsNotDrawn.size > 0
        ? {
            programsNotDrawn: [...programsNotDrawn.values()].slice(
              0,
              LOCAL_AGENT_RENDER_RESULT_LIMITS.programsNotDrawn,
            ),
          }
        : {}),
      diagnostics: boundedDiagnostics(diagnostics),
    };
  } finally {
    work.fail();
    work.start('disposal', 'async');
    let disposed = false;
    try {
      await scene.dispose();
      disposed = true;
    } finally {
      if (disposed) work.end();
      else work.fail();
    }
  }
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

function fallbackFor(
  requested: { family: string; weight: number; italic: boolean },
  faces: readonly LocalEditorFontFace[],
): { family: string; weight: number; italic: boolean } {
  const fallbacks = faces.filter((face) => face.isFallback);
  const face =
    fallbacks.find(
      (candidate) =>
        candidate.weight === requested.weight &&
        candidate.italic === requested.italic,
    ) ?? fallbacks[0];
  return face
    ? { family: face.family, weight: face.weight, italic: face.italic }
    : requested;
}
