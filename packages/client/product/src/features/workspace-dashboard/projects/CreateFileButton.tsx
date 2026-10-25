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
import { APP_CORNER_RADIUS } from '@/shared/app-shell';

export function NewFileButton({
  disabled,
  onClick,
  label = 'New file',
}: {
  disabled?: boolean;
  onClick?: () => void;
  label?: string;
}) {
  return (
    <Button
      variant='primary'
      className='dark:!bg-white dark:hover:!bg-white'
      style={{ borderRadius: APP_CORNER_RADIUS }}
      icon={<Plus aria-hidden='true' size={15} />}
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
}: {
  disabled?: boolean;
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
    />
  ) : localTeamId ? (
    <CreateFileInProject
      teamId={localTeamId}
      projectId={projectId}
      label={label}
      onBusyChange={onBusyChange}
      disabled={disabled}
    />
  ) : (
    <NewFileButton disabled label={label} />
  );
}
function HostedProjectFileButton({
  projectId,
  expectedTeamId,
  linkId,
  label,
  onBusyChange,
  disabled = false,
}: {
  disabled?: boolean;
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
        <NewFileButton disabled label={label} />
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
}: {
  teamId: TeamId;
  projectId: ProjectId;
  origin?: ResourceOrigin;
  disabled?: boolean;
  label?: string;
  onBusyChange?: (busy: boolean) => void;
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
        disabled={disabled || create.isPending || !!incomplete}
        onClick={() => {
          const navigate = captureNavigation();
          onBusyChange?.(true);
          create.mutate(undefined, {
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
export function PersonalFileButton({ userId }: { userId: UserId }) {
  const { captureNavigation } = useCatalogNavigation();
  const create = useCreateWorkspaceMutation({ kind: 'draft', userId });
  const incomplete =
    create.error instanceof CommittedWorkspaceError ? create.error : null;
  return (
    <>
      <NewFileButton
        disabled={create.isPending || !!incomplete}
        onClick={() => {
          const navigate = captureNavigation();
          create.mutate(undefined, {
            onSuccess: (file) =>
              navigate({ screen: 'editor', workspaceId: file.id }),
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
