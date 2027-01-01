import type { PastedDesign } from '@/features/import-jobs/core/pastedDesign';
import { readFigmaClipboard } from './readFigmaClipboard';

/**
 * The layers copied in Figma that a paste carries, or null when it carries none. Ask while the
 * paste event is handled.
 */
export function recognizeFigmaPaste(
  html: string,
): Promise<PastedDesign> | null {
  const copied = readFigmaClipboard(html);
  return (
    copied &&
    import('./figmaPaste').then(({ figmaPaste }) => figmaPaste(copied))
  );
}
