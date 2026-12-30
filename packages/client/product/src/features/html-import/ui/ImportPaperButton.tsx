import type { WorkspaceLocation } from '@repo/workspace';
import type { ResourceOrigin } from '@/features/workspace-catalog';
import { Code } from '@repo/ui-kit/icons';
import { MenuRow } from '@repo/ui-kit/overlays';
import { useDesignToolWindow } from '@/features/design-connections/useDesignToolWindow';
import { useNewFilesImport } from '@/features/import-jobs/ui/useNewFileImport';
import { apiClient } from '@/shared/api/client';
import { importPaperFile } from '../paper/importPaperFile';
import { PaperImportDialog } from './PaperImportDialog';

interface Props {
  onImported(id: string): void;
  location: WorkspaceLocation;
  origin?: ResourceOrigin;
  disabled?: boolean;
}

/** The import menu's row for Paper: files of a connected account. */
export function ImportPaperButton({
  onImported,
  location,
  origin,
  disabled = false,
}: Props) {
  const { connection, open, press, close } = useDesignToolWindow('paper');
  const importAll = useNewFilesImport({
    location,
    origin,
    onImported,
    disabled,
  });
  if (connection.state === 'unavailable' && !open) return null;
  return (
    <>
      <MenuRow
        icon={<Code strokeWidth={1.5} />}
        disabled={disabled}
        onClick={press}
      >
        Import Paper
      </MenuRow>
      {open ? (
        <PaperImportDialog
          connection={connection}
          onClose={close}
          onImport={(files) =>
            importAll(
              files.map(
                (file) => (options) =>
                  importPaperFile(
                    file,
                    apiClient.designConnections.paper,
                    options,
                  ),
              ),
            )
          }
        />
      ) : null}
    </>
  );
}
