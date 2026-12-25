import type { ReactNode } from 'react';
import type { WorkspaceLocation } from '@repo/workspace';
import type { ResourceOrigin } from '@/features/workspace-catalog';
import { FileUp } from '@repo/ui-kit/icons';
import { MenuRow } from '@repo/ui-kit/overlays';
import { useNewFileImport } from '@/features/import-jobs/ui/useNewFileImport';
import { importFigFile } from './importFigFile';

interface Props {
  onImported(id: string): void;
  location: WorkspaceLocation;
  origin?: ResourceOrigin;
  disabled?: boolean;
  children?: ReactNode;
}

/** The import menu's row for a `.fig` file. */
export function ImportFigButton({
  onImported,
  location,
  origin,
  disabled = false,
  children = 'Import .fig',
}: Props) {
  const importer = useNewFileImport({
    location,
    origin,
    onImported,
    disabled,
    accept: { label: 'Figma', extensions: ['fig'] },
    importer: importFigFile,
  });
  return (
    <MenuRow
      icon={<FileUp strokeWidth={1.5} />}
      disabled={disabled}
      onClick={() => {
        importer.pick();
      }}
    >
      {children}
    </MenuRow>
  );
}
