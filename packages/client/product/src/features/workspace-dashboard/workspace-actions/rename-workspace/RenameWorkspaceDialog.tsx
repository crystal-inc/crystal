import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useCallback, useState, type FormEvent } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { notify } from '@repo/ui-kit/feedback/notify';
import type { WorkspaceSummary } from '@repo/workspace';
import { useRenameWorkspaceMutation } from '@/features/workspace-catalog';
import { FormDialog } from '../../shared/form-dialog';

interface RenameWorkspaceDialogProps {
  workspace: WorkspaceSummary;
  onClose: () => void;
}

export function RenameWorkspaceDialog({
  workspace,
  onClose,
}: RenameWorkspaceDialogProps) {
  const [name, setName] = useState(workspace.name);
  const [validationError, setValidationError] = useState<string | null>(null);
  const renameMutation = useRenameWorkspaceMutation();
  const selectName = useCallback((input: HTMLInputElement | null) => {
    input?.select();
  }, []);
  const handleClose = () => {
    if (!renameMutation.isPending) onClose();
  };
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (renameMutation.isPending) return;
    const trimmedName = name.trim();
    if (trimmedName.length === 0) {
      setValidationError('Workspace name is required.');
      return;
    }

    setValidationError(null);
    void renameMutation
      .mutateAsync({ id: workspace.id, name: trimmedName })
      .then(
        () => {
          notify('Workspace renamed.');
          onClose();
        },
        () => undefined,
      );
  };
  const error =
    validationError ??
    (renameMutation.isError ? "Couldn't rename workspace. Try again." : null);
  const errorId = `rename-workspace-${workspace.id}-error`;

  return (
    <FormDialog.Root
      onClose={handleClose}
      ariaLabel='Rename workspace'
      closeOnOutsideClick={!renameMutation.isPending}
      onSubmit={handleSubmit}
    >
      <FormDialog.Header
        title='Rename workspace'
        closeDisabled={renameMutation.isPending}
        onClose={handleClose}
      />

      <FormDialog.Body>
        <label
          htmlFor={`rename-workspace-${workspace.id}`}
          className='text-label text-foreground-muted'
        >
          Workspace name
        </label>
        <input
          ref={selectName}
          id={`rename-workspace-${workspace.id}`}
          autoFocus
          value={name}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => {
            setName(event.target.value);
            setValidationError(null);
            if (renameMutation.isError) renameMutation.reset();
          }}
          disabled={renameMutation.isPending}
          className='h-9 w-full rounded-lg border border-transparent bg-[var(--panel-input-bg)] px-3 text-title text-foreground outline-none transition-colors focus:border-foreground disabled:opacity-50'
        />
        {error ? (
          <InlineNotice appearance='surface' severity='error' id={errorId}>
            {error}
          </InlineNotice>
        ) : null}
      </FormDialog.Body>

      <FormDialog.Footer>
        <Button
          type='button'
          variant='ghost'
          onClick={handleClose}
          disabled={renameMutation.isPending}
        >
          Cancel
        </Button>
        <Button
          type='submit'
          variant='primary'
          disabled={renameMutation.isPending}
        >
          {renameMutation.isPending ? 'Renaming…' : 'Rename'}
        </Button>
      </FormDialog.Footer>
    </FormDialog.Root>
  );
}
