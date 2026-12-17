import type {
  LocalAgentEditorWorkObserver,
  LocalAgentEditorWorkStage,
} from '@repo/api-contracts/local-ai/helper';
import type { UsedFontUsage } from '@repo/engine/nodes';
import type { ProgramRegistry } from '@repo/engine/programs';
import { filterToTopLevel, type SceneGraph } from '@repo/engine/scene';
import {
  rootPaintsNothing,
  subtreeIds,
  readSceneImage,
} from '@repo/design-render/rasterScene';
import {
  encodeRenderableNativeSceneSnapshot,
  hashNativeSceneSnapshot,
  type NativeSceneSnapshotV4,
  type OmittedSnapshotNode,
  UnrenderableSnapshotNodeError,
} from '@repo/engine/serialization';
import {
  CANDIDATE_RENDER_LIMITS,
  type CanonicalMaterializationForRenderV1,
  type createRasterByteSource,
  type FrozenSceneResourceSourceV1,
} from '@repo/renderer';
import {
  PROGRAM_NO_DEFINITION_REASON,
  programNotDrawn,
  type ProgramNotDrawn,
} from '@repo/renderer/render-core/channels/scenePrograms';
import { measureDevWork } from '@repo/shared';
import { namesLimit } from '../rasterFailure';
import { collectSceneImages } from './sceneImages';
import { keepTilePeriods } from './keepTilePeriods';
import { collectScenePrograms, type ScenePrograms } from './scenePrograms';
import { sceneFontUsages, type SceneFonts } from './sceneFonts';
import {
  prepareSceneResourceBundle,
  sceneFontMetadata,
  sceneResourceBundle,
  type SceneImageSource,
} from './sceneResources';

/** Why a defined program past the resource bundle's program limit draws nothing (agents know it by this text). */
const TOO_MANY_PROGRAMS_REASON = 'too many programs in one look';

/** A design to draw away from the canvas: an isolated graph and the roots to draw from it. */
export interface DesignSceneSource {
  readonly graph: SceneGraph;
  readonly roots: readonly string[];
  readonly inlineImages?: ReadonlyMap<string, string>;
  readonly programs: Pick<ProgramRegistry, 'get'>;
  /** A snapshot already encoded for these roots (an open canvas's), reused when it matches. */
  readonly snapshot?: NativeSceneSnapshotV4;
  readonly diagnostics?: Iterable<string>;
}

/** The phases a render reports while it prepares its scene. */
export interface DesignSceneWork {
  start(
    stage: LocalAgentEditorWorkStage,
    mode: 'sync' | 'async',
    metrics?: { itemCount?: number; byteCount?: number },
  ): void;
  end(
    state?: 'completed' | 'failed' | 'cancelled',
    metrics?: { itemCount?: number; byteCount?: number },
  ): void;
}

export interface DesignSceneDeps {
  /** The faces the scene's text uses, from the editor's residency or the realm's own. */
  loadFonts(usages: readonly UsedFontUsage[]): Promise<SceneFonts>;
  /** Restrict image reads to the selection while retaining the full layout snapshot. */
  readonly imageScope?: 'selection';
  /** The design's image bytes by key; `undefined` when none can be had. */
  images(key: string): Promise<Uint8Array | undefined>;
  /** Present in a realm that hands resource bytes to the rasterizer without bundling them. */
  readonly createRasterByteSource?: typeof createRasterByteSource;
  readonly observer?: LocalAgentEditorWorkObserver;
  readonly signal?: AbortSignal;
  readonly work: DesignSceneWork;
  trace(phase: string): void;
}

export type PreparedDesignScene =
  | {
      readonly ok: true;
      /** Every node under the requested roots, in subtree order. */
      readonly nodeIds: readonly string[];
      readonly paintedRoots: readonly string[];
      readonly unpaintedRoots: readonly string[];
      /** The painted roots that are not inside another one: the render's selection. */
      readonly selectedRoots: readonly string[];
      readonly fonts: SceneFonts;
      readonly fontBytes: number;
      readonly images: readonly SceneImageSource[];
      readonly missingImages: readonly string[];
      readonly snapshot: NativeSceneSnapshotV4;
      readonly snapshotHash: string;
      readonly programs: ScenePrograms;
      /** Whether drawing the scene runs a program; an open canvas cannot report its refusals. */
      readonly usesPrograms: boolean;
      /** Programs this render draws nothing for before any renderer runs. */
      readonly unrendered: readonly ProgramNotDrawn[];
      /** Elements left out because the renderer cannot take them, each named. */
      readonly notRendered: readonly OmittedSnapshotNode[];
      readonly diagnostics: Set<string>;
      /** The snapshot with its resources, bundled for the rasterizer of this realm. */
      materialize(): Promise<{
        readonly materialization: CanonicalMaterializationForRenderV1;
        readonly binarySource?: FrozenSceneResourceSourceV1;
      }>;
    }
  | {
      readonly ok: false;
      readonly reason: 'nothing-painted' | 'too-large' | 'render-failed';
      readonly detail: string;
    };

/**
 * Everything a detached render draws a design from, whatever it then produces (a look's
 * picture, an export's file): the fonts and images the scene uses within the rasterizer's
 * budget, the painted roots, the snapshot that keeps their page layout and component sources,
 * and the programs it runs.
 */
export async function prepareDesignScene(
  scene: DesignSceneSource,
  deps: DesignSceneDeps,
): Promise<PreparedDesignScene> {
  const { graph } = scene;
  const { work } = deps;
  const diagnostics = new Set(scene.diagnostics ?? []);
  const nodeIds = scene.roots.flatMap((root) => subtreeIds(graph, root));

  work.start('fonts', 'async');
  const fonts = await deps.loadFonts(sceneFontUsages(graph));
  const fontBytes = fonts.faces.reduce(
    (total, face) => total + face.bytes.byteLength,
    0,
  );
  work.end('completed', {
    itemCount: fonts.faces.length,
    byteCount: fontBytes,
  });
  deps.trace('collect-fonts');
  const unpaintedRoots = scene.roots.filter((id) =>
    rootPaintsNothing(graph, id),
  );
  const paintedRoots = scene.roots.filter((id) => !unpaintedRoots.includes(id));
  if (paintedRoots.length === 0)
    return {
      ok: false,
      reason: 'nothing-painted',
      detail: `no requested root paints anything: ${unpaintedRoots.join(', ')}`,
    };
  const { images, missingImages, scaled } = await collectSceneImages(
    graph,
    async (key) => readSceneImage(scene.inlineImages, key, deps.images),
    {
      count: CANDIDATE_RENDER_LIMITS.maxResources - fonts.faces.length,
      bytes: CANDIDATE_RENDER_LIMITS.maxInputResourceBytes - fontBytes,
    },
    deps.observer,
    deps.signal,
    deps.imageScope ? paintedRoots : undefined,
  );
  deps.signal?.throwIfAborted();
  deps.trace('collect-images');
  work.start('snapshot', 'sync', { itemCount: nodeIds.length });
  // A snapshot root may not nest inside another one.
  const selectedRoots = filterToTopLevel(graph, paintedRoots);
  // Keep the page's ancestor and sibling layout until the candidate session has
  // prepared canonical geometry. Extracting roots here loses parent Flex placement.
  const layoutRoots = filterToTopLevel(graph, [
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
  let snapshot: NativeSceneSnapshotV4;
  let snapshotHash: string;
  let programs: ScenePrograms;
  const unrendered: ProgramNotDrawn[] = [];
  let notRendered: readonly OmittedSnapshotNode[] = [];
  try {
    const prepared = scene.snapshot;
    snapshot = keepTilePeriods(
      prepared &&
        snapshotRoots.length === prepared.rootIds.length &&
        snapshotRoots.every((id, index) => id === prepared.rootIds[index])
        ? prepared
        : measureDevWork('agent.look.encode-snapshot', () => {
            // One element the renderer cannot take is left out and named,
            // rather than failing the whole picture.
            const encoded = encodeRenderableNativeSceneSnapshot(
              graph,
              snapshotRoots,
            );
            notRendered = encoded.omitted;
            const reasons = new Map(
              encoded.omitted.map(({ id, reason }) => [id, reason]),
            );
            // The snapshot roots are the selection's page roots: a selected
            // root that was left out (or sits inside a node that was) is not
            // drawable, and the render fails naming it.
            for (const root of selectedRoots) {
              const lost = [
                root,
                ...graph.getAncestors(root).map((n) => n.id),
              ].find((id) => reasons.has(id));
              if (lost !== undefined)
                throw new UnrenderableSnapshotNodeError(
                  root,
                  lost === root
                    ? reasons.get(lost)
                    : `it is inside "${lost}": ${reasons.get(lost)}`,
                );
            }
            for (const { id, reason } of encoded.omitted)
              diagnostics.add(`node-not-rendered:${id}: ${reason}`);
            return encoded.snapshot;
          }),
      scaled,
    );
    programs = measureDevWork('agent.look.program-resources', () =>
      collectScenePrograms(snapshot, scene.programs),
    );
    if (programs.omittedIds.length > 0)
      diagnostics.add(`programs-omitted:${programs.omittedIds.length}`);
    for (const id of programs.undefinedIds)
      unrendered.push(programNotDrawn(id, PROGRAM_NO_DEFINITION_REASON));
    for (const id of programs.omittedIds)
      unrendered.push(programNotDrawn(id, TOO_MANY_PROGRAMS_REASON));
    snapshotHash = measureDevWork('agent.look.hash-snapshot', () =>
      hashNativeSceneSnapshot(snapshot),
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      reason: namesLimit(detail) ? 'too-large' : 'render-failed',
      detail,
    };
  }
  work.end();
  deps.trace('encode-snapshot');
  const scenePrograms = programs;
  return {
    ok: true,
    nodeIds,
    paintedRoots,
    unpaintedRoots,
    selectedRoots,
    fonts,
    fontBytes,
    images,
    missingImages,
    snapshot,
    snapshotHash,
    programs: scenePrograms,
    usesPrograms:
      scenePrograms.programs.length > 0 || scenePrograms.omittedIds.length > 0,
    unrendered,
    notRendered,
    diagnostics,
    async materialize() {
      work.start('snapshot', 'async', { itemCount: nodeIds.length });
      if (deps.createRasterByteSource) {
        const resources = sceneResourceBundle([], [], scenePrograms.programs);
        const binarySource = await deps.createRasterByteSource(
          fonts.faces.map((face) => ({
            ...sceneFontMetadata(face),
            bytes: face.bytes,
          })),
          images,
          deps.signal,
          resources,
        );
        work.end();
        return {
          materialization: { snapshot, snapshotHash, resources },
          binarySource,
        };
      }
      const resources = await prepareSceneResourceBundle(
        fonts.faces,
        images,
        scenePrograms.programs,
        deps.signal,
      );
      work.end();
      return { materialization: { snapshot, snapshotHash, resources } };
    },
  };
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
  return filterToTopLevel(graph, roots);
}
