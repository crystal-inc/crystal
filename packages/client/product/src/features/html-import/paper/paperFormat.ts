import type { HtmlDesignFormat } from '../core/htmlDesignFormat';
import { isPaperClipboard } from './paperClipboard';

/** A layer that is a shader, or code that imports one; the package is loaded only for them. */
const SHADER = /"component":"Shader|paper(?:-design\/|:)shaders/;

/**
 * Paper (paper.design): the layers its Copy puts on the clipboard, or the React code its Copy as
 * React CSS does, which has neither the tokens' values nor the layers' names.
 */
export const paperFormat: HtmlDesignFormat = {
  source: 'paper',
  read: async (text) => {
    const drawShader = SHADER.test(text)
      ? (await import('./paperShaders')).paperShaderProgram
      : undefined;
    return isPaperClipboard(text)
      ? (await import('./paperClipboardToHtml')).paperClipboardToHtml(
          text,
          drawShader,
        )
      : (await import('./paperJsxToHtml')).paperJsxToHtml(text, drawShader);
  },
};
