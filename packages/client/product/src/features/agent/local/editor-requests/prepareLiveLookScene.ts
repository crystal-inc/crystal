import { attachedCanvasScene } from '@/features/editor/core/workspace/attachedCanvasScene';
import { measureDevWork } from '@repo/shared';
import type { RasterScene } from '@repo/design-render/rasterScene';
import { referencedProgramIds, type ProgramRegistry } from '@repo/engine/programs';
import type { ProgramDefinition } from '@repo/paint';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
  type NativeSceneSnapshotV4,
} from '@repo/engine/serialization';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import {
  hasLivePreview,
  matchLiveAgentScene,
  type LiveSceneSource,
} from './matchLiveAgentScene';

export type LocalLookScene = Pick<
  RasterScene,
  'graph' | 'roots' | 'diagnostics'
> & {
  programs: Pick<ProgramRegistry, 'get'>;
  dispose(): void | Promise<void>;
  live?: {
    snapshot: NativeSceneSnapshotV4;
    /** Certifies that the canvas still holds what `snapshot` was encoded from. */
    source: LiveSceneSource;
  };
};

/** Freeze the exact authored selection before any asynchronous font load or export.
 * Its isolated graph serves geometry measurement, a live capture and, when the canvas
 * changes meanwhile, the isolated render, all from the same revision.
 * An ineligible selection goes through the request-owned materializer.
 */
export function prepareLiveLookScene(
  canvas: CanvasSession,
  request: Parameters<typeof matchLiveAgentScene>[1],
  maxNodes: number,
  source: LiveSceneSource,
  programs: Pick<ProgramRegistry, 'get'>,
): LocalLookScene | undefined {
  const page = attachedCanvasScene(canvas)?.page;
  if (!canvas.binding.isCurrent() || !page || hasLivePreview(canvas, page.id))
    return;
  const candidate = matchLiveAgentScene(canvas, request, maxNodes, source);
  if (!candidate) return;
  const { graph, roots } = candidate;
  if (source.scopeRoots(page.id).length !== roots.length)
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
    // Freeze the definitions too: an edit during export must not reach the isolated render.
    const used = new Map<string, ProgramDefinition>();
    for (const id of referencedProgramIds(snapshot.nodes)) {
      const definition = programs.get(id);
      if (definition) used.set(id, definition);
    }
    const isolated = measureDevWork(
      'agent.look.decode-selection',
      () => decodeNativeSceneSnapshot(snapshot),
      () => ({ nodes: snapshot.nodes.length }),
    );
    return {
      graph: isolated,
      roots,
      diagnostics: [],
      programs: { get: (id) => used.get(id) },
      live: { snapshot, source },
      dispose: () => isolated.destroy(),
    };
  } catch {
    return;
  }
}
