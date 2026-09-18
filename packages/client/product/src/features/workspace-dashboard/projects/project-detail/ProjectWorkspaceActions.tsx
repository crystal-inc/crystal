import { Button } from '@repo/ui-kit/buttons/Button';
import { Plus } from '@repo/ui-kit/icons';
import type { WorkspaceLocation } from '@repo/workspace';
import { ImportFigButton } from '@/features/figma-import';
import { ImportPenpotButton } from '@/features/penpot-import';
import { ImportFromWebButton } from '@/features/web-import';

interface ProjectWorkspaceActionsProps {
  location: WorkspaceLocation;
  createPending: boolean;
  onCreate(): void;
  onImported(workspaceId: string): void;
}

export function ProjectWorkspaceActions({
  location,
  createPending,
  onCreate,
  onImported,
}: ProjectWorkspaceActionsProps) {
  return (
    <>
      <Button
        variant='primary'
        icon={<Plus aria-hidden='true' size={15} />}
        disabled={createPending}
        onClick={onCreate}
      >
        Create Workspace
      </Button>
      <ImportFigButton onImported={onImported} location={location} />
      <ImportPenpotButton onImported={onImported} location={location} />
      <ImportFromWebButton onImported={onImported} location={location}>
        Import from web
      </ImportFromWebButton>
    </>
  );
}
