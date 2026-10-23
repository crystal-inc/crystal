import type { ResourceOrigin } from '@/features/workspace-catalog';
import type { WorkspaceLocation } from '@repo/workspace';
import {
  ImportCrystalButton,
  type CrystalImporter,
} from '@/features/crystal-file';
import { ImportFigButton } from '@/features/figma-import';
import { ImportPenpotButton } from '@/features/penpot-import';
import { ImportFromWebButton } from '@/features/web-import';

interface WorkspaceImportActionsProps {
  location: WorkspaceLocation;
  origin?: ResourceOrigin;
  disabled?: boolean;
  crystalImport: CrystalImporter;
  onImported(workspaceId: string): void;
}

/** Every file format a new workspace can be imported from, into one location. */
export function WorkspaceImportActions({
  location,
  origin,
  disabled = false,
  crystalImport,
  onImported,
}: WorkspaceImportActionsProps) {
  return (
    <>
      <ImportFigButton
        onImported={onImported}
        location={location}
        origin={origin}
        disabled={disabled}
      />
      <ImportPenpotButton
        onImported={onImported}
        location={location}
        origin={origin}
        disabled={disabled}
      />
      <ImportCrystalButton importer={crystalImport} disabled={disabled} />
      <ImportFromWebButton
        onImported={onImported}
        location={location}
        origin={origin}
        disabled={disabled}
      >
        Import from web
      </ImportFromWebButton>
    </>
  );
}
