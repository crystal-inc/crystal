import { holdImportPlace } from './landing/holdImportPlace';
import { findScenePage } from '../engine/scenePage';
import {
  bindImageNodeAssets,
  validateSourceIRSteps,
  type SourceImportIR,
} from '@repo/engine/import';
import type { BaseNode } from '@repo/engine/nodes';
import { nodeSceneTargets } from '@repo/engine/scene';
import {
  insertNodeForest,
  runStepsInSlices,
  SourceImportValidationError,
} from '@repo/workspace/operations';
import { LANDING_WRITE_SLICES } from './landing/landingWriteSlices';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { zoomToNodes } from '@/features/editor/core/operations/viewport/zoomToNodes';
import { submitWorkspaceCommand } from '../workspace/workspaceActions';
import { placeRightOfContent } from './placement/placeRightOfContent';

export const INSERT_FROM_BROWSER_LABEL = 'Insert from browser';

/**
 * One captured page/element → the session's canvas page, at top level beside
 * the existing content, as one undo step once it shows. A frame, outside
 * undo history, holds its place at once
 * (shown and zoomed to), the content lands hidden behind it and appears at
 * once wherever the frame is by then; then it is selected, if its page is
 * still the one shown. Validation runs before any write. Resolves to the
 * inserted root ids (none when the user removed the frame meanwhile). A large IR is validated in frame-sized turns.
 * `signal` gives the held place up, as deleting its frame does.
 */
export async function insertCapturedLayers(
  session: CanvasSession,
  ir: SourceImportIR,
  options: {
    readonly signal?: AbortSignal;
    /** `false` leaves selection and viewport alone. */
    readonly reveal?: boolean;
    /** An idempotent insert: answers a recorded receipt, else records one in the insert's undo step. */
    readonly replay?: InsertReplay;
  } = {},
): Promise<readonly string[]> {
  const { signal } = options;
  signal?.throwIfAborted();
  const validation = await runStepsInSlices(
    validateSourceIRSteps(ir),
    LANDING_WRITE_SLICES,
  );
  if (!validation.ok)
    throw new SourceImportValidationError(validation.problems);
  const page = ir.pages[0];
  if (!page || ir.pages.length !== 1)
    throw new Error('A browser capture has exactly one page');
  const doc = session.document;
  const graph = session.binding.getGraph();
  // A replayed import lands at once, its receipt in the same undo step.
  if (options.replay)
    return insertReplayable(session, ir, options.replay, options);
  const pageId = findScenePage(doc, graph)?.id;
  if (!pageId) throw new Error('The canvas shows no page');
  const root = page.nodes.find((node) => node.id === page.rootIds[0]);
  const size = root?.components.transform ?? { width: 100, height: 100 };
  const held = await holdImportPlace({
    doc,
    pageId,
    label: INSERT_FROM_BROWSER_LABEL,
    engine: session.getEngine(),
    frame: {
      ...placeRightOfContent(graph, size),
      width: size.width,
      height: size.height,
      name: root?.name ?? 'Page',
    },
  });
  const giveUp = () => held.cancel();
  signal?.addEventListener('abort', giveUp, { once: true });
  if (signal?.aborted) giveUp();
  let shown: Awaited<ReturnType<typeof held.fill>>;
  try {
    if (options.reveal !== false)
      zoomToNodes(doc, held.placeholderIds(), session.binding.state);
    shown = await held.fill(ir);
  } catch (error) {
    // A throw before filling would otherwise leave the held frame behind.
    held.cancel();
    throw error;
  } finally {
    signal?.removeEventListener('abort', giveUp);
  }
  if (!shown) signal?.throwIfAborted();
  // Only the declared roots are selected, never a definition beside them.
  const landed = new Set(shown?.values() ?? []);
  const rootIds = page.rootIds.filter(
    (id) => landed.has(id) && graph.getNode(id) !== undefined,
  );
  // Not when the user went to another page (or view) meanwhile.
  const stillShown =
    session.binding.isCurrent() && session.binding.getGraph() === graph;
  if (rootIds.length > 0 && stillShown && options.reveal !== false)
    session.state.select(nodeSceneTargets(rootIds));
  return rootIds;
}

interface InsertReplay {
  read(): readonly string[] | undefined;
  record(rootIds: readonly string[]): void;
}

/** Insert at once, beside the content, recording the landed roots in the same commit. */
async function insertReplayable(
  session: CanvasSession,
  ir: SourceImportIR,
  replay: InsertReplay,
  options: { readonly signal?: AbortSignal; readonly reveal?: boolean },
): Promise<readonly string[]> {
  const page = ir.pages[0]!;
  const doc = session.document;
  const graph = session.binding.getGraph();
  const placementRootIds = new Set(page.rootIds);
  const roots = page.nodes.filter((node) => placementRootIds.has(node.id));
  const minX = Math.min(...roots.map((n) => n.components.transform.x));
  const minY = Math.min(...roots.map((n) => n.components.transform.y));
  const imported = bindImageNodeAssets(page);
  const rootIds = await submitWorkspaceCommand(doc, async () => {
    options.signal?.throwIfAborted();
    if (!session.binding.isCurrent() || session.binding.getGraph() !== graph)
      throw new Error('The canvas page changed during import.');
    const accepted = replay.read();
    if (accepted) return accepted;

    let inserted: readonly string[] = [];
    await session.state.commit(INSERT_FROM_BROWSER_LABEL, (scene) => {
      options.signal?.throwIfAborted();
      if (!session.binding.isCurrent() || session.binding.getGraph() !== graph)
        throw new Error('The canvas page changed during import.');
      const target = placeRightOfContent(graph);
      const nodes = imported.map(
        (node): BaseNode =>
          node.parentId === null
            ? {
                ...node,
                components: {
                  ...node.components,
                  transform: {
                    ...node.components.transform,
                    x: node.components.transform.x - minX + target.x,
                    y: node.components.transform.y - minY + target.y,
                  },
                },
              }
            : node,
      );
      scene.batchUpdate(() => {
        doc.stageBinaryResourcesForAtomic({
          fonts: ir.fonts ?? [],
          images: [...ir.assets]
            .filter(([id]) => !doc.hasImage(id))
            .map(([id, bytes]) => ({ id, bytes })),
        });
        insertNodeForest(scene, nodes);
        // Forest insertion drops degenerate nodes. The receipt records surviving roots.
        inserted = roots
          .map((node) => node.id)
          .filter((id) => scene.getNodeLive(id) !== undefined);
        if (inserted.length) replay.record(inserted);
      });
    });
    if (doc.persistenceDurability === 'browser')
      await doc.flushPersistence();
    return inserted;
  });
  if (options.reveal !== false) {
    session.state.select(nodeSceneTargets(rootIds));
    zoomToNodes(doc, rootIds, session.binding.state);
  }
  return rootIds;
}
