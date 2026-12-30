import { useState } from 'react';
import type { WorkspaceLocation } from '@repo/workspace';
import type { ResourceOrigin } from '@/features/workspace-catalog';
import { Code } from '@repo/ui-kit/icons';
import { MenuRow } from '@repo/ui-kit/overlays';
import { useNewFileImport } from '@/features/import-jobs/ui/useNewFileImport';
import { importHtmlDesign } from '../core/importHtmlDesign';
import { paperFormat } from '../paper/paperFormat';
import { PaperPasteDialog } from './PaperPasteDialog';

interface Props {
  onImported(id: string): void;
  location: WorkspaceLocation;
  origin?: ResourceOrigin;
  disabled?: boolean;
}

/** The import menu's row for Paper, which has no file: it asks for the design copied there. */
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
        <PaperPasteDialog
          onClose={() => setOpen(false)}
          onImport={async (design) =>
            (await importer.importFile(design)) !== null
          }
        />
      ) : null}
    </>
  );
}
