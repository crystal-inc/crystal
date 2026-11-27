import type { ReactNode } from 'react';
import type { ResourceOrigin } from '@/features/workspace-catalog';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Plus } from '@repo/ui-kit/icons';
import type { WorkspaceLocation } from '@repo/workspace';
import type { NewFileImporter } from '@/features/import-jobs/ui/useNewFileImport';
import { WorkspaceImportActions } from '../../workspace-collection/WorkspaceImportActions';

interface ProjectWorkspaceActionsProps {
  location: WorkspaceLocation;
  origin?: ResourceOrigin;
  disabled?: boolean;
  createPending?: boolean;
  creationAction?: ReactNode;
  crystalImport: NewFileImporter;
  onCreate?(): void;
  onImported(workspaceId: string): void;
}

export function ProjectWorkspaceActions({
  location,
  origin,
  disabled = false,
  createPending,
  creationAction,
  crystalImport,
  onCreate,
  onImported,
}: ProjectWorkspaceActionsProps) {
  return (
    <>
      {creationAction === undefined ? (
        <Button
          variant='primary'
          icon={<Plus aria-hidden='true' size={15} />}
          disabled={disabled || createPending}
          onClick={onCreate}
        >
          New file
        </Button>
      ) : (
        creationAction
      )}

      <WorkspaceImportActions
        location={location}
        origin={origin}
        disabled={disabled}
        crystalImport={crystalImport}
        onImported={onImported}
      />
    </>
  );
}
