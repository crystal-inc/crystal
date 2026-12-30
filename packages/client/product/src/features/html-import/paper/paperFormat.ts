import type { HtmlDesignFormat } from '../core/htmlDesignFormat';
import { drawPaperShaders } from './drawPaperShaders';
import { isPaperClipboard } from './paperClipboard';

/**
 * Paper (paper.design): the layers its Copy puts on the clipboard, or the React code its Copy as
 * React CSS does, which has neither the tokens' values nor the layers' names.
 */
export const paperFormat: HtmlDesignFormat = {
  source: 'paper',
  read: async (text) => {
    const toHtml = isPaperClipboard(text)
      ? (await import('./paperClipboardToHtml')).paperClipboardToHtml
      : (await import('./paperJsxToHtml')).paperJsxToHtml;
    return drawPaperShaders(text, (drawShader) => toHtml(text, drawShader));
  },
};
