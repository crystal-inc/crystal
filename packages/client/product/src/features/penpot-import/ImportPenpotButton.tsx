import type { ReactNode } from 'react';
import type { WorkspaceLocation } from '@repo/workspace';
import type { ResourceOrigin } from '@/features/workspace-catalog';
import { Button } from '@repo/ui-kit/buttons/Button';
import { FileUp } from '@repo/ui-kit/icons';
import { useNewFileImport } from '@/features/import-jobs/ui/useNewFileImport';
import { importPenpotFile } from './importPenpotFile';

interface Props {
  onImported(id: string): void;
  location: WorkspaceLocation;
  origin?: ResourceOrigin;
  disabled?: boolean;
  children?: ReactNode;
}

export function ImportPenpotButton({
  onImported,
  location,
  origin,
  disabled = false,
  children = 'Import .penpot',
}: Props) {
  const importer = useNewFileImport({
    location,
    origin,
    onImported,
    disabled,
    accept: { label: 'Penpot', extensions: ['penpot'] },
    importer: importPenpotFile,
  });
  return (
    <Button
      icon={<FileUp aria-hidden='true' size={15} />}
      disabled={disabled}
      onClick={() => {
        importer.pick();
      }}
    >
      {children}
    </Button>
  );
}
