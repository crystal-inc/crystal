import { DASHBOARD_BUTTON_SHAPE_CLASS } from '@/shared/app-shell/dashboard-dialog/DashboardDialog';
import {
  CommittedWorkspaceError,
  CommittedWorkspaceRecovery,
  type ResourceOrigin,
  useCreateWorkspaceMutation,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { useProjectRoute } from './queries/useProjectRoute';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Plus } from '@repo/ui-kit/icons';
import type { ProjectId, TeamId, UserId } from '@repo/workspace';
import { useCatalogNavigation } from '@/features/workspace-catalog';
import { matchesShortcut } from '@repo/shared';
import { useKeyDown } from '@repo/shared/react';
import { isApplePlatform } from '@/shared/utils/keyboard';
import { SidebarNotice } from '@/shared/app-shell/sidebar/SidebarNotice';
import { SidebarRow } from '@/shared/app-shell/sidebar/SidebarRow';
import { ActionRow } from '../shared/ActionRow';

/**
 * The same action in each place's own shape: `sidebar` is a row with its
 * shortcut, `action` the home screen's quick action, `button` the filled button
 * of a form or an empty project, and `bar` that button as tall as a titlebar's tabs.
 */
export type NewFileAppearance = 'button' | 'bar' | 'sidebar' | 'action';

export function NewFileButton({
  disabled = false,
  busy = false,
  onClick,
  label = 'New file',
  appearance = 'button',
  submit = false,
}: {
  disabled?: boolean;
  /** The file is being made. */
  busy?: boolean;
  onClick?: () => void;
  label?: string;
  appearance?: NewFileAppearance;
  /** The confirming action of a form: Enter in its fields presses it, and it shows no icon. */
  submit?: boolean;
}) {
  if (appearance === 'sidebar')
    return (
      <SidebarNewFile
        disabled={disabled || busy}
        onClick={onClick}
        label={label}
      />
    );
  if (appearance === 'action')
    return (
      <ActionRow label={label} disabled={disabled || busy} onClick={onClick} />
    );
  return (
    <Button
      variant='primary'
      type={submit ? 'submit' : 'button'}
      className={
        appearance === 'bar'
          ? 'h-[26px] gap-1.5 rounded-[8px] pr-2.5 pl-2 leading-[1.25]'
          : DASHBOARD_BUTTON_SHAPE_CLASS
      }
      icon={
        submit ? undefined : (
          <Plus aria-hidden='true' size={appearance === 'bar' ? 14 : 16} />
        )
      }
      disabled={disabled || busy}
      aria-busy={busy}
      onClick={onClick}
    >
      {label}
    </Button>
  );
}
export function ProjectFileButton({
  projectId,
  localTeamId,
  expectedTeamId,
  linkId,
  label,
  onBusyChange,
  disabled = false,
  name,
  submit,
  appearance,
}: {
  appearance?: NewFileAppearance;
  disabled?: boolean;
  /** The new file's name; absent takes the default. */
  name?: string;
  /** Rendered as a form's confirming action (see `NewFileButton`). */
  submit?: boolean;
  projectId: ProjectId;
  localTeamId?: TeamId;
  expectedTeamId?: TeamId;
  linkId?: string;
  label?: string;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { hosted } = useWorkspaceCatalog();
  return hosted?.version === 2 ? (
    <HostedProjectFileButton
      key={JSON.stringify([hosted.scope.key, projectId, linkId ?? null])}
      projectId={projectId}
      expectedTeamId={expectedTeamId}
      linkId={linkId}
      label={label}
      onBusyChange={onBusyChange}
      disabled={disabled}
      name={name}
      submit={submit}
      appearance={appearance}
    />
  ) : localTeamId ? (
    <CreateFileInProject
      teamId={localTeamId}
      projectId={projectId}
      label={label}
      onBusyChange={onBusyChange}
      disabled={disabled}
      name={name}
      submit={submit}
      appearance={appearance}
    />
  ) : (
    <NewFileButton
      disabled
      label={label}
      submit={submit}
      appearance={appearance}
    />
  );
}
function HostedProjectFileButton({
  projectId,
  expectedTeamId,
  linkId,
  label,
  onBusyChange,
  disabled = false,
  name,
  submit,
  appearance,
}: {
  appearance?: NewFileAppearance;
  disabled?: boolean;
  /** The new file's name; absent takes the default. */
  name?: string;
  /** Rendered as a form's confirming action (see `NewFileButton`). */
  submit?: boolean;
  projectId: ProjectId;
  expectedTeamId?: TeamId;
  linkId?: string;
  label?: string;
  onBusyChange?: (busy: boolean) => void;
}) {
  const query = useProjectRoute(projectId, linkId);
  if (!query.data)
    return query.isError ? (
      <div role='alert' className='text-label text-foreground-muted'>
        Project access could not load.{' '}
        <Button onClick={() => void query.refetch()}>Retry</Button>
      </div>
    ) : (
      <>
        <NewFileButton
          disabled
          label={label}
          submit={submit}
          appearance={appearance}
        />
        <SidebarNotice role='status'>Checking project access…</SidebarNotice>
      </>
    );
  const moved =
    expectedTeamId !== undefined &&
    query.data.project.teamId !== expectedTeamId;
  const allowed = query.data.project.capabilities.canCreateChild && !moved;
  return (
    <>
      <CreateFileInProject
        teamId={query.data.project.teamId as TeamId}
        projectId={projectId}
        origin={query.data.origin}
        label={label}
        onBusyChange={onBusyChange}
        disabled={disabled || query.isError || query.isFetching || !allowed}
        name={name}
        submit={submit}
        appearance={appearance}
      />
      {query.isError ? (
        <SidebarNotice role='alert'>
          Project access could not load.{' '}
          <Button onClick={() => void query.refetch()}>Retry</Button>
        </SidebarNotice>
      ) : moved ? (
        <SidebarNotice role='alert'>
          This project moved to another team. Choose another project.
        </SidebarNotice>
      ) : !allowed ? (
        <SidebarNotice role='status'>
          Ask a project admin for access to create files here.
        </SidebarNotice>
      ) : query.isFetching ? (
        <SidebarNotice role='status'>Checking project access…</SidebarNotice>
      ) : null}
    </>
  );
}
function CreateFileInProject({
  teamId,
  projectId,
  origin,
  disabled = false,
  label,
  onBusyChange,
  name,
  submit,
  appearance,
}: {
  appearance?: NewFileAppearance;
  teamId: TeamId;
  projectId: ProjectId;
  origin?: ResourceOrigin;
  disabled?: boolean;
  label?: string;
  onBusyChange?: (busy: boolean) => void;
  name?: string;
  submit?: boolean;
}) {
  const { captureNavigation } = useCatalogNavigation();
  const create = useCreateWorkspaceMutation(
    { kind: 'project', teamId, projectId },
    origin,
  );
  const incomplete =
    create.error instanceof CommittedWorkspaceError ? create.error : null;
  return (
    <>
      <NewFileButton
        label={label}
        submit={submit}
        appearance={appearance}
        busy={create.isPending}
        disabled={disabled || !!incomplete}
        onClick={() => {
          const navigate = captureNavigation();
          onBusyChange?.(true);
          create.mutate(name ? { name } : undefined, {
            onSuccess: (file) =>
              navigate({
                screen: 'editor',
                workspaceId: file.id,
                ...(origin?.linkId ? { linkId: origin.linkId } : {}),
              }),
            onSettled: () => onBusyChange?.(false),
          });
        }}
      />
      {incomplete ? (
        <CommittedWorkspaceRecovery
          error={incomplete}
          anotherLabel='Create another file'
          onAnother={() => create.reset()}
        />
      ) : create.isError ? (
        <SidebarNotice role='alert' className='text-label'>
          Could not create the file. Try again.
        </SidebarNotice>
      ) : null}
    </>
  );
}
export function PersonalFileButton({
  userId,
  appearance,
  label,
  name,
  submit,
  disabled = false,
  onBusyChange,
}: {
  userId: UserId;
  appearance?: NewFileAppearance;
  label?: string;
  /** The new file's name; without one the catalog names it. */
  name?: string;
  submit?: boolean;
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { captureNavigation } = useCatalogNavigation();
  const create = useCreateWorkspaceMutation({ kind: 'draft', userId });
  const incomplete =
    create.error instanceof CommittedWorkspaceError ? create.error : null;
  return (
    <>
      <NewFileButton
        appearance={appearance}
        label={label}
        submit={submit}
        busy={create.isPending}
        disabled={disabled || !!incomplete}
        onClick={() => {
          const navigate = captureNavigation();
          onBusyChange?.(true);
          create.mutate(name ? { name } : undefined, {
            onSuccess: (file) =>
              navigate({ screen: 'editor', workspaceId: file.id }),
            onSettled: () => onBusyChange?.(false),
          });
        }}
      />
      {incomplete ? (
        <CommittedWorkspaceRecovery
          error={incomplete}
          anotherLabel='Create another file'
          onAnother={() => create.reset()}
        />
      ) : create.isError ? (
        <SidebarNotice role='alert' className='text-label'>
          Could not create the file. Try again.
        </SidebarNotice>
      ) : null}
    </>
  );
}

/**
 * The sidebar's New file: a row like its neighbours, with ⌘N (Ctrl+N elsewhere) bound to it; the
 * shortcut does what the row does, and is ignored while typing in a field.
 */
function SidebarNewFile({
  disabled,
  onClick,
  label,
}: {
  disabled?: boolean;
  onClick?: () => void;
  label: string;
}) {
  const apple = isApplePlatform;
  useKeyDown((event) => {
    if (disabled || !onClick) return;
    if (!matchesShortcut(event, { key: 'n', modifiers: ['ctrl'] })) return;
    if (isTypingTarget(event.target)) return;
    event.preventDefault();
    onClick();
  });
  return (
    <SidebarRow
      icon={Plus}
      label={label}
      shortcut={apple ? '⌘N' : 'Ctrl N'}
      disabled={disabled}
      onClick={onClick}
      aria-keyshortcuts={apple ? 'Meta+N' : 'Control+N'}
    />
  );
}

function isTypingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT')
  );
}
