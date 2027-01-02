import type { PastedDesign } from '@/features/import-jobs/core/pastedDesign';
import { readFigmaClipboard } from './readFigmaClipboard';

/**
 * The layers copied in Figma that a paste carries, or null when it carries none. Ask while the
 * paste event is handled. Answers at once: every later edit waits for what a paste is.
 */
export function recognizeFigmaPaste(html: string): PastedDesign | null {
  const copied = readFigmaClipboard(html);
  if (!copied) return null;
  const paste = import('./figmaPaste').then(({ figmaPaste }) =>
    figmaPaste(copied),
  );
  return {
    source: 'figma',
    name: 'Figma design',
    size: { width: 1440, height: 900 },
    lead: paste.then(
      ({ lead }) => lead,
      () => null,
    ),
    convert: async (signal) => (await paste).convert(signal),
  };
}
