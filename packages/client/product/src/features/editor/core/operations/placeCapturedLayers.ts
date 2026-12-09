import type { WorkspaceDoc } from '@repo/workspace';
import {
  validateSourceIRSteps,
  type SourceImportIR,
} from '@repo/engine/import';
import {
  runStepsInSlices,
  SourceImportValidationError,
} from '@repo/workspace/operations';
import { holdImportPlace } from './landing/holdImportPlace';
import { LANDING_WRITE_SLICES } from './landing/landingWriteSlices';
import { placeRightOfContent } from '@repo/engine/geometry';
import type { CanvasEngineResetPort } from '../engine/currentCanvasEngine';

export const INSERT_FROM_BROWSER_LABEL = 'Insert from browser';

export interface CapturedLayersDestination {
  readonly doc: WorkspaceDoc;
  readonly pageId: string;
  /** The canvas that prepares the content when it shows `pageId`; the current one by default. */
  readonly engine?: CanvasEngineResetPort | null;
}

export interface PlaceCapturedLayersOptions {
  readonly signal?: AbortSignal;
  /**
   * Called as the place is about to be held; what it returns is called once the frames holding
   * it exist, before the content is written. A throw gives the place up, like any failure
   * before filling it.
   */
  readonly onHold?: () => () => void;
}

/**
 * One captured page/element → `pageId` of `doc`, at top level beside the existing content, as
 * one undo step once it shows. Validation runs before any write. A frame outside undo history
 * holds the place at once and the content appears there when it is ready. It changes nothing
 * about anyone's view: a page the canvas does not show receives the content hidden until its
 * reveal. `signal` gives the held place up, as deleting its frame does. Resolves to the
 * inserted root ids (none when the user removed the frame meanwhile).
 */
export async function placeCapturedLayers(
  destination: CapturedLayersDestination,
  ir: SourceImportIR,
  options: PlaceCapturedLayersOptions = {},
): Promise<readonly string[]> {
  const { signal, onHold } = options;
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
  const { doc, pageId } = destination;
  const graph = doc.getPage(pageId)?.sceneGraph;
  if (!graph) throw new Error(`Page ${pageId} does not exist`);
  const root = page.nodes.find((node) => node.id === page.rootIds[0]);
  const size = root?.components.transform ?? { width: 100, height: 100 };
  const onHeld = onHold?.();
  const held = await holdImportPlace({
    doc,
    pageId,
    label: INSERT_FROM_BROWSER_LABEL,
    ...(destination.engine !== undefined ? { engine: destination.engine } : {}),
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
    onHeld?.();
    shown = await held.fill(ir);
  } catch (error) {
    // A throw before filling would otherwise leave the held frame behind.
    held.cancel();
    throw error;
  } finally {
    signal?.removeEventListener('abort', giveUp);
  }
  if (!shown) signal?.throwIfAborted();
  // Only the declared roots are answered, never a definition beside them.
  const landed = new Set(shown?.values() ?? []);
  return page.rootIds.filter(
    (id) => landed.has(id) && graph.getNode(id) !== undefined,
  );
}
