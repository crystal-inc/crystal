import type { ResourceOrigin } from '@/features/workspace-catalog';
import type { WorkspaceLocation } from '@repo/workspace';
import { ImportCrystalButton } from '@/features/crystal-file';
import type { NewFileImporter } from '@/features/import-jobs/ui/useNewFileImport';
import { ImportFigButton, ImportFigmaButton } from '@/features/figma-import';
import { ImportHtmlButton, ImportPaperButton } from '@/features/html-import';
import {
  ImportFromWebButton,
  type WebImportTriggerProps,
} from '@/features/web-import';
import { Globe } from '@repo/ui-kit/icons';
import { MenuRow } from '@repo/ui-kit/overlays';

interface WorkspaceImportActionsProps {
  location: WorkspaceLocation;
  origin?: ResourceOrigin;
  disabled?: boolean;
  crystalImport: NewFileImporter;
  onImported(workspaceId: string): void;
  /** False where web import has an entry of its own, leaving only the file formats. */
  web?: boolean;
}

function WebImportRow(props: WebImportTriggerProps) {
  return (
    <MenuRow {...props} icon={<Globe strokeWidth={1.5} />}>
      Web page
    </MenuRow>
  );
}

/**
 * Every format a new workspace can be imported from, as rows of the import menu: files of this
 * device first, then the design tools read through an account.
 */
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
      <ImportHtmlButton
        onImported={onImported}
        location={location}
        origin={origin}
        disabled={disabled}
      />
      <ImportPaperButton
        onImported={onImported}
        location={location}
        origin={origin}
        disabled={disabled}
      />
      <ImportFigmaButton
        onImported={onImported}
        location={location}
        origin={origin}
        disabled={disabled}
      />
      {web ? (
        <ImportFromWebButton
          onImported={onImported}
          location={location}
          origin={origin}
          disabled={disabled}
          Trigger={WebImportRow}
        />
      ) : null}
    </>
  );
}
