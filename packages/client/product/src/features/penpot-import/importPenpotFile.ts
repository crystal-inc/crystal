/**
 * Import a `.penpot` archive into a brand-new workspace through the shared
 * import path (`convertedFileImport`): the file is created and opened at once,
 * and the archive is read in the background and written in while the file
 * shows its loading surface. A file over the size limit is refused before any
 * file exists; anything else that fails keeps the file, with a retry.
 */
import type { GeometryProjectionEnvironment } from '@repo/renderer/geometry-projection';
import {
  importIntoNewFile,
  type ImportIntoNewFileDeps,
  type NewFileImportResult,
} from '@/features/import-jobs/core/importIntoNewFile';
import { convertedFileImport } from '@/features/import-jobs/core/convertedFileImport';
import { PenpotImportError } from './PenpotImportError';
import { convertPenpotFileToSourceIR } from './convertToSourceIR';
import { createPenpotImportGeometryEnvironment } from './createGeometryEnvironment';
import { parsePenpotFileInBackground } from './background/parsePenpotFileInBackground';
import { assertPenpotInputSize } from './parsePenpotFile';

export type PenpotImportResult = NewFileImportResult;
export interface ImportPenpotFileOptions extends ImportIntoNewFileDeps {
  readonly environment?: GeometryProjectionEnvironment;
}

export function importPenpotFile(
  file: File,
  options: ImportPenpotFileOptions,
): Promise<PenpotImportResult> {
  return importIntoNewFile(
    convertedFileImport({
      source: 'penpot',
      workspaceName: file.name.replace(/\.penpot$/i, ''),
      admit: () => assertPenpotInputSize(file.size),
      // The archive is read in the background; the conversion measures text
      // with a DOM canvas, so it runs here.
      convert: async (signal) => {
        const parsed = await parsePenpotFileInBackground(file, { signal });
        signal.throwIfAborted();
        return convertPenpotFileToSourceIR(
          parsed,
          options.environment ?? createPenpotImportGeometryEnvironment(),
        );
      },
      label: 'Import Penpot file',
      isImportError: (error) => error instanceof PenpotImportError,
      invalidDesign: (error) =>
        new PenpotImportError('invalid-design', error.message, {
          cause: error,
        }),
    }),
    options,
  );
}
