import { useState } from 'react';
import type { WorkspaceLocation } from '@repo/workspace';
import type { ResourceOrigin } from '@/features/workspace-catalog';
import { Code } from '@repo/ui-kit/icons';
import { MenuRow } from '@repo/ui-kit/overlays';
import { useNewFileImport } from '@/features/import-jobs/ui/useNewFileImport';
import { apiClient } from '@/shared/api/client';
import { importHtmlDesign } from '../core/importHtmlDesign';
import { importPaperFile } from '../paper/importPaperFile';
import { paperFormat } from '../paper/paperFormat';
import { PaperImportDialog } from './PaperImportDialog';

interface Props {
  onImported(id: string): void;
  location: WorkspaceLocation;
  origin?: ResourceOrigin;
  disabled?: boolean;
}

/** The import menu's row for Paper: files of a connected account, or a design copied there. */
export function ImportPaperButton({
  onImported,
  location,
  origin,
  disabled = false,
}: Props) {
  const [open, setOpen] = useState(false);
  const importer = useNewFileImport({
    location,
    origin,
    onImported,
    disabled,
    accept: { label: 'Paper', extensions: ['jsx', 'tsx'] },
    importer: (file, options) => importHtmlDesign(paperFormat, file, options),
  });
  return (
    <>
      <MenuRow
        icon={<Code strokeWidth={1.5} />}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        Import Paper
      </MenuRow>
      {open ? (
        <PaperImportDialog
          onClose={() => setOpen(false)}
          onImportDesign={async (design) =>
            (await importer.importFile(design)) !== null
          }
          onImportFiles={async (files) => {
            // Each becomes a file of its own; the last one started opens, so the first goes last.
            const opened = await Promise.all(
              files
                .toReversed()
                .map((file) =>
                  importer.importWith((options) =>
                    importPaperFile(
                      file,
                      apiClient.designConnections.paper,
                      options,
                    ),
                  ),
                ),
            );
            return opened.some((id) => id !== null);
          }}
        />
      ) : null}
    </>
  );
}
