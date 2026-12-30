import type { PlaceDesign } from '@repo/renderer';
import type { WorkspaceDoc } from '@repo/workspace';
import { notify } from '@repo/ui-kit/feedback/notify';
import { HtmlImportError } from '@/features/html-import/HtmlImportError';
import type { RecognizedDesign } from '@/features/html-import/core/recognizeDesign';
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
  { format, text, name, size }: RecognizedDesign,
  { pageId, center, signal }: Parameters<PlaceDesign>[0],
): Promise<readonly string[]> {
  if (signal.aborted) return [];
  let giveUp = () => {};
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
    const { convertHtmlDesign } =
      await import('@/features/html-import/core/importHtmlDesign');
    return await reportImportFailure(
      signal,
      { source: format.source },
      async (reached) => {
        reached((error) =>
          error instanceof HtmlImportError
            ? error.code === 'limit-exceeded'
              ? 'too-large'
              : 'invalid-page'
            : 'conversion-failed',
        );
        const ir = await convertHtmlDesign(
          format,
          new File([text], name),
          name,
          signal,
        );
        reached(() => 'write-failed');
        const shown = await held.fill(ir);
        if (!shown) return [];
        // What could not come in is never shown, only counted, as for a file.
        observeImportWarnings(
          format.source,
          ir.warnings.map(({ feature }) => ({ kind: feature })),
        );
        return [...shown.values()];
      },
    );
  } catch (error) {
    giveUp();
    if (signal.aborted) return [];
    console.error('[paste] design failed:', error);
    notify(
      error instanceof HtmlImportError
        ? error.userMessage
        : 'Could not paste this design.',
      { severity: 'error' },
    );
    return [];
  } finally {
    signal.removeEventListener('abort', giveUp);
  }
}
