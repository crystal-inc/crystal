import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { TransferResourceDialog } from '../../resource-transfer/TransferResourceDialog';
import { useState, type FormEvent } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { notify } from '@repo/ui-kit/feedback/notify';
import type { WorkspaceSummary } from '@repo/workspace';
import {
  useMoveWorkspaceMutation,
  useProjects,
} from '@/features/workspace-catalog';
import { FormDialog } from '../../shared/form-dialog';
import { DestinationList } from './DestinationList';
import { createMoveWorkspaceDestinations } from './destinations';

interface MoveWorkspaceDialogProps {
  workspace: WorkspaceSummary;
  onClose: () => void;
}

export function MoveWorkspaceDialog(props: MoveWorkspaceDialogProps) {
  const { hosted } = useWorkspaceCatalog();
  return hosted?.version === 2 ? (
    <TransferResourceDialog
      resource={{ kind: 'workspace', id: props.workspace.id }}
      onClose={props.onClose}
      onTransferred={props.onClose}
    />
  ) : (
    <LocalMoveWorkspaceDialog {...props} />
  );
}
function LocalMoveWorkspaceDialog({
  workspace,
  onClose,
}: MoveWorkspaceDialogProps) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const projects = useProjects(
    workspace.location.kind === 'project' ? workspace.location.teamId : null,
  );
  const destinations = createMoveWorkspaceDestinations({
    projects: projects.data ?? [],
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
