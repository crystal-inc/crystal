import { useCallback, useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { notify } from '@repo/ui-kit/feedback/notify';
import { X } from '@repo/ui-kit/icons';
import type { WorkspaceSummary } from '@repo/workspace';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';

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
  const { catalog, identity, mutationOptions } = useWorkspaceCatalog();
  const renameMutation = useMutation({
    ...mutationOptions,
    mutationFn: (nextName: string) =>
      catalog.renameWorkspace({
        id: workspace.id,
        name: nextName,
        actorId: identity.userId,
        at: Date.now(),
      }),
  });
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
    void renameMutation.mutateAsync(trimmedName).then(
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
    <Dialog
      open
      onClose={handleClose}
      ariaLabel='Rename workspace'
      closeOnOutsideClick={!renameMutation.isPending}
      glass={false}
      className='w-[440px] max-w-[calc(100vw-2rem)] p-0'
    >
      <form onSubmit={handleSubmit}>
        <div className='flex items-center justify-between border-b border-[var(--panel-separator)] px-5 py-4'>
          <h2 className='text-title font-semibold text-foreground'>
            Rename workspace
          </h2>
          <button
            type='button'
            onClick={handleClose}
            disabled={renameMutation.isPending}
            aria-label='Close'
            className='rounded-md p-1 text-foreground-muted transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:opacity-40'
          >
            <X aria-hidden='true' size={15} />
          </button>
        </div>

        <div className='flex flex-col gap-2 px-5 py-4'>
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
            className='h-9 w-full rounded-lg border border-transparent bg-[var(--panel-input-bg)] px-3 text-title text-foreground outline-none transition-colors focus:border-primary disabled:opacity-50'
          />
          {error ? (
            <p
              id={errorId}
              role='alert'
              className='text-section-label text-foreground-muted'
            >
              {error}
            </p>
          ) : null}
        </div>

        <div className='flex items-center justify-end gap-2 border-t border-[var(--panel-separator)] px-5 py-4'>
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
        </div>
      </form>
    </Dialog>
  );
}
