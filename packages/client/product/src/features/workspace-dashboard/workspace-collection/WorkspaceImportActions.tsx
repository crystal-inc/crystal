import type { ResourceOrigin } from '@/features/workspace-catalog';
import type { WorkspaceLocation } from '@repo/workspace';
import { ImportCrystalButton } from '@/features/crystal-file';
import type { NewFileImporter } from '@/features/import-jobs/ui/useNewFileImport';
import { OpenCodeProjectButton } from '@/features/code-open';
import { ImportFigButton } from '@/features/figma-import';
import { ImportFromWebButton } from '@/features/web-import';

interface WorkspaceImportActionsProps {
  location: WorkspaceLocation;
  origin?: ResourceOrigin;
  disabled?: boolean;
  crystalImport: NewFileImporter;
  onImported(workspaceId: string): void;
  /** False where web import has an entry of its own, leaving only the file formats. */
  web?: boolean;
}

/** Every file format a new workspace can be imported from, into one location. */
export function WorkspaceImportActions({
  location,
  origin,
  disabled = false,
  crystalImport,
  onImported,
  web = true,
}: WorkspaceImportActionsProps) {
  return (
    <>
      <ImportFigButton
        onImported={onImported}
        location={location}
        origin={origin}
        disabled={disabled}
      />
      <ImportCrystalButton importer={crystalImport} disabled={disabled} />
      <OpenCodeProjectButton importer={crystalImport} disabled={disabled} />
      {web ? (
        <ImportFromWebButton
          onImported={onImported}
          location={location}
          origin={origin}
          disabled={disabled}
        >
          Import from web
        </ImportFromWebButton>
      ) : null}
    </>
  );
}
