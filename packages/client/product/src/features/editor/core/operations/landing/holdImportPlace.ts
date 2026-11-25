import type { SourceImportIR } from '@repo/engine/import';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  beginPlaceholderImport,
  PlaceholderImportAbandoned,
  type PlaceholderFrame,
} from '@repo/workspace/operations';
import {
  getCurrentCanvasEngine,
  type CanvasEngineResetPort,
} from '../../engine/currentCanvasEngine';
import { LANDING_WRITE_SLICES } from './landingWriteSlices';
import { trackPendingImport } from './pendingImports';

export interface HeldImportPlace {
  /** The frames holding the place now, the page's first. */
  placeholderIds(): readonly string[];
  /**
   * Land `ir` into the held place: hidden while it is written and prepared,
   * then shown at once where the frames are. Answers placeholder id → root
   * id, or `null` when the user took the import away (nothing is left).
   */
  fill(ir: SourceImportIR): Promise<ReadonlyMap<string, string> | null>;
  /** Give the place up: the frames go, and anything written behind them. */
  cancel(): void;
}

/**
 * Hold an import's place with a real frame on the canvas, at once, and fill
 * it when the content is ready. The frame can be moved, resized or deleted
 * meanwhile, and other edits are never held back. The frame is never in undo
 * history; the content enters it as one step once it shows.
 */
export async function holdImportPlace(target: {
  readonly doc: WorkspaceDoc;
  readonly pageId: string;
  readonly label: string;
  readonly frame: PlaceholderFrame;
  /** The canvas preparing the content; the current one by default. */
  readonly engine?: CanvasEngineResetPort | null;
}): Promise<HeldImportPlace> {
  const job = await beginPlaceholderImport(target.doc, {
    label: target.label,
    pageId: target.pageId,
    frame: target.frame,
  });
  const tracking = trackPendingImport();
  const track = () =>
    tracking.update(job.placeholderIds(), job.contentRootIds());
  track();
  let done = false;
  const cancel = () => {
    if (done) return;
    done = true;
    job.cancel();
    tracking.end();
  };
  return {
    placeholderIds: () => job.placeholderIds(),
    cancel,
    async fill(ir) {
      if (done) return null;
      try {
        await job.place(ir, LANDING_WRITE_SLICES);
        track();
        // The canvas showing the page prepares the content off screen and
        // holds it there; the frames were placed before, so they stay on it.
        // Without such a canvas the content is hidden in the document.
        const engine =
          target.engine === undefined
            ? getCurrentCanvasEngine()
            : target.engine;
        const landing = engine?.landings?.beginLanding({
          pageId: target.pageId,
          label: target.label,
          holdReveal: true,
        });
        const staged = landing !== undefined && !landing.inert;
        try {
          await job.write(LANDING_WRITE_SLICES, { hidden: !staged });
          // Prepared where the frames are now.
          job.align();
        } catch (error) {
          landing?.cancel();
          throw error;
        }
        landing?.end();
        let shown: ReadonlyMap<string, string> | null;
        try {
          await landing?.ready;
          // The frames go and the content shows in the same frame. Only once
          // it did is the import done: a failed reveal is given up below.
          shown = job.reveal();
          done = true;
        } finally {
          // A held reveal never outlives the import, revealed or not.
          landing?.release();
        }
        tracking.end();
        return shown;
      } catch (error) {
        cancel();
        if (error instanceof PlaceholderImportAbandoned) return null;
        throw error;
      }
    },
  };
}
