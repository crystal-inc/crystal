import { TeamSwitcher } from '@/features/teams/ui/TeamSwitcher';
import { useTeamSelection } from '@/features/teams/queries/useTeamSelection';
import { useState, type ReactNode } from 'react';
import { Clock, Folder, Plus } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  DEFAULT_WORK_SURFACE_COLOR,
  resolveWorkSurfaceColor,
} from '@/shared/work-surface';
import { useAppThemeStore } from '@/shared/stores/theme';
import { type TeamId } from '@repo/workspace';
import { useNavigation } from '@/navigation/RouterProvider';
import { type DashboardRoute } from '@/navigation/routes';
import {
  useCurrentTeam,
  useProjects,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { AccountMenu } from '@/features/auth/account-menu/AccountMenu';
import { CreateProjectDialog } from '../projects/create-project/CreateProjectDialog';
import { APP_NAVIGATION_SIDEBAR_WIDTH } from '@/shared/app-shell';

/**
 * One place in the product decides where the dashboard can go, and it is
 * always on screen: Recents, then every project, then the way to make a new
 * one. Before this, projects were tiles on ONE screen — entering a project
 * lost the overview, and moving project → project meant going back through
 * the dashboard every time.
 *
 * It sits ON THE SHELL, to the left of the work-surface sheet, the way an AI
 * app's sidebar does and the way the editor's own left panel pushes the
 * canvas aside: navigation is chrome, so it shares the chrome's colour rather
 * than floating as a card inside the content it navigates.
 */
/** The sidebar's width, shared with the titlebar: the bar's brand starts
 *  where the work-surface sheet starts, which is this width plus the
 *  surface's gutter. */
export const DASHBOARD_SIDEBAR_WIDTH = APP_NAVIGATION_SIDEBAR_WIDTH;

export function DashboardSidebar({ route }: { route: DashboardRoute }) {
  const { navigate } = useNavigation();
  const currentTeam = useCurrentTeam();
  const selection = useTeamSelection();
  const { hosted } = useWorkspaceCatalog();
  const teamId =
    route.screen === 'team' || route.screen === 'team-settings'
      ? route.teamId
      : (currentTeam.data?.id ?? null);
  const activeTeam = selection.teams.find((team) => team.id === teamId);
  const canCreateProject =
    hosted?.version !== 2 || activeTeam?.capabilities?.canCreateChild === true;

  return (
    <nav
      aria-label='Dashboard navigation'
      className='flex shrink-0 flex-col overflow-y-auto pb-3 pl-3 pr-1.5'
      style={{ width: DASHBOARD_SIDEBAR_WIDTH }}
    >
      <TeamSwitcher />
      <div className='select-none px-2 pb-2 pt-1 text-caption font-medium text-foreground-muted'>
        Personal
      </div>
      <SidebarRow
        icon={<Clock aria-hidden='true' size={15} strokeWidth={1.75} />}
        label='Recents'
        active={route.screen === 'dashboard'}
        onClick={() => navigate({ screen: 'dashboard' })}
      />
      <SidebarRow
        icon={<Folder size={15} />}
        label='Drafts'
        active={route.screen === 'drafts'}
        onClick={selection.selectPersonalSpace}
      />
      <SidebarRow
        icon={<Folder size={15} />}
        label='Shared with me'
        active={route.screen === 'shared-with-me'}
        onClick={() => navigate({ screen: 'shared-with-me' })}
      />
      <SidebarRow
        icon={<Folder size={15} />}
        label='Favorites'
        active={route.screen === 'favorites'}
        onClick={() => navigate({ screen: 'favorites' })}
      />
      <SidebarRow
        icon={<Folder size={15} />}
        label='Personal trash'
        active={route.screen === 'resource-trash'}
        onClick={() => navigate({ screen: 'resource-trash' })}
      />
      <div className='select-none px-2 pb-1 pt-3 text-caption font-semibold uppercase tracking-wide text-foreground-muted'>
        {activeTeam ? `${activeTeam.name} projects` : 'Projects'}
      </div>
      {activeTeam && teamId ? (
        <SidebarRow
          icon={<Folder size={15} />}
          label='All projects'
          active={route.screen === 'team' && route.teamId === teamId}
          onClick={() => navigate({ screen: 'team', teamId })}
        />
      ) : null}
      <div className='flex min-h-0 flex-col gap-0.5 overflow-y-auto'>
        {teamId ? <ProjectRows teamId={teamId} route={route} /> : null}
      </div>
      {canCreateProject && teamId && teamId === currentTeam.data?.id ? (
        <NewProjectRow key={teamId} teamId={teamId} />
      ) : null}
      <AccountRow />
    </nav>
  );
}

/**
 * The row is one shape in two states, like the bar's control tiles: quiet
 * with a hover surface at rest, the control-hover fill held down while its
 * screen is the open one.
 */
function SidebarRow({
  icon,
  label,
  active = false,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  active?: boolean;
  onClick: () => void;
}) {
  const theme = useAppThemeStore((state) => state.theme);
  return (
    <button
      type='button'
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={cn(
        'flex h-8 w-full shrink-0 items-center gap-2 rounded-lg px-2 text-left text-label transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30',
        active
          ? 'font-medium text-foreground'
          : 'font-[420] text-foreground-secondary hover:bg-app-control hover:text-foreground',
      )}
      // The open screen's row wears the SHEET's own colour rather than the
      // chrome's hover grey: the row and the surface it opens are one thing,
      // the way a selected tab shares its page's paper.
      style={
        active
          ? {
              backgroundColor: resolveWorkSurfaceColor(
                DEFAULT_WORK_SURFACE_COLOR,
                theme,
              ),
            }
          : undefined
      }
    >
      <span className='flex size-[15px] shrink-0 items-center justify-center text-foreground-subtle'>
        {icon}
      </span>
      <span className='min-w-0 flex-1 truncate'>{label}</span>
    </button>
  );
}

function ProjectRows({
  teamId,
  route,
}: {
  teamId: TeamId;
  route: DashboardRoute;
}) {
  const { navigate } = useNavigation();
  const projects = useProjects(teamId);
  const visible =
    projects.data?.filter(
      (project) => project.teamId === teamId && project.trashedAt === null,
    ) ?? [];

  return (
    <>
      {visible.map((project) => (
        <SidebarRow
          key={project.id}
          icon={<Folder aria-hidden='true' size={15} strokeWidth={1.75} />}
          label={project.name}
          active={route.screen === 'project' && route.projectId === project.id}
          onClick={() => navigate({ screen: 'project', projectId: project.id })}
        />
      ))}
    </>
  );
}

/**
 * Identity anchors the COLUMN's foot, the way the AI apps this layout borrows
 * from keep theirs — and it is the account's own menu, so the way to the
 * profile and out of the session sits under the name it belongs to.
 */
function AccountRow() {
  return (
    <div className='mt-auto shrink-0 pb-1.5 pt-4'>
      <AccountMenu />
    </div>
  );
}

/** The create affordance lives WITH the list it extends, as its last row. */
function NewProjectRow({ teamId }: { teamId: TeamId }) {
  const { captureNavigation } = useNavigation();
  const [intent, setIntent] = useState<{
    navigate: ReturnType<typeof captureNavigation>;
  } | null>(null);

  return (
    <>
      <SidebarRow
        icon={<Plus aria-hidden='true' size={15} strokeWidth={1.75} />}
        label='New project'
        onClick={() => setIntent({ navigate: captureNavigation() })}
      />
      {intent ? (
        <CreateProjectDialog
          teamId={teamId}
          onClose={() => setIntent(null)}
          onCreated={(projectId) => {
            setIntent(null);
            intent?.navigate({ screen: 'project', projectId });
          }}
        />
      ) : null}
    </>
  );
}
