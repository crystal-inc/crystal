import { useState } from 'react';
import { FigmaMark } from '@repo/ui-kit/icons';
import { MenuRow } from '@repo/ui-kit/overlays';
import { useDesignConnection } from '@/features/design-connections/queries/useDesignConnection';
import { apiClient } from '@/shared/api/client';
import { importFigmaLink } from './importFigmaLink';
import { FigmaImportDialog } from './ui/FigmaImportDialog';
import {
  useFigFileImport,
  type FigmaImportDestination,
} from './useFigFileImport';

/**
 * The import menu's row for a Figma account: files by their links, where the server can connect
 * accounts. Its window takes a `.fig` file too.
 */
export function ImportFigmaButton(destination: FigmaImportDestination) {
  const importer = useFigFileImport(destination);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const connection = useDesignConnection('figma');
  // Only once the server says so: most have no Figma set up, and the row would come and go.
  const available =
    connection.state === 'connected' || connection.state === 'disconnected';
  if (!available && !open) return null;
  return (
    <>
      <MenuRow
        icon={<FigmaMark strokeWidth={1.5} />}
        disabled={destination.disabled}
        onClick={() => setOpen(true)}
      >
        Figma
      </MenuRow>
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
