import { measureDevWork } from '@repo/shared';
import { childrenOf, type CrystalDocument } from '@repo/crystal-format';
import type { RasterScene } from '@repo/design-render/rasterScene';
import {
  referencedProgramIds,
  type ProgramRegistry,
} from '@repo/engine/programs';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
  type NativeSceneSnapshotV4,
} from '@repo/engine/serialization';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import {
  hasLivePreview,
  matchLiveAgentScene,
  type agentSceneSourceMatcher,
} from './matchLiveAgentScene';

export type LocalLookScene = Pick<
  RasterScene,
  'graph' | 'roots' | 'diagnostics'
> & {
  programs: Pick<ProgramRegistry, 'get'>;
  dispose(): void | Promise<void>;
  live?: {
    snapshot: NativeSceneSnapshotV4;
    sourceMatcher: ReturnType<typeof agentSceneSourceMatcher>;
  };
};

/** Freeze the exact authored selection before any asynchronous font load or export.
 * Its isolated graph serves geometry measurement and export from the same revision.
 * An ineligible selection goes through the request-owned materializer.
 */
export function prepareLiveLookScene(
  canvas: CanvasSession,
  source: CrystalDocument,
  request: { pageId?: string; rootIds: readonly string[] },
  maxNodes: number,
): LocalLookScene | undefined {
  if (
    !canvas.binding.isCurrent() ||
    hasLivePreview(canvas, canvas.binding.getPage().id)
  )
    return;
  const candidate = matchLiveAgentScene(canvas, source, request, maxNodes);
  if (!candidate) return;
  const { graph, roots, sourceMatcher } = candidate;
  if (
    childrenOf(sourceMatcher.scope, `page:${canvas.binding.getPage().id}`)
      .length !== roots.length
  )
    return;
  try {
    const snapshot = measureDevWork('agent.look.encode-selection', () =>
      encodeNativeSceneSnapshot(graph, roots),
    );
    // Cross-page component sources and other layout islands are assembled by
    // buildRasterScene. An open page can certify only a self-contained selection.
    if (
      snapshot.rootIds.length !== roots.length ||
      snapshot.nodes.length > maxNodes
    )
      return;
    if (
      [...referencedProgramIds(snapshot.nodes)].some((id) =>
        source.programs?.has(id),
      )
    )
      return;
    const isolated = measureDevWork(
      'agent.look.decode-selection',
      () => decodeNativeSceneSnapshot(snapshot),
      () => ({ nodes: snapshot.nodes.length }),
    );
    return {
      graph: isolated,
      roots,
      diagnostics: [],
      programs: { get: (id) => source.programs?.get(id) },
      live: { snapshot, sourceMatcher },
      dispose: () => isolated.destroy(),
    };
  } catch {
    return;
  }
}
