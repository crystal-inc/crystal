import type { WorkspaceDoc } from '@repo/workspace';
import type { CanvasEngineResetPort } from '../engine/currentCanvasEngine';
import { awaitWorkspaceActionsIdle } from '../workspace/workspaceActions';

/**
 * Elements from which writing a move back outlasts the frame its preview
 * costs (about 15 µs an element). Fewer land in the next frame anyway.
 */
export const HISTORY_PREVIEW_MIN_MOVED = 1000;

/** What history needs of the canvas it runs on. */
export type CanvasHistoryEngine = Pick<
  CanvasEngineResetPort,
  'beginReset' | 'endReset' | 'cancelPendingImagePastes' | 'pendingMovePreview'
>;

export interface CanvasHistoryRequest {
  readonly document: WorkspaceDoc;
  readonly engine: CanvasHistoryEngine | null;
  readonly action: 'undo' | 'redo';
  readonly signal?: AbortSignal;
  /** Wraps the history write itself, once the canvas has settled. */
  readonly around?: (write: () => Promise<void>) => Promise<void>;
}

/**
 * Undo or redo on a canvas: pending edits and gestures settle first, input
 * stays frozen until history has written, and a large move shows its outcome
 * before the write starts.
 */
export async function runCanvasHistory({
  document,
  engine,
  action,
  signal,
  around = (write) => write(),
}: CanvasHistoryRequest): Promise<void> {
  try {
    // An image being read occupies the workspace queue until it can settle.
    engine?.cancelPendingImagePastes?.();
    await awaitWorkspaceActionsIdle(document);
    if (signal?.aborted) return;
    await engine?.beginReset();
    if (signal?.aborted) return;
    const release = await previewNextMove(document, engine, action);
    try {
      if (signal?.aborted) return;
      await around(() =>
        action === 'undo'
          ? document.undo.undoAsync()
          : document.undo.redoAsync(),
      );
    } finally {
      release?.();
    }
  } finally {
    engine?.endReset();
  }
}

/** Without a preview the outcome simply appears once it is written. */
async function previewNextMove(
  document: WorkspaceDoc,
  engine: CanvasHistoryEngine | null,
  action: 'undo' | 'redo',
): Promise<(() => void) | null> {
  if (!engine?.pendingMovePreview) return null;
  const move = document.undo.nextMove(action);
  if (!move || move.size < HISTORY_PREVIEW_MIN_MOVED) return null;
  try {
    return await engine.pendingMovePreview.show(move);
  } catch (error) {
    console.error('[product] history preview failed', error);
    return null;
  }
}
