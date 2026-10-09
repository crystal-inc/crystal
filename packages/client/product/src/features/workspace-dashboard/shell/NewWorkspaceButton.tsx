import { CommittedWorkspaceError } from '@/features/workspace-catalog/application/registerImportedWorkspace';
import { CommittedWorkspaceRecovery } from '@/features/workspace-catalog/ui/CommittedWorkspaceRecovery';
import type { ResourceOrigin } from '@/features/workspace-catalog/resourceLinkContext';
import { useProjectRoute } from '../projects/core/hooks/useProjectRoute';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Plus } from '@repo/ui-kit/icons';
import type { ProjectId, TeamId } from '@repo/workspace';
import {
  useCreateWorkspaceMutation,
  useCurrentTeam,
  useProjects,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import type { DashboardRoute } from '@/navigation/routes';
import { APP_CORNER_RADIUS } from '@/shared/app-shell';

/**
 * Titlebar action: create a workspace and open it in the editor.
 *
 * Every workspace lives in a project, so the button has to name one. On a
 * project screen that is THE project being looked at; on the dashboard, which
 * names none, it is the team's first visible project — the same place the
 * catalog seeds a fresh account's default project. While the target is still
 * loading the button renders disabled rather than vanishing, so the titlebar
 * doesn't reflow around an action that is about to exist.
 */
export function NewWorkspaceButton({ route }: { route: DashboardRoute }) {
  const currentTeam = useCurrentTeam();
  const { identity, hosted } = useWorkspaceCatalog();
  const teamId = route.screen === 'team' ? route.teamId : currentTeam.data?.id;
  if (
    route.screen === 'drafts' ||
    (route.screen === 'dashboard' && currentTeam.data === null)
  )
    return <CreatePersonalWorkspace userId={identity.userId} />;
  if (route.screen === 'project' && hosted?.version === 2)
    return (
      <CreateHostedProjectWorkspace
        key={JSON.stringify([
          hosted.scope.key,
          route.projectId,
          route.linkId ?? null,
        ])}
        projectId={route.projectId}
        linkId={route.linkId}
      />
    );
  if (
    route.screen !== 'project' &&
    route.screen !== 'team' &&
    route.screen !== 'dashboard'
  )
    return null;

  if (!teamId) return <NewWorkspaceLabel disabled />;
  return <NewWorkspaceInTeam teamId={teamId} route={route} />;
}

function NewWorkspaceInTeam({
  teamId,
  route,
}: {
  teamId: TeamId;
  route: DashboardRoute;
}) {
  const projects = useProjects(teamId);
  const projectId =
    route.screen === 'project'
      ? route.projectId
      : projects.data?.find(
          (project) => project.teamId === teamId && project.trashedAt === null,
        )?.id;

  if (!projectId) return <NewWorkspaceLabel disabled />;
  return <CreateWorkspaceInProject teamId={teamId} projectId={projectId} />;
}

function CreateWorkspaceInProject({
  teamId,
  projectId,
  origin,
  disabled = false,
}: {
  teamId: TeamId;
  projectId: ProjectId;
  origin?: ResourceOrigin;
  disabled?: boolean;
}) {
  const { captureNavigation } = useNavigation();
  const createMutation = useCreateWorkspaceMutation(
    {
      kind: 'project',
      teamId,
      projectId,
    },
    origin,
  );

  const incomplete =
    createMutation.error instanceof CommittedWorkspaceError
      ? createMutation.error
      : null;
  return (
    <>
      <NewWorkspaceLabel
        disabled={disabled || createMutation.isPending || !!incomplete}
        onClick={() => {
          const navigate = captureNavigation();
          createMutation.mutate(undefined, {
            onSuccess: (workspace) =>
              navigate({
                screen: 'editor',
                workspaceId: workspace.id,
                ...(origin?.linkId ? { linkId: origin.linkId } : {}),
              }),
          });
        }}
      />
      {incomplete ? (
        <CommittedWorkspaceRecovery
          error={incomplete}
          anotherLabel='Create another file'
          onAnother={() => createMutation.reset()}
        />
      ) : null}
    </>
  );
}

function NewWorkspaceLabel({
  disabled,
  onClick,
}: {
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <Button
      variant='primary'
      // Override the primary variant's muted foreground fill in dark mode.
      className='dark:!bg-white dark:hover:!bg-white'
      // The corner is stated as a STYLE, not a class. `Button` hardcodes
      // `rounded-md` — the editor's panel metric, not this bar's — and ui-kit's
      // `cn` is plain clsx with no tailwind-merge, so a `rounded-[12px]` class
      // would not replace it: both would land in the attribute and the winner
      // would be whichever Tailwind happened to emit last. A style declaration
      // beats every class, so this is the one spelling that actually decides.
      style={{ borderRadius: APP_CORNER_RADIUS }}
      icon={<Plus aria-hidden='true' size={15} />}
      disabled={disabled}
      onClick={onClick}
    >
      New workspace
    </Button>
  );
}

function CreatePersonalWorkspace({
  userId,
}: {
  userId: import('@repo/workspace').UserId;
}) {
  const { captureNavigation } = useNavigation();
  const mutation = useCreateWorkspaceMutation({ kind: 'draft', userId });
  const incomplete =
    mutation.error instanceof CommittedWorkspaceError ? mutation.error : null;
  return (
    <>
      <NewWorkspaceLabel
        disabled={mutation.isPending || !!incomplete}
        onClick={() => {
          const navigate = captureNavigation();
          mutation.mutate(undefined, {
            onSuccess: (workspace) =>
              navigate({ screen: 'editor', workspaceId: workspace.id }),
          });
        }}
      />
      {incomplete ? (
        <CommittedWorkspaceRecovery
          error={incomplete}
          anotherLabel='Create another file'
          onAnother={() => mutation.reset()}
        />
      ) : null}
    </>
  );
}
function CreateHostedProjectWorkspace({
  projectId,
  linkId,
}: {
  projectId: ProjectId;
  linkId?: string;
}) {
  const query = useProjectRoute(projectId, linkId);
  // A background permission refresh may block another gesture while the
  // original creation still owns its mutation observer and navigation intent.
  return query.data ? (
    <CreateWorkspaceInProject
      teamId={query.data.project.teamId as TeamId}
      projectId={projectId}
      origin={query.data.origin}
      disabled={
        query.isError ||
        query.isFetching ||
        !query.data.project.capabilities.canCreateChild
      }
    />
  ) : (
    <NewWorkspaceLabel disabled />
  );
}
