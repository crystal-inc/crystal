import { useState } from 'react';
import type { WorkspaceLocation } from '@repo/workspace';
import type { ResourceOrigin } from '@/features/workspace-catalog';
import { Code } from '@repo/ui-kit/icons';
import { MenuRow } from '@repo/ui-kit/overlays';
import { useDesignConnection } from '@/features/design-connections/useDesignConnection';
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

/**
 * The import menu's row for Paper. There is nothing to pick without an account, so it opens Paper's
 * sign-in at once, and the files as soon as one is connected, or when that failed.
 */
export function ImportPaperButton({
  onImported,
  location,
  origin,
  disabled = false,
}: Props) {
  const [open, setOpen] = useState(false);
  const connection = useDesignConnection('paper');
  const show = () => setOpen(true);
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
        onClick={() => {
          if (connection.state === 'disconnected') connection.connect(show);
          else show();
        }}
      >
        Import Paper
      </MenuRow>
      {open ? (
        <PaperImportDialog
          connection={connection}
          onClose={() => setOpen(false)}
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
