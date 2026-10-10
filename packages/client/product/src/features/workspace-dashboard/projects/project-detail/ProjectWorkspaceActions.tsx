import type { ReactNode } from 'react';
import type { ResourceOrigin } from '@/features/workspace-catalog';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Plus } from '@repo/ui-kit/icons';
import type { WorkspaceLocation } from '@repo/workspace';
import {
  ImportCrystalButton,
  type CrystalImporter,
} from '@/features/crystal-file';
import { ImportFigButton } from '@/features/figma-import';
import { ImportPenpotButton } from '@/features/penpot-import';
import { ImportFromWebButton } from '@/features/web-import';

interface ProjectWorkspaceActionsProps {
  location: WorkspaceLocation;
  origin?: ResourceOrigin;
  disabled?: boolean;
  createPending?: boolean;
  creationAction?: ReactNode;
  crystalImport: CrystalImporter;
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

      <ImportFigButton
        onImported={onImported}
        location={location}
        origin={origin}
        disabled={disabled}
      />
      <ImportPenpotButton
        onImported={onImported}
        location={location}
        origin={origin}
        disabled={disabled}
      />
      <ImportCrystalButton importer={crystalImport} disabled={disabled} />
      <ImportFromWebButton
        onImported={onImported}
        location={location}
        origin={origin}
        disabled={disabled}
      >
        Import from web
      </ImportFromWebButton>
    </>
  );
}
