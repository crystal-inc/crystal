import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useCallback, useState } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import type { WorkspaceSummary } from '@repo/workspace';
import { useRenameWorkspaceMutation } from '@/features/workspace-catalog';
import {
  DashboardFormDialog,
  DashboardSubmitButton,
} from '@/shared/app-shell/dashboard-dialog/DashboardFormDialog';
import { DIALOG_FIELD_CLASS } from '@/shared/components/form/fields';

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
  const handleSubmit = () => {
    if (renameMutation.isPending) return;
    const trimmedName = name.trim();
    if (trimmedName.length === 0) {
      setValidationError('File name is required.');
      return;
    }

    setValidationError(null);
    void renameMutation
      .mutateAsync({ id: workspace.id, name: trimmedName })
      .then(
        () => {
          notify('File renamed.');
          onClose();
        },
        () => undefined,
      );
  };
  const error =
    validationError ??
    (renameMutation.isError ? "Couldn't rename file. Try again." : null);
  const errorId = `rename-workspace-${workspace.id}-error`;

  return (
    <DashboardFormDialog
      title='Rename file'
      busy={renameMutation.isPending}
      onClose={onClose}
      onSubmit={handleSubmit}
      submit={
        <DashboardSubmitButton busy={renameMutation.isPending}>
          {renameMutation.isPending ? 'Renaming…' : 'Rename'}
        </DashboardSubmitButton>
      }
    >
      <input
        aria-label='File name'
        placeholder='File name'
        ref={selectName}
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
        className={DIALOG_FIELD_CLASS}
      />
      {error ? (
        <InlineNotice appearance='surface' severity='error' id={errorId}>
          {error}
        </InlineNotice>
      ) : null}
    </DashboardFormDialog>
  );
}
