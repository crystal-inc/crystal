import type { WorkspaceLocation } from '@repo/workspace';
import type { ResourceOrigin } from '@/features/workspace-catalog';
import {
  useNewFileImport,
  type NewFileImporter,
} from '@/features/import-jobs/ui/useNewFileImport';
import { importCrystalFile } from './importCrystalFile';

/** A page's `.crystal` import, shared by its button and its drop zone. */
export function useCrystalImport(
  location: WorkspaceLocation,
  onImported: (workspaceId: string) => void,
  origin?: ResourceOrigin,
  disabled?: boolean,
  creationOrigin?: 'welcome',
): NewFileImporter {
  return useNewFileImport({
    location,
    origin,
    onImported,
    disabled,
    accept: { label: 'Crystal', extensions: ['crystal'] },
    importer: (file, options) =>
      importCrystalFile(file, options, creationOrigin),
  });
}
