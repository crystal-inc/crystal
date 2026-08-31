import { Button } from '@repo/ui-kit/buttons/Button';
import { Plus } from '@repo/ui-kit/icons';
import type { ProjectId, TeamId } from '@repo/workspace';
import {
  useCreateWorkspaceMutation,
  useCurrentTeam,
  useProjects,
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
  const teamId = currentTeam.data?.id;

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
          (project) =>
            project.teamId === teamId && project.trashedAt === null,
        )?.id;

  if (!projectId) return <NewWorkspaceLabel disabled />;
  return <CreateWorkspaceInProject teamId={teamId} projectId={projectId} />;
}

function CreateWorkspaceInProject({
  teamId,
  projectId,
}: {
  teamId: TeamId;
  projectId: ProjectId;
}) {
  const { navigate } = useNavigation();
  const createMutation = useCreateWorkspaceMutation({
    kind: 'project',
    teamId,
    projectId,
  });

  return (
    <NewWorkspaceLabel
      disabled={createMutation.isPending}
      onClick={() =>
        createMutation.mutate(undefined, {
          onSuccess: (workspace) =>
            navigate({ screen: 'editor', workspaceId: workspace.id }),
        })
      }
    />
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
      // `primary` is the ui-kit's filled call to action, and it is deliberately
      // near-black rather than brand blue — the same weight the editor's mode
      // switch carries.
      variant='primary'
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
