import type { WorkspaceLocation } from '@repo/workspace';
import type { ResourceOrigin } from '@/features/workspace-catalog';
import { useNewFileImport } from '@/features/import-jobs/ui/useNewFileImport';
import { importFigFile } from './importFigFile';

/** Where a file imported from Figma lands, and who opens it. */
export interface FigmaImportDestination {
  onImported(id: string): void;
  location: WorkspaceLocation;
  origin?: ResourceOrigin;
  disabled?: boolean;
}

/** Picks a `.fig` file and imports it into a file of its own. */
export function useFigFileImport(destination: FigmaImportDestination) {
  return useNewFileImport({
    ...destination,
    accept: { label: 'Figma', extensions: ['fig'] },
    importer: importFigFile,
  });
}
