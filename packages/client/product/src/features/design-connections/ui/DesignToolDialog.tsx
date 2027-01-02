import type { ReactNode } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { cn } from '@repo/ui-kit/utils/cn';
import { DASHBOARD_BUTTON_SHAPE_CLASS } from '@/shared/app-shell/dashboard-dialog/DashboardDialog';
import {
  DashboardFormDialog,
  DashboardSubmitButton,
} from '@/shared/app-shell/dashboard-dialog/DashboardFormDialog';
import type { DesignConnection } from '../queries/useDesignConnection';

interface Props {
  connection: DesignConnection;
  connected: boolean;
  /** Nothing can be asked before the tool lets Crystal in: the window then only leads there. */
  signInFirst?: boolean;
  hint?: string;
  /** How many files are ready to import. */
  count: number;
  /** Something to import is still being looked up. */
  waiting?: boolean;
  busy: boolean;
  onClose(): void;
  onSubmit(): void;
  children: ReactNode;
}

/** The window that asks what to import from a connected design tool. */
export function DesignToolDialog({
  connection,
  connected,
  signInFirst = false,
  hint,
  count,
  waiting = false,
  busy,
  onClose,
  onSubmit,
  children,
}: Props) {
  const { name, problem } = connection;
  return (
    <DashboardFormDialog
      title={`Import from ${name}`}
      hint={
        signInFirst ? `Sign in to ${name} to import from your account.` : hint
      }
      aside={
        !connected ? undefined : (
          <Button
            variant='ghost'
            disabled={busy}
            onClick={() => connection.connect()}
            className={cn(
              DASHBOARD_BUTTON_SHAPE_CLASS,
              'font-normal text-[var(--dashboard-text-tertiary)]',
            )}
          >
            Change account
          </Button>
        )
      }
      busy={busy}
      onClose={onClose}
      onSubmit={onSubmit}
      submit={
        signInFirst ? (
          <Button
            variant='primary'
            className={DASHBOARD_BUTTON_SHAPE_CLASS}
            onClick={() => connection.connect()}
          >
            Open {name}
          </Button>
        ) : (
          <DashboardSubmitButton disabled={count === 0 || waiting} busy={busy}>
            {count > 1 ? `Import ${count} files` : 'Import'}
          </DashboardSubmitButton>
        )
      }
    >
      {problem ? (
        <InlineNotice appearance='surface' severity='error'>
          {problem}
        </InlineNotice>
      ) : null}
      {signInFirst ? null : children}
    </DashboardFormDialog>
  );
}
