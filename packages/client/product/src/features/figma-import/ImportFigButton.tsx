import { useState } from 'react';
import type { WorkspaceLocation } from '@repo/workspace';
import type { ResourceOrigin } from '@/features/workspace-catalog';
import { FigmaMark, FileFigma } from '@repo/ui-kit/icons';
import { MenuRow } from '@repo/ui-kit/overlays';
import { useNewFileImport } from '@/features/import-jobs/ui/useNewFileImport';
import { useDesignConnection } from '@/features/design-connections/queries/useDesignConnection';
import { apiClient } from '@/shared/api/client';
import { importFigFile } from './importFigFile';
import { importFigmaLink } from './importFigmaLink';
import { FigmaImportDialog } from './ui/FigmaImportDialog';

interface Props {
  onImported(id: string): void;
  location: WorkspaceLocation;
  origin?: ResourceOrigin;
  disabled?: boolean;
}

/**
 * The import menu's row for Figma: a `.fig` file, or where the server can connect accounts, files by
 * their links, whose window takes a `.fig` file too.
 */
export function ImportFigButton({
  onImported,
  location,
  origin,
  disabled = false,
}: Props) {
  const importer = useNewFileImport({
    location,
    origin,
    onImported,
    disabled,
    accept: { label: 'Figma', extensions: ['fig'] },
    importer: importFigFile,
  });
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const connection = useDesignConnection('figma');
  // Only once the server says so: most have no Figma set up, and the row would come and go.
  const links =
    connection.state === 'connected' || connection.state === 'disconnected';
  return (
    <>
      {links ? (
        <MenuRow
          icon={<FigmaMark strokeWidth={1.5} />}
          disabled={disabled}
          onClick={() => setOpen(true)}
        >
          Figma
        </MenuRow>
      ) : (
        <MenuRow
          icon={<FileFigma strokeWidth={1.5} />}
          disabled={disabled}
          onClick={() => void importer.pick()}
        >
          .fig file
        </MenuRow>
      )}
      {open ? (
        <FigmaImportDialog
          connection={connection}
          onClose={close}
          onChooseFile={() => {
            close();
            void importer.pick();
          }}
          onImport={(files) =>
            importer.importAll(
              files.map(
                (file) => (options) =>
                  importFigmaLink(
                    file,
                    apiClient.designConnections.figma,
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
