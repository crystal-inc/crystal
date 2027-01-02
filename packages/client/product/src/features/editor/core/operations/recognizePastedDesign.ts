import { recognizeFigmaPaste } from '@/features/figma-import';
import { recognizeDesign } from '@/features/html-import/core/recognizeDesign';
import type { PastedDesign } from '@/features/import-jobs/core/pastedDesign';

/**
 * The design in a paste, whichever tool it was copied in, or null when it is anything else. Ask
 * while the paste event is handled.
 */
export function recognizePastedDesign(pasted: {
  readonly html: string;
  readonly plain: string;
}): Promise<PastedDesign | null> | null {
  const figma = recognizeFigmaPaste(pasted.html);
  return figma ? Promise.resolve(figma) : recognizeDesign(pasted);
}
