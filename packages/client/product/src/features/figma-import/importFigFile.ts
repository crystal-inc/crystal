/**
 * Import a `.fig` archive into a brand-new workspace through the shared
 * import path (`convertedFileImport`): the file is created and opened at once,
 * and the archive is converted in the background and written in while the
 * file shows its loading surface. A file over the size limit is refused before
 * any file exists; anything else that fails keeps the file, with a retry.
 *
 * Document fonts are not loaded here: opening the file scans its text and
 * loads them, as for any file.
 */
import { abortableWriteSlices } from '@/shared/mainThreadWriteSlices';
import {
  importIntoNewFile,
  type ImportIntoNewFileDeps,
  type NewFileImportResult,
} from '@/features/import-jobs/core/importIntoNewFile';
import { convertedFileImport } from '@/features/import-jobs/core/convertedFileImport';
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
    convertedFileImport({
      source: 'figma',
      workspaceName: file.name.replace(/\.fig$/i, ''),
      admit: () => assertFigInputSize(file.size),
      // Parse, tree, library and conversion run in the background; the text
      // bodies are rebuilt here in slices.
      convert: (signal) =>
        convertFigFileInBackground(file, {
          slices: abortableWriteSlices(signal),
          signal,
        }),
      label: 'Import Figma file',
      isImportError: (error) => error instanceof FigImportError,
      invalidDesign: (error) =>
        new FigImportError('invalid-design', error.message, { cause: error }),
    }),
    options,
  );
}
