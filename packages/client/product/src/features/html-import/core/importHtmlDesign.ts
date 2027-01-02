/**
 * Import an HTML file into a brand-new workspace through the shared import path
 * (`convertedFileImport`). A design, from a file or from another tool, is measured in a sandboxed
 * frame on this thread's document, and converted in the background by the same task a captured
 * web page goes through (`convertDesign`).
 */
import type { SourceImportIR } from '@repo/engine/import';
import { abortableWriteSlices } from '@/shared/mainThreadWriteSlices';
import {
  importIntoNewFile,
  type ImportIntoNewFileDeps,
  type NewFileImportResult,
} from '@/features/import-jobs/core/importIntoNewFile';
import { convertedFileImport } from '@/features/import-jobs/core/convertedFileImport';
import { convertCapturedPageInBackground } from '@/features/web-import';
import { HtmlImportError } from '../HtmlImportError';
import { htmlPage, type HtmlDesign } from './htmlDesign';
import { readHtmlText } from './readHtmlText';
import { withDesignPrograms } from './withDesignPrograms';
import { withDesignTokens } from './withDesignTokens';
import { withoutStage } from './withoutStage';

/** Near the longest text a browser can hold. */
export const MAX_HTML_BYTES = 500_000_000;

export function importHtmlDesign(
  file: File,
  options: ImportIntoNewFileDeps,
): Promise<NewFileImportResult> {
  const name = file.name.replace(/\.html?$/i, '');
  return importIntoNewFile(
    convertedFileImport({
      source: 'html',
      workspaceName: name,
      admit: () => {
        if (file.size > MAX_HTML_BYTES)
          throw new HtmlImportError('limit-exceeded', `${file.size} bytes`);
      },
      convert: async (signal) => {
        const html = await readHtmlText(file);
        signal.throwIfAborted();
        if (!html.trim()) throw new HtmlImportError('empty', 'no text');
        return convertDesign(htmlPage(html), name, signal);
      },
      label: 'Import HTML',
      isImportError: (error) => error instanceof HtmlImportError,
      invalidDesign: (error) =>
        new HtmlImportError('invalid-design', error.message, { cause: error }),
    }),
    options,
  );
}

/** Measures and converts one design. A single root takes `rootName`. */
export async function convertDesign(
  design: HtmlDesign,
  rootName: string,
  signal: AbortSignal,
): Promise<SourceImportIR> {
  const { captureHtmlDesign } = await import('./captureHtmlDesign');
  const source = await captureHtmlDesign(design, signal);
  const converted = await convertCapturedPageInBackground(
    { source },
    { slices: abortableWriteSlices(signal), signal },
  );
  if (!converted.ok)
    throw new HtmlImportError('invalid-design', converted.problem);
  const drawn = design.programs
    ? withDesignPrograms(converted.ir, design.programs)
    : converted.ir;
  const named = design.tokens ? withDesignTokens(drawn, design.tokens) : drawn;
  const ir = design.stage ? withoutStage(named) : named;
  return {
    ...ir,
    // Last: until then a root may be known only by the name its element was marked with.
    pages: ir.pages.map((page) => ({
      ...page,
      nodes: page.nodes.map((node) =>
        node.parentId === null && !design.stage
          ? { ...node, name: rootName }
          : node,
      ),
    })),
    warnings: [
      ...design.warnings,
      ...converted.warnings.map(({ code, message }) => ({
        feature: code ?? 'capture',
        reason: message,
      })),
      ...converted.ir.warnings,
    ],
  };
}
