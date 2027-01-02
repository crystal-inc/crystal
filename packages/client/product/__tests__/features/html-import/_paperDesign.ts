import type { HtmlDesign } from '@/features/html-import/core/htmlDesign';
import { drawPaperShaders } from '@/features/html-import/paper/drawPaperShaders';
import { parsePaperClipboard } from '@/features/html-import/paper/paperClipboard';
import { paperClipboardToHtml } from '@/features/html-import/paper/paperClipboardToHtml';
import {
  paperFileTokens,
  paperFrameToHtml,
} from '@/features/html-import/paper/paperFrameToHtml';

/** Layers copied in Paper, as a paste reads them. */
export const paperCopy = (html: string): Promise<HtmlDesign> =>
  drawPaperShaders(html, (drawShader) =>
    paperClipboardToHtml(parsePaperClipboard(html), drawShader),
  );

/** A frame of a Paper file, as an import through an account reads it. */
export const paperFrame = (jsx: string): Promise<HtmlDesign> =>
  drawPaperShaders(jsx, (drawShader) =>
    paperFrameToHtml(
      { jsx, width: null, height: null },
      paperFileTokens([]),
      drawShader,
    ),
  );
