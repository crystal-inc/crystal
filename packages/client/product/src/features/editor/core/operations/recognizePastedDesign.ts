import { readFigmaClipboard } from '@/features/figma-import/clipboard/readFigmaClipboard';
import {
  recognizeDesign,
  type RecognizedDesign,
} from '@/features/html-import/core/recognizeDesign';
import type { PastedDesign } from '@/features/import-jobs/core/pastedDesign';

/**
 * The design in a paste, whichever tool it was copied in, or null when it is anything else. Ask
 * while the paste event is handled.
 */
export function recognizePastedDesign(pasted: {
  readonly html: string;
  readonly plain: string;
}): Promise<PastedDesign | null> | null {
  const figma = readFigmaClipboard(pasted.html);
  if (figma)
    return import('@/features/figma-import/clipboard/figmaPaste').then(
      ({ figmaPaste }) => figmaPaste(figma),
    );
  const html = recognizeDesign(pasted);
  return html && html.then((found) => found && htmlPaste(found));
}

const htmlPaste = ({
  format,
  text,
  name,
  size,
}: RecognizedDesign): PastedDesign => ({
  source: format.source,
  name,
  size,
  async convert(signal) {
    const { convertHtmlDesign } =
      await import('@/features/html-import/core/importHtmlDesign');
    return convertHtmlDesign(format, new File([text], name), name, signal);
  },
});
