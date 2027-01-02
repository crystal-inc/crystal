import type { SourceImportIR } from '@repo/engine/import';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  beginPlaceholderImport,
  PlaceholderImportAbandoned,
  type PlaceholderFrame,
  type PlaceholderLead,
} from '@repo/workspace/operations';
import {
  getCurrentCanvasEngine,
  type CanvasEngineResetPort,
} from '../../engine/currentCanvasEngine';
import type { LandingHandle } from '@repo/renderer';
import { isDocumentHidden, onDocumentHidden } from './documentVisibility';
import { LANDING_WRITE_SLICES } from './landingWriteSlices';
import { trackPendingImport } from './pendingImports';

export interface HeldImportPlace {
  /** The frames holding the place now, the page's first. */
  placeholderIds(): readonly string[];
  /** Name and size the frame after the content, before that is there. */
  describe(lead: PlaceholderLead): void;
  /**
   * Land `ir` into the held place: hidden while it is written and prepared,
   * then shown at once where the frames are. Answers placeholder id → root
   * id, or `null` when the user took the import away (nothing is left).
   */
  fill(ir: SourceImportIR): Promise<ReadonlyMap<string, string> | null>;
  /** Give the place up: the frames go, and anything written behind them. */
  cancel(): void;
  /** Aborted once the user takes the import away by deleting its frame. */
  readonly takenAway: AbortSignal;
}

/**
 * Hold an import's place with a real frame on the canvas, at once, and fill
 * it when the content is ready. The frame can be moved, resized or deleted
 * meanwhile, and other edits are never queued behind the import (peers get
 * them with its reveal). The frame is never in undo history; the content
 * enters it as one step once it shows.
 */
export async function holdImportPlace(target: {
  readonly doc: WorkspaceDoc;
  readonly pageId: string;
  readonly label: string;
  readonly frame: PlaceholderFrame;
  /** The content's middle goes where the frame's was. */
  readonly centered?: boolean;
  /** The canvas preparing the content; the current one by default. */
  readonly engine?: CanvasEngineResetPort | null;
  /** Gives the place up (`cancel`) until the content shows. */
  readonly signal?: AbortSignal;
}): Promise<HeldImportPlace> {
  const job = await beginPlaceholderImport(target.doc, {
    label: target.label,
    pageId: target.pageId,
    frame: target.frame,
    centered: target.centered,
  });
  const tracking = trackPendingImport();
  const graph = target.doc.getPage(target.pageId)!.sceneGraph;
  const track = () =>
    tracking.update(
      job.placeholderIds().filter((id) => graph.getNode(id) !== undefined),
      job.contentRootIds(),
    );
  track();
  let done = false;
  const finish = () => {
    done = true;
    stopWatching();
    target.signal?.removeEventListener('abort', cancel);
  };
  const cancel = () => {
    if (done) return;
    finish();
    job.cancel();
    tracking.end();
  };
  const takenAway = new AbortController();
  // A frame the user deleted is no longer listed; deleting the page's frame gives the import up.
  const stopWatching = graph.subscribeStructure(() => {
    if (done) return;
    if (!job.abandoned()) return track();
    // Subscribers must not write synchronously.
    tracking.end();
    queueMicrotask(() => {
      cancel();
      takenAway.abort();
    });
  });
  target.signal?.addEventListener('abort', cancel, { once: true });
  if (target.signal?.aborted) cancel();
  return {
    placeholderIds: () => job.placeholderIds(),
    describe: (lead) => job.describe(lead),
    cancel,
    takenAway: takenAway.signal,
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
        landing?.claim(job.contentRootIds());
        const staged = landing !== undefined && !landing.inert;
        // A canvas that gave the landing up (a page switch) would show the rest as it lands.
        if (staged)
          landing.settled.then((outcome) => {
            if (outcome !== 'revealed') job.hide();
          });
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
          if (landing) await preparedOrHidden(landing);
          // The frames go and the content shows in the same frame. Only once
          // it did is the import done: a failed reveal is given up below.
          shown = job.reveal();
          finish();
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

/** Wait for the canvas to prepare the landing, or until the page hides; the released landing still reveals prepared. */
async function preparedOrHidden(landing: LandingHandle): Promise<void> {
  let stop = () => {};
  const hidden = new Promise<void>((resolve) => {
    if (isDocumentHidden()) resolve();
    else stop = onDocumentHidden(resolve);
  });
  await Promise.race([landing.ready, hidden]);
  stop();
}
