/**
 * Import a `.fig` archive into a brand-new workspace, as a web page is
 * imported (`importIntoNewFile`): the file is created and opened at once, and
 * the archive is converted in the background and written in while the file
 * shows its loading surface. A file over the size limit is refused before
 * any file exists; anything else that fails keeps the file, with a retry.
 *
 * Document fonts are not loaded here: opening the file scans its text and
 * loads them, as for any file.
 */
import { abortableWriteSlices } from '@/shared/mainThreadWriteSlices';
import {
  SourceImportValidationError,
  finalizeSourceImport,
} from '@repo/workspace/operations';
import {
  importIntoNewFile,
  type ImportIntoNewFileDeps,
  type NewFileImportResult,
} from '@/features/import-jobs/core/importIntoNewFile';
import { convertFigFileInBackground } from './background/convertFigFileInBackground';
import { FigImportError } from './FigImportError';
import { assertFigInputSize } from './parseFigFile';

export type FigmaImportResult = NewFileImportResult;
export type ImportFigFileOptions = ImportIntoNewFileDeps;

export function importFigFile(
  file: File,
  options: ImportFigFileOptions,
): Promise<FigmaImportResult> {
  return importIntoNewFile(
    {
      source: 'figma',
      workspaceName: file.name.replace(/\.fig$/i, ''),
      admit: () => assertFigInputSize(file.size),
      // Parse, tree, library and conversion run in the background; the text
      // bodies are rebuilt here in slices. Each attempt reads the file again.
      prepare: (signal) =>
        convertFigFileInBackground(file, {
          slices: abortableWriteSlices(signal),
          signal,
        }),
      prepareFailure: (error) =>
        error instanceof FigImportError
          ? error.code === 'limit-exceeded'
            ? 'too-large'
            : 'invalid-page'
          : 'conversion-failed',
      write: async (doc, ir, signal, { untouchedPages }) => {
        try {
          await finalizeSourceImport(doc, ir, {
            label: 'Import Figma file',
            // Pages the user touched are kept as they are; the rest are added.
            intoPages: untouchedPages,
            slices: abortableWriteSlices(signal),
          });
        } catch (error) {
          if (error instanceof SourceImportValidationError)
            throw new FigImportError('invalid-design', error.message, {
              cause: error,
            });
          throw error;
        }
        return ir.warnings;
      },
    },
    options,
  );
}
