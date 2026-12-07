import type { UsedFont, UsedFontUsage } from '@repo/engine/nodes';
import {
  prepareLiveLookScene,
  type LocalLookScene,
} from './prepareLiveLookScene';
import {
  agentSceneSourceMatcher,
  revisionSceneSource,
  type LiveSceneSource,
} from './matchLiveAgentScene';
import { collectLookPrograms } from './collectLookPrograms';
import {
  LOCAL_AGENT_EDITOR_TIMEOUTS,
  LOCAL_AGENT_RENDER_RESULT_LIMITS,
  LocalAgentEditorRequestSchema,
  type LocalAgentEditorWorkObserver,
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
  rootPaintsNothing,
  sceneImageKeys,
  subtreeIds,
} from '@repo/design-render/rasterScene';
import { getNodeRotatedVisualBounds } from '@repo/engine/geometry';
import { projectedSceneGraph } from '@repo/renderer/rendering/helpers/projectedSceneGraph';
import {
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
  NATIVE_SCENE_RESOURCE_LIMITS,
  type NativeSceneImageResourceV1,
} from '@repo/engine/serialization';
import {
  bytesToBase64,
  computeImageHash,
  isStoredImageKey,
  devTrace,
  devTraceId,
  measureDevWork,
} from '@repo/shared';
import { localAgentEditorWork } from './localAgentEditorWork';
import { captureLiveLook, type LocalLookCapture } from './captureLiveLook';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import type { SceneGraph } from '@repo/engine/scene';
import {
  CANDIDATE_RENDER_LIMITS,
  type SceneRasterizerBoundaryFailureV1,
  type SceneRasterizerV1,
  type createRasterByteSource,
  type SceneRasterizerRequestV1,
  type SceneRasterizerResultV1,
} from '@repo/renderer';
import {
  type DetachedPngComposer,
  parseCandidateImageDimensions,
} from '@repo/renderer/render-core/browserCandidateRuntime';
import type { TextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import {
  PROGRAM_NO_DEFINITION_REASON,
  parseProgramNotDrawn,
  parseProgramRenderDiagnostic,
  programNotDrawn,
  type ProgramNotDrawn,
} from '@repo/renderer/render-core/channels/scenePrograms';
import { boundedDiagnostics } from './measureIsolatedGeometry';
import { LocalAgentEditorRequestError } from '../../../../platform/localAgentEditorRequestError';
import {
  collectUsedSceneFonts,
  residentSceneFonts,
  sceneFontUsages,
  type SceneFonts,
  type FontResourceSource,
  type LocalEditorFontFace,
} from './sceneFonts';
import {
  abortableWriteSlices,
  MAIN_THREAD_WRITE_SLICES,
} from '@/shared/mainThreadWriteSlices';
import {
  lookResourceBundle,
  lookFontMetadata,
  prepareLookResourceBundle,
  type LookImageSource,
} from './prepareLookResources';

export { resolveWorkerLookFonts } from './resolveWorkerLookFonts';

/** The server rasterizer's scene bound (`render-core-design-rasterizer`). */
export const LOCAL_LOOK_MAX_NODES = 5000;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
/** Why a defined program past the resource bundle's program limit draws nothing in a look. */
const TOO_MANY_PROGRAMS_REASON = 'too many programs in one look';

export interface LocalLookDeps {
  /** The canvas's canonical text metrics; `null` until the canvas is ready. */
  readonly provider: TextLayoutMetricsProvider | null;
  readonly rasterizer: SceneRasterizerV1;
  readonly liveCanvas?: CanvasSession;
  readonly pngComposer?: DetachedPngComposer;
  readonly renderOffThread?: RenderLookOffThread;
  /** The open document's image bytes by key; `undefined` when it cannot load one. */
  images(key: string): Promise<Uint8Array | undefined>;
  readonly fonts: FontResourceSource;
  readonly signal?: AbortSignal;
  readonly observer?: LocalAgentEditorWorkObserver;
}

/** Only resource bytes cross from the open document into the render worker. */
export interface LookEditorAccess {
  residentFonts(tuples: readonly UsedFont[]): SceneFonts;
  images(key: string): Promise<Uint8Array | undefined>;
}

export type RenderLookOffThread = (
  request: RenderRequest, editor: LookEditorAccess, signal: AbortSignal,
  observer?: LocalAgentEditorWorkObserver,
) => Promise<LocalAgentRenderResult>;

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
 * Draw the requested design using the editor's font residency and canonical layout.
 * A host worker renders it in isolation when it can. Otherwise, here, a canvas at the
 * request's revision, or one matching its text, exports independent frames directly;
 * other scopes render in isolation from the request-owned document.
 */
export async function renderLocalLook(
  request: RenderRequest,
  deps: LocalLookDeps,
): Promise<LocalAgentRenderResult> {
  if (deps.renderOffThread) {
    const signal = deps.signal ?? AbortSignal.timeout(LOCAL_AGENT_EDITOR_TIMEOUTS.renderMs);
    const editor: LookEditorAccess = {
      images: deps.images,
      residentFonts: (tuples) => residentSceneFonts(tuples, deps.fonts),
    };
    const result = await deps
      .renderOffThread(request, editor, signal, deps.observer)
      .catch((error: unknown) => {
        signal.throwIfAborted();
        if (error instanceof LocalAgentEditorRequestError) throw error;
        console.warn('[local-agent] off-thread look failed; rendering here', error);
        return null;
      });
    signal.throwIfAborted();
    // Without the worker the look renders here, as it does on a host without one.
    if (result && (result.ok || result.reason !== 'renderer-unavailable'))
      return result;
  }
  if (!deps.provider) throw new LocalAgentEditorRequestError('unavailable', 'canvas not ready');
  return renderLookRequest(request, {
    ...deps,
    loadFonts: (usages) => collectUsedSceneFonts(usages, deps.fonts, deps.signal),
  });
}

type LookExecution = Pick<LocalLookDeps, 'rasterizer' | 'liveCanvas' | 'images' | 'observer' | 'pngComposer' | 'signal'> &
  { loadFonts(usages: readonly UsedFontUsage[]): Promise<SceneFonts>; createRasterByteSource?: typeof createRasterByteSource };

/** The complete render operation. Its isolated graph never leaves the realm doing layout and rendering. */
export async function renderLookRequest(request: RenderRequest, deps: LookExecution): Promise<LocalAgentRenderResult> {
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
    const source = revisionSceneSource(canvas, request.revision, request.rootIds, 'exact', LOCAL_LOOK_MAX_NODES);
    const candidate = measureDevWork(
      'agent.look.prepare-live',
      () =>
        prepareLiveLookScene(
          canvas,
          request,
          LOCAL_LOOK_MAX_NODES,
          source,
          { get(id) {
            const def = canvas.document.programs.get(id);
            return def && canonicalProgramDefinition(def);
          } },
        ),
      () => ({ roots: request.rootIds.length }),
    );
    work.end(candidate ? 'completed' : 'failed');
    const supplied = candidate && suppliedImages(request, new Set(sceneImageKeys(candidate.graph)));
    if (candidate && supplied instanceof Map) {
      tracePhase('prepare-revision');
      return captureLookScene(candidate, {
        request,
        deps,
        liveSource: () => source,
        suppliedImages: supplied,
        work,
        tracePhase,
      }, canvas);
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
  const supplied = suppliedImages(request, referencedImageKeys(parsed.doc));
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
  const sourceMatcher = canvas?.document.id === request.documentId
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
  const candidate = canPrepareLive && sourceMatcher
    ? measureDevWork(
        'agent.look.prepare-live',
        () =>
          prepareLiveLookScene(
            canvas,
            scope,
            LOCAL_LOOK_MAX_NODES,
            sourceMatcher,
            { get: (id) => scope.document.programs?.get(id) },
          ),
        () => ({ nodes: parsed.doc.nodes.size, roots: request.rootIds.length }),
      )
    : undefined;
  if (candidate) {
    work.end();
    return captureLookScene(candidate, context, canvas);
  }
  if (canPrepareLive) work.start('build', 'async');
  const built = await materializeRasterScene(
    scope,
    LOCAL_LOOK_MAX_NODES,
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
  referenced: ReadonlySet<string>,
): Map<string, Uint8Array> | LocalAgentRenderResult {
  const supplied = new Map<string, Uint8Array>();
  for (const resource of request.images ?? []) {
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

function sameMembers(left: readonly string[], right: readonly string[]): boolean {
  const members = new Set(left);
  return members.size === new Set(right).size && right.every((id) => members.has(id));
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
    deps: LookExecution;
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
    const diagnostics = new Set(scene.diagnostics);
    const nodeIds = scene.roots.flatMap((root) => subtreeIds(graph, root));
    const stated = new Map(
      nodeIds.map((id) => [id, graph.getNode(id)!.components.transform]),
    );

    work.start('fonts', 'async');
    const fonts = await deps.loadFonts(sceneFontUsages(graph));
    work.end('completed', {
      itemCount: fonts.faces.length,
      byteCount: fonts.faces.reduce(
        (total, face) => total + face.bytes.byteLength,
        0,
      ),
    });
    tracePhase('collect-fonts');
    const unpaintedRoots = scene.roots.filter((id) =>
      rootPaintsNothing(graph, id),
    );
    const paintedRoots = scene.roots.filter(
      (id) => !unpaintedRoots.includes(id),
    );
    if (paintedRoots.length === 0)
      return failure(
        'nothing-painted',
        `no requested root paints anything: ${unpaintedRoots.join(', ')}`,
      );
    const fontBytes = fonts.faces.reduce(
      (total, font) => total + font.bytes.byteLength,
      0,
    );
    const { images, missingImages } = await collectLookImages(
      graph,
      async (key) => suppliedImages.get(key) ?? deps.images(key),
      {
        count: CANDIDATE_RENDER_LIMITS.maxResources - fonts.faces.length,
        bytes: CANDIDATE_RENDER_LIMITS.maxInputResourceBytes - fontBytes,
      },
      deps.observer,
      deps.signal,
    );
    deps.signal?.throwIfAborted();
    tracePhase('collect-images');
    work.start('snapshot', 'sync', { itemCount: nodeIds.length });
    const selectedRoots = canonicalRoots(graph, paintedRoots);
    // Keep the page's ancestor and sibling layout until the candidate session has
    // prepared canonical geometry. Extracting roots here loses parent Flex placement.
    const layoutRoots = canonicalRoots(graph, [
      ...new Set(
        selectedRoots.map((id) => {
          let root = id;
          for (
            let parent = graph.getParent(root);
            parent;
            parent = graph.getParent(root)
          )
            root = parent.id;
          return root;
        }),
      ),
    ]);
    const snapshotRoots = withComponentSources(graph, layoutRoots);
    let snapshot: ReturnType<typeof encodeNativeSceneSnapshot>;
    let snapshotHash: string;
    let programs: ReturnType<typeof collectLookPrograms>;
    let usesPrograms = false;
    // Programs this look draws nothing for before any renderer runs.
    const unrendered: ProgramNotDrawn[] = [];
    try {
      const preparedSnapshot = scene.snapshot;
      snapshot =
        preparedSnapshot &&
        snapshotRoots.length === preparedSnapshot.rootIds.length &&
        snapshotRoots.every(
          (id, index) => id === preparedSnapshot.rootIds[index],
        )
          ? preparedSnapshot
          : measureDevWork('agent.look.encode-snapshot', () =>
              encodeNativeSceneSnapshot(graph, snapshotRoots),
            );
      programs = measureDevWork('agent.look.program-resources', () =>
        collectLookPrograms(snapshot, scene.programs),
      );
      if (programs.omittedIds.length > 0)
        diagnostics.add(`programs-omitted:${programs.omittedIds.length}`);
      for (const id of programs.undefinedIds)
        unrendered.push(programNotDrawn(id, PROGRAM_NO_DEFINITION_REASON));
      for (const id of programs.omittedIds)
        unrendered.push(programNotDrawn(id, TOO_MANY_PROGRAMS_REASON));
      usesPrograms =
        programs.programs.length > 0 || programs.omittedIds.length > 0;
      snapshotHash = measureDevWork('agent.look.hash-snapshot', () =>
        hashNativeSceneSnapshot(snapshot),
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return failure(
        LIMIT_MESSAGE.test(detail) ? 'too-large' : 'render-failed',
        detail,
      );
    }
    work.end();
    tracePhase('encode-snapshot');
    let rendered:
      | SceneRasterizerResultV1
      | { ok: true; artifact: LocalLookCapture };
    try {
      const rasterRequest: Omit<SceneRasterizerRequestV1, 'materialization'> = {
        ...(deps.observer ? { onPhase: deps.observer } : {}),
        // Only the requested roots are drawn; component sources ride along in the snapshot.
        selection: { rootIds: selectedRoots },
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
        fonts.faces.every((font) => font.bytes.byteLength <= NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes) &&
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
                resources: lookResourceBundle([], [], []),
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
        work.start('snapshot', 'async', { itemCount: nodeIds.length });
        let resources;
        let binarySource;
        try {
          if (deps.createRasterByteSource) {
            resources = lookResourceBundle([], [], programs.programs);
            binarySource = await deps.createRasterByteSource(
              fonts.faces.map(face => ({ ...lookFontMetadata(face), bytes: face.bytes })), images, deps.signal, resources,
            );
          } else {
            resources = await prepareLookResourceBundle(fonts.faces, images, programs.programs, deps.signal);
          }
        } catch (error) {
          deps.signal?.throwIfAborted();
          const detail = error instanceof Error ? error.message : String(error);
          return failure(LIMIT_MESSAGE.test(detail) ? 'too-large' : 'render-failed', detail);
        }
        work.end();
        const requestWithResources = {
          ...rasterRequest,
          materialization: { snapshot, snapshotHash, resources },
        };
        rendered = binarySource
          ? await deps.rasterizer.rasterize(requestWithResources, binarySource)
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
        rendered.failures.map(describeFailure).join('; ') || 'render failed';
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
      } else
        diagnostics.add(
          `render:${(entry as { code?: string }).code ?? 'diagnostic'}`,
        );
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
      unpaintedRoots,
      geometry,
      geometryChangedIds,
      fontSubstitutions: fonts.missing.map((requested) => ({
        requested,
        used: fallbackFor(requested, fonts.faces),
        reason: 'unknown-family' as const,
      })),
      missingImages,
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

/** A snapshot or bundle error that names a size or count bound. */
const LIMIT_MESSAGE = /too many|too large|exceed|limit|budget/i;

function isTimeoutFailure(failure: unknown): boolean {
  if (typeof failure !== 'object' || failure === null) return false;
  const record = failure as { kind?: unknown; code?: unknown };
  return record.kind === 'cancelled' || record.code === 'deadline-exceeded';
}

/**
 * The selected roots plus every component set an instance under them renders that is not
 * already inside one of them, transitively, so the snapshot can resolve each instance. A set
 * that encloses a selected root cannot be a separate snapshot root and is left out.
 */
function withComponentSources(
  graph: SceneGraph,
  selected: readonly string[],
): string[] {
  const roots = [...selected];
  const inside = (id: string, of: readonly string[]) =>
    of.includes(id) ||
    graph.getAncestors(id).some((ancestor) => of.includes(ancestor.id));
  const queue = [...selected];
  while (queue.length > 0) {
    for (const id of subtreeIds(graph, queue.pop()!)) {
      const setId = graph.getNode(id)?.components.instance?.componentSetId;
      if (!setId || !graph.getNode(setId) || inside(setId, roots)) continue;
      if (selected.some((root) => inside(root, [setId]))) continue;
      roots.push(setId);
      queue.push(setId);
    }
  }
  // A set reached before one that encloses it is subsumed by the outer one.
  return canonicalRoots(graph, roots);
}

/** Painted roots minus those inside another one: a snapshot root may not nest. */
function canonicalRoots(graph: SceneGraph, roots: readonly string[]): string[] {
  const selected = new Set(roots);
  return roots.filter(
    (id) =>
      !graph.getAncestors(id).some((ancestor) => selected.has(ancestor.id)),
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

type ImageMime = NativeSceneImageResourceV1['mimeType'];


function sniffImageMime(bytes: Uint8Array): ImageMime | null {
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  )
    return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'image/jpeg';
  if (
    String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
  )
    return 'image/webp';
  return null;
}

/**
 * Every image the scene draws that the document can serve, within what the rasterizer admits
 * (`budget`: resources and input bytes left after the fonts); the rest are named, not fatal.
 */
export async function collectLookImages(
  graph: SceneGraph,
  read: LocalLookDeps['images'],
  budget: { count: number; bytes: number },
  observer?: LocalAgentEditorWorkObserver,
  signal?: AbortSignal,
): Promise<{
  images: LookImageSource[];
  missingImages: string[];
}> {
  const images: LookImageSource[] = [];
  const missingImages: string[] = [];
  let bytesLeft = budget.bytes;
  const keys = sceneImageKeys(graph);
  const startedAt = performance.now();
  let slowestItemMs = 0;
  const emit = (event: Parameters<LocalAgentEditorWorkObserver>[0]) => {
    try {
      observer?.(event);
    } catch {
      /* Best effort. */
    }
  };
  emit({
    stage: 'images',
    state: 'started',
    elapsedMs: 0,
    execution: 'async',
    itemCount: keys.length,
  });
  let itemIndex = 0;
  for (const key of keys) {
    signal?.throwIfAborted();
    emit({
      stage: 'images',
      state: 'progress',
      elapsedMs: performance.now() - startedAt,
      execution: 'async',
      itemIndex: itemIndex++,
      slowestItemMs,
    });
    const itemStartedAt = performance.now();
    let bytes: Uint8Array | undefined;
    try {
      bytes = await read(key);
    } catch {
      signal?.throwIfAborted();
      bytes = undefined;
    }
    slowestItemMs = Math.max(slowestItemMs, performance.now() - itemStartedAt);
    const mimeType = bytes ? sniffImageMime(bytes) : null;
    if (
      !bytes ||
      !mimeType ||
      bytes.byteLength > NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes ||
      bytes.byteLength > bytesLeft ||
      images.length >= budget.count
    ) {
      missingImages.push(key);
      continue;
    }
    try {
      const { width, height } = parseCandidateImageDimensions(bytes, mimeType);
      images.push({
        id: key,
        mimeType,
        width,
        height,
        // Own an independent copy across the remaining asynchronous reads.
        bytes: new Uint8Array(bytes),
      });
      bytesLeft -= bytes.byteLength;
    } catch {
      missingImages.push(key);
    }
  }
  emit({
    stage: 'images',
    state: 'completed',
    elapsedMs: performance.now() - startedAt,
    execution: 'async',
    itemCount: images.length,
    byteCount: budget.bytes - bytesLeft,
    slowestItemMs,
  });
  return { images, missingImages };
}

function describeFailure(failure: SceneRasterizerBoundaryFailureV1): string {
  const kind =
    failure.kind === 'operation-failed'
      ? `${failure.kind} (${failure.operation}/${failure.code})`
      : failure.kind;
  return 'message' in failure ? `${kind}: ${failure.message}` : kind;
}
