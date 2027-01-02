import { ImportCrystalButton } from '@/features/crystal-file';
import type {
  ImportDestination,
  NewFileImporter,
} from '@/features/import-jobs/ui/useNewFileImport';
import { ImportFigButton, ImportFigmaButton } from '@/features/figma-import';
import { ImportHtmlButton, ImportPaperButton } from '@/features/html-import';
import {
  ImportFromWebButton,
  type WebImportTriggerProps,
} from '@/features/web-import';
import { Globe } from '@repo/ui-kit/icons';
import { MenuRow } from '@repo/ui-kit/overlays';

interface WorkspaceImportActionsProps extends ImportDestination {
  crystalImport: NewFileImporter;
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
  crystalImport,
  web = true,
  ...destination
}: WorkspaceImportActionsProps) {
  return (
    <>
      <ImportFigButton {...destination} />
      <ImportCrystalButton
        importer={crystalImport}
        disabled={destination.disabled}
      />
      <ImportHtmlButton {...destination} />
      <ImportPaperButton {...destination} />
      <ImportFigmaButton {...destination} />
      {web ? (
        <ImportFromWebButton {...destination} Trigger={WebImportRow} />
      ) : null}
    </>
  );
}
