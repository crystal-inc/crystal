import { useState, type FormEvent } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { notify } from '@repo/ui-kit/feedback/notify';
import type { WorkspaceSummary } from '@repo/workspace';
import {
  useMoveWorkspaceMutation,
  useProjects,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { FormDialog } from '../../shared/form-dialog';
import { DestinationList } from './DestinationList';
import { createMoveWorkspaceDestinations } from './destinations';

interface MoveWorkspaceDialogProps {
  workspace: WorkspaceSummary;
  onClose: () => void;
}

export function MoveWorkspaceDialog({
  workspace,
  onClose,
}: MoveWorkspaceDialogProps) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const { identity } = useWorkspaceCatalog();
  const projects = useProjects(workspace.location.teamId);
  const destinations = createMoveWorkspaceDestinations({
    projects: projects.data ?? [],
    userId: identity.userId,
    workspace,
  });
  const selected = destinations.find(
    (destination) => destination.key === selectedKey,
  );
  const moveMutation = useMoveWorkspaceMutation();
  const handleClose = () => {
    if (!moveMutation.isPending) onClose();
  };
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected || moveMutation.isPending) return;

    void moveMutation
      .mutateAsync({ id: workspace.id, location: selected.location })
      .then(
        () => {
          notify(`Moved ${workspace.name}.`);
          onClose();
        },
        () => undefined,
      );
  };

  return (
    <FormDialog.Root
      onClose={handleClose}
      ariaLabel='Move workspace'
      closeOnOutsideClick={!moveMutation.isPending}
      onSubmit={handleSubmit}
    >
      <FormDialog.Header
        title='Move workspace'
        closeDisabled={moveMutation.isPending}
        onClose={handleClose}
      />

      <DestinationList
        destinations={destinations}
        disabled={moveMutation.isPending}
        loadError={projects.isError}
        loading={projects.isPending}
        moveError={moveMutation.isError}
        selectedKey={selectedKey}
        onRetry={() => void projects.refetch()}
        onSelect={(key) => {
          setSelectedKey(key);
          if (moveMutation.isError) moveMutation.reset();
        }}
      />

      <FormDialog.Footer>
        <Button
          type='button'
          variant='ghost'
          onClick={handleClose}
          disabled={moveMutation.isPending}
        >
          Cancel
        </Button>
        <Button
          type='submit'
          variant='primary'
          disabled={
            !selected ||
            moveMutation.isPending ||
            projects.isPending ||
            projects.isError
          }
        >
          {moveMutation.isPending ? 'Moving…' : 'Move'}
        </Button>
      </FormDialog.Footer>
    </FormDialog.Root>
  );
}
