/**
 * Spike #0a — minimal WorkspaceDoc + a `CanvasStateProvider`-shaped facade.
 *
 * Validates the read-only graph path and the presence/commit loop against a REAL
 * `WorkspaceDoc` (Yjs + IndexedDB), so a committed rect survives a page refresh.
 *
 * We expose only the subset of `CanvasStateProvider` the spike exercises:
 * `getGraph()` (read) + `commit(label, fn)` (labeled, undoable, IDB-backed write).
 * It's the interface shape that matters here, not the production instance.
 */
import { WorkspaceDoc } from '@repo/workspace';
import type { SceneGraph } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';

const SPIKE_WORKSPACE_ID = 'spike-skia';
const SEED_RECT = {
  x: 100,
  y: 100,
  width: 120,
  height: 120,
  rotation: 0,
} as const;

/** The minimal provider surface the spike drives. */
export interface SpikeProvider {
  getGraph: () => SceneGraph;
  commit: (label: string, fn: () => void) => Promise<void>;
}

export interface SpikeContext {
  doc: WorkspaceDoc;
  graph: SceneGraph;
  provider: SpikeProvider;
  /** Id of the single seeded rect — the thing we drag + commit. */
  rectId: string;
}

/**
 * Open (or coalesce onto) the spike workspace, seed one rect if the page is
 * empty, and return the provider facade + the rect id.
 */
export async function openSpikeContext(): Promise<SpikeContext> {
  const doc = await WorkspaceDoc.open({
    workspaceId: SPIKE_WORKSPACE_ID,
    workspaceName: 'Skia spike',
  });

  const graph = doc.getPages()[0]!.sceneGraph;

  // Seed once. After a refresh the rect is loaded from IDB at its committed
  // position, so the root list is non-empty and we skip re-seeding.
  let rectId = graph.getRootIds()[0];
  if (!rectId) {
    const rect = createNode('rect', { transform: { ...SEED_RECT } });
    await doc.atomic('Seed', () => graph.addNode(rect, null));
    rectId = rect.id;
  }

  const provider: SpikeProvider = {
    getGraph: () => graph,
    commit: (label, fn) => doc.atomic(label, fn),
  };

  return { doc, graph, provider, rectId };
}
