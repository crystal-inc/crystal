import {
  useNewFileImport,
  type ImportDestination,
} from '@/features/import-jobs/ui/useNewFileImport';
import { importFigFile } from './importFigFile';

/** Picks a `.fig` file and imports it into a file of its own. */
export function useFigFileImport(destination: ImportDestination) {
  return useNewFileImport({
    ...destination,
    accept: { label: 'Figma', extensions: ['fig'] },
    importer: importFigFile,
  });
}
