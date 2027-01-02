import type { PlaceDesign } from '@repo/renderer';
import type { WorkspaceDoc } from '@repo/workspace';
import { notify } from '@repo/ui-kit/feedback/notify';
import { FigImportError } from '@/features/figma-import';
import { HtmlImportError } from '@/features/html-import/HtmlImportError';
import type { PastedDesign } from '@/features/import-jobs/core/pastedDesign';
import { reportImportFailure } from '@/features/import-jobs/core/reportImportFailure';
import { observeImportWarnings } from '@/features/product-analytics/core/observeImportWarnings';
import { holdImportPlace } from './landing/holdImportPlace';

export const PASTE_DESIGN_LABEL = 'Paste design';
/** How long a frame of the right size is worth waiting for, before one of a made up size shows. */
const LEAD_WITHIN_MS = 200;

/**
 * Another tool's design onto a page, around `center`: a frame soon holds its place and the
 * design shows there when it is ready, as one undo step. Deleting the frame gives it up.
 */
export async function pasteDesign(
  doc: WorkspaceDoc,
  design: PastedDesign,
  { pageId, center, signal }: Parameters<PlaceDesign>[0],
): Promise<readonly string[]> {
  const { source, convert } = design;
  const lead = design.lead ? await within(LEAD_WITHIN_MS, design.lead) : design;
  if (signal.aborted) return [];
  const { name, size } = lead ?? design;
  let giveUp = () => {};
  let ended = signal;
  try {
    const held = await holdImportPlace({
      doc,
      pageId,
      label: PASTE_DESIGN_LABEL,
      centered: true,
      frame: {
        x: Math.round(center.x - size.width / 2),
        y: Math.round(center.y - size.height / 2),
        ...size,
        name,
      },
    });
    giveUp = () => held.cancel();
    if (!lead)
      void design.lead?.then(
        (late) => late && held.describe({ name: late.name, ...late.size }),
      );
    signal.addEventListener('abort', giveUp, { once: true });
    if (signal.aborted) giveUp();
    ended = AbortSignal.any([signal, held.takenAway]);
    return await reportImportFailure(ended, { source }, async (reached) => {
      reached((error) =>
        isImportError(error)
          ? TOO_LARGE.has(error.code)
            ? 'too-large'
            : 'invalid-page'
          : 'conversion-failed',
      );
      const ir = await convert(ended);
      reached(() => 'write-failed');
      const shown = await held.fill(ir);
      if (!shown) return [];
      // What could not come in is never shown, only counted, as for a file.
      observeImportWarnings(
        source,
        ir.warnings.map(({ feature }) => ({ kind: feature })),
      );
      return [...shown.values()];
    });
  } catch (error) {
    giveUp();
    if (ended.aborted) return [];
    console.error('[paste] design failed:', error);
    notify(
      isImportError(error) ? error.userMessage : 'Could not paste this design.',
      { severity: 'error' },
    );
    return [];
  } finally {
    signal.removeEventListener('abort', giveUp);
  }
}

/** What `promise` answers within `ms`, or null. */
const within = <T>(ms: number, promise: Promise<T>): Promise<T | null> =>
  Promise.race([
    promise,
    new Promise<null>((resolve) => setTimeout(resolve, ms, null)),
  ]);

const isImportError = (
  error: unknown,
): error is HtmlImportError | FigImportError =>
  error instanceof HtmlImportError || error instanceof FigImportError;
const TOO_LARGE = new Set<string>(['limit-exceeded', 'figma-copy-too-large']);
