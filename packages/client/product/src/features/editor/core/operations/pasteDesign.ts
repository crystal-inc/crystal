import type { PlaceDesign } from '@repo/renderer';
import type { WorkspaceDoc } from '@repo/workspace';
import { notify } from '@repo/ui-kit/feedback/notify';
import { FigImportError } from '@/features/figma-import/FigImportError';
import { HtmlImportError } from '@/features/html-import/HtmlImportError';
import type { PastedDesign } from '@/features/import-jobs/core/pastedDesign';
import { reportImportFailure } from '@/features/import-jobs/core/reportImportFailure';
import { observeImportWarnings } from '@/features/product-analytics/core/observeImportWarnings';
import { holdImportPlace } from './landing/holdImportPlace';

export const PASTE_DESIGN_LABEL = 'Paste design';

/**
 * Another tool's design onto a page, around `center`: a frame holds its place at once and the
 * design shows there when it is ready, as one undo step. Deleting the frame gives it up.
 */
export async function pasteDesign(
  doc: WorkspaceDoc,
  { source, name, size, convert }: PastedDesign,
  { pageId, center, signal }: Parameters<PlaceDesign>[0],
): Promise<readonly string[]> {
  if (signal.aborted) return [];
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

const isImportError = (
  error: unknown,
): error is HtmlImportError | FigImportError =>
  error instanceof HtmlImportError || error instanceof FigImportError;
const TOO_LARGE = new Set<string>(['limit-exceeded', 'figma-copy-too-large']);
