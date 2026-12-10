import { useMountEffect } from '@repo/shared/react';
import { LocalEngine } from '@embedpdf/engine';
import { useFonts } from '@embedpdf/react/fonts';
import { useRender } from '@embedpdf/react/render';
import { useKernel } from '@embedpdf/react/runtime';
import { useSelection } from '@embedpdf/react/selection';
import { useStage } from '@embedpdf/react/stage';
import {
  PDF_FALLBACK_FONTS,
  pdfFallbackScriptsFor,
  type PdfFallbackScript,
} from './pdfFallbackFonts';

/**
 * Load a script's fallback fonts once a shown page needs them, as the 2.x engine did when PDFium
 * asked for a font the PDF only names. A page needs one when its text, drawn in a font the PDF
 * doesn't embed, has characters no loaded font covers; its pictures are drawn again once the
 * font is in the engine. Renders nothing.
 */
export function PdfFallbackFontLoader() {
  const { engine } = useKernel();
  const fonts = useFonts();
  const selection = useSelection();
  const render = useRender();
  const stage = useStage();
  useMountEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const tried = new Set<PdfFallbackScript>();
    const checked = new Set<number>();
    let queue = Promise.resolve();
    let named: Promise<string | null> | null = null;
    /** A font the PDF names without embedding it: only its text can need a fallback font. */
    const unembedded = () =>
      (named ??= fonts
        .ensureLoaded()
        .then(
          () =>
            fonts
              .getFontList()
              ?.fonts.find(
                (font) =>
                  font.source === 'document' &&
                  font.restrictions.includes('not-embedded'),
              )?.name ?? null,
        ));
    const load = async (script: PdfFallbackScript) => {
      // The engine the preview creates (`createPdfEngine`) is local: its fonts live in its worker.
      if (!(engine instanceof LocalEngine)) return false;
      try {
        for (const { url, ...font } of PDF_FALLBACK_FONTS[script]) {
          const response = await fetch(url, { signal });
          if (!response.ok) return false;
          const data = await response.arrayBuffer();
          await engine.fonts.register({ ...font, data });
          await engine.fonts.addFallback(font.key);
        }
        return true;
      } catch {
        // Offline or refused: the page keeps the characters it can draw, as without the font.
        return false;
      }
    };
    const check = async (pageIndex: number) => {
      if (signal.aborted || checked.has(pageIndex)) return;
      checked.add(pageIndex);
      const fontFamily = await unembedded();
      if (!fontFamily || signal.aborted) return;
      const page = stage.getPageBox(pageIndex)?.ref;
      if (!page) return;
      const text = await selection.readTextInRange(
        {
          start: { page, index: 0 },
          end: { page, index: Number.MAX_SAFE_INTEGER },
        },
        { signal },
      );
      const missing = async () =>
        text
          ? (await fonts.resolve({ runs: [{ text, fontFamily }] }, { signal }))
              .missingCharacters
          : [];
      let remaining = await missing();
      let loaded = false;
      for (;;) {
        const script = pdfFallbackScriptsFor(remaining).find(
          (candidate) => !tried.has(candidate),
        );
        if (!script || signal.aborted) break;
        tried.add(script);
        if (!(await load(script))) continue;
        loaded = true;
        remaining = await missing();
        if (!remaining.length) break;
      }
      if (loaded && !signal.aborted) render.invalidate();
    };
    const checkShown = () => {
      for (const { pageIndex } of stage.listVisiblePages())
        queue = queue.then(() => check(pageIndex)).catch(() => {});
    };
    const unsubscribe = stage.onMotionEnded(checkShown);
    checkShown();
    return () => {
      controller.abort();
      unsubscribe();
    };
  });
  return null;
}
