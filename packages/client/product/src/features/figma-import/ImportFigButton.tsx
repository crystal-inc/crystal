import { useState } from 'react';
import type { WorkspaceLocation } from '@repo/workspace';
import type { ResourceOrigin } from '@/features/workspace-catalog';
import { FileUp } from '@repo/ui-kit/icons';
import { MenuRow } from '@repo/ui-kit/overlays';
import { useNewFileImport } from '@/features/import-jobs/ui/useNewFileImport';
import { useDesignToolStatus } from '@/features/design-connections/useDesignConnection';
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
 * The import menu's row for Figma: a `.fig` file, or where the server can connect accounts, also
 * files by their links.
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
  // It changes only with the server's own setup, so the menu does not ask each time it opens.
  const links =
    useDesignToolStatus('figma', { staleTime: 5 * 60_000 })?.available === true;
  return (
    <>
      <MenuRow
        icon={<FileUp strokeWidth={1.5} />}
        disabled={disabled}
        onClick={() => {
          if (links) setOpen(true);
          else void importer.pick();
        }}
      >
        {links ? 'Import Figma' : 'Import .fig'}
      </MenuRow>
      {open ? (
        <FigmaImportDialog
          onClose={() => setOpen(false)}
          onChooseFile={() => {
            setOpen(false);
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
