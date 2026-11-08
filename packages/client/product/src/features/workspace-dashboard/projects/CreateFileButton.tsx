import {
  DASHBOARD_PRIMARY_BUTTON_CLASS,
  DASHBOARD_PRIMARY_BUTTON_STYLE,
} from '@/shared/app-shell/dashboard-dialog/DashboardDialog';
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
import { useKeyDown } from '@repo/shared/react';
import { ActionTile } from '../shared/ActionTile';

/**
 * `row` is the sidebar's entry — a quiet row with its shortcut — and `tile` the home screen's quick
 * action: the same action as the bar's button, in each place's own shape.
 */
export type NewFileAppearance = 'button' | 'row' | 'tile';

export function NewFileButton({
  disabled,
  onClick,
  label = 'New file',
  appearance = 'button',
  submit = false,
}: {
  disabled?: boolean;
  onClick?: () => void;
  label?: string;
  appearance?: NewFileAppearance;
  /** The confirming action of a form: Enter in its fields presses it, and it shows no icon. */
  submit?: boolean;
}) {
  if (appearance === 'row')
    return <NewFileRow disabled={disabled} onClick={onClick} label={label} />;
  if (appearance === 'tile')
    return (
      <ActionTile
        label={label}
        description='Start from a blank canvas'
        disabled={disabled}
        onClick={onClick}
      />
    );
  return (
    <Button
      variant='primary'
      type={submit ? 'submit' : 'button'}
      className={DASHBOARD_PRIMARY_BUTTON_CLASS}
      style={DASHBOARD_PRIMARY_BUTTON_STYLE}
      icon={submit ? undefined : <Plus aria-hidden='true' size={16} />}
      disabled={disabled}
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
        <p role='status' className='text-caption text-foreground-muted'>
          Checking project access…
        </p>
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
        <p role='alert' className='text-caption text-foreground-muted'>
          Project access could not load.{' '}
          <Button onClick={() => void query.refetch()}>Retry</Button>
        </p>
      ) : moved ? (
        <p role='alert' className='text-caption text-foreground-muted'>
          This project moved to another team. Choose another project.
        </p>
      ) : !allowed ? (
        <p role='status' className='text-caption text-foreground-muted'>
          Ask a project admin for access to create files here.
        </p>
      ) : query.isFetching ? (
        <p role='status' className='text-caption text-foreground-muted'>
          Checking project access…
        </p>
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
        disabled={disabled || create.isPending || !!incomplete}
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
        <p role='alert' className='text-label text-foreground-muted'>
          Could not create the file. Try again.
        </p>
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
        disabled={disabled || create.isPending || !!incomplete}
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
        <p role='alert' className='text-label text-foreground-muted'>
          Could not create the file. Try again.
        </p>
      ) : null}
    </>
  );
}

/**
 * The sidebar's New file: a row like its neighbours, with ⌘N (Ctrl+N elsewhere) shown and bound —
 * the shortcut does what the row does, and is ignored while typing in a field.
 */
function NewFileRow({
  disabled,
  onClick,
  label,
}: {
  disabled?: boolean;
  onClick?: () => void;
  label: string;
}) {
  const apple = isApplePlatform();
  useKeyDown((event) => {
    if (disabled || !onClick) return;
    if (event.key.toLowerCase() !== 'n' || event.shiftKey || event.altKey)
      return;
    if (!(apple ? event.metaKey : event.ctrlKey)) return;
    if (isTypingTarget(event.target)) return;
    event.preventDefault();
    onClick();
  });
  return (
    <button
      type='button'
      disabled={disabled}
      onClick={onClick}
      aria-keyshortcuts={apple ? 'Meta+N' : 'Control+N'}
      className='flex h-8 w-full shrink-0 items-center gap-3 rounded-[6px] px-2 text-left text-[13px] leading-5 text-[var(--dashboard-text-tertiary,var(--foreground-muted))] transition-colors hover:bg-[var(--dashboard-hover,var(--app-control-bg))] hover:text-[var(--dashboard-text,var(--foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 disabled:opacity-50'
    >
      <Plus
        aria-hidden='true'
        size={16}
        strokeWidth={1.5}
        className='shrink-0'
      />
      <span className='min-w-0 flex-1 truncate'>{label}</span>
      <kbd className='shrink-0 font-sans text-[11px] font-medium leading-4 text-[var(--dashboard-text-tertiary,var(--foreground-subtle))]'>
        {apple ? '⌘N' : 'Ctrl N'}
      </kbd>
    </button>
  );
}

function isApplePlatform(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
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
