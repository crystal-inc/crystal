import type { ReactNode } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { FileUp } from '@repo/ui-kit/icons';
import {
  useNewFileImport,
  type ImportDestination,
} from '@/features/import-jobs/ui/useNewFileImport';
import { importPenpotFile } from './importPenpotFile';

export function ImportPenpotButton({
  children = 'Import .penpot',
  ...destination
}: ImportDestination & { children?: ReactNode }) {
  const importer = useNewFileImport({
    ...destination,
    accept: { label: 'Penpot', extensions: ['penpot'] },
    importer: importPenpotFile,
  });
  return (
    <Button
      icon={<FileUp aria-hidden='true' size={15} />}
      disabled={destination.disabled}
      onClick={() => {
        importer.pick();
      }}
    >
      {children}
    </Button>
  );
}
