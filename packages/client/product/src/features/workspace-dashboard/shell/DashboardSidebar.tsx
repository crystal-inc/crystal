import { LocalRecoveryImport } from '@/features/local-library/LocalRecoveryImport';
import { CurrentLocalLibraryLocation } from '@/features/local-library/LocalCatalogFailure';
import { LegacyLibraryMigrationEntry } from '@/features/local-library-migration/LegacyLibraryMigrationEntry';
import { useNavigation as useRootNavigation } from '@/navigation/RouterProvider';
import { useProductCapability } from '@/features/product-access/useProductAccess';
import { LocalLibraryEntry } from '@/features/product-access/LocalLibraryEntry';
import { TeamSwitcher } from '@/features/teams/ui/TeamSwitcher';
import { useTeamSelection } from '@/features/teams/queries/useTeamSelection';
import { useState, type ReactNode } from 'react';
import {
  Clock,
  Folder,
  Plus,
  ChevronDown,
  ChevronRight,
} from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  DEFAULT_WORK_SURFACE_COLOR,
  resolveWorkSurfaceColor,
} from '@/shared/work-surface';
import { useAppThemeStore } from '@/shared/stores/theme';
import { type TeamId } from '@repo/workspace';
import { useCatalogNavigation } from '@/features/workspace-catalog';
import { type DashboardRoute } from '@/navigation/routes';
import {
  useCurrentTeam,
  useProjects,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { AccountMenu } from '@/features/auth/account-menu/AccountMenu';
import { CreateProjectDialog } from '../projects/create-project/CreateProjectDialog';
import { useTeams } from '@/features/teams/queries/useTeams';
import { teamDisplayName } from '@/features/teams/ui/teamLabels';
import { useProjectRoute } from '../projects/queries/useProjectRoute';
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
  const { navigate } = useCatalogNavigation();
  const selection = useTeamSelection();
  const catalog = useWorkspaceCatalog();
  const full = useProductCapability('cloud-projects');
  const rootNavigation = useRootNavigation();
  const cloud =
    useProductCapability('collaboration') && catalog.origin?.kind !== 'local';

  return (
    <nav
      aria-label='Dashboard navigation'
      className='flex shrink-0 flex-col overflow-y-auto pb-3 pl-3 pr-1.5'
      style={{ width: DASHBOARD_SIDEBAR_WIDTH }}
    >
      {cloud ? (
        <RouteTeamSwitcher route={route} />
      ) : (
        <p className='px-2 py-3 text-label'>On this device</p>
      )}
      {cloud ? (
        <LocalLibraryEntry />
      ) : full ? (
        <button
          type='button'
          className='px-2 py-2 text-left text-label'
          onClick={() => rootNavigation.navigate({ screen: 'dashboard' })}
        >
          Cloud projects
        </button>
      ) : null}
      <SidebarRow
        icon={<Clock aria-hidden='true' size={15} strokeWidth={1.75} />}
        label='Recents'
        active={route.screen === 'dashboard'}
        onClick={() => navigate({ screen: 'dashboard' })}
      />
      <h2 className='select-none px-2 pb-2 pt-1 text-caption font-medium text-foreground-muted'>
        Personal
      </h2>
      <SidebarRow
        icon={<Folder size={15} />}
        label='Drafts'
        active={route.screen === 'drafts'}
        onClick={selection.selectPersonalSpace}
      />
      {cloud ? (
        <SidebarRow
          icon={<Folder size={15} />}
          label='Shared with me'
          active={route.screen === 'shared-with-me'}
          onClick={() => navigate({ screen: 'shared-with-me' })}
        />
      ) : null}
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
      {cloud ? (
        <RouteTeamTree route={route} />
      ) : (
        <LocalProjects route={route} />
      )}
      <AccountRow />
    </nav>
  );
}

function LocalProjects({ route }: { route: DashboardRoute }) {
  const current = useCurrentTeam();
  const teams = useTeams();
  const team = current.data ?? teams.data?.[0];
  if (!team) return null;
  return (
    <section className='mt-4'>
      <h2 className='px-2 text-caption'>Projects</h2>
      <ProjectRows teamId={team.id} local route={route} />
      <NewProjectRow teamId={team.id} teamName='On this device' local />
    </section>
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

function RouteTeamSwitcher({ route }: { route: DashboardRoute }) {
  const { hosted } = useWorkspaceCatalog();
  if (route.screen === 'dashboard') return <TeamSwitcher />;
  if (route.screen === 'project')
    return hosted?.version === 2 ? (
      <ProjectTeamSwitcher route={route} />
    ) : (
      <TeamSwitcher />
    );
  return (
    <TeamSwitcher
      teamId={
        route.screen === 'team' || route.screen === 'team-settings'
          ? route.teamId
          : null
      }
    />
  );
}
function ProjectTeamSwitcher({
  route,
}: {
  route: Extract<DashboardRoute, { screen: 'project' }>;
}) {
  const project = useProjectRoute(route.projectId, route.linkId);
  return (
    <TeamSwitcher
      teamId={(project.data?.project.teamId as TeamId | undefined) ?? null}
    />
  );
}
function RouteTeamTree({ route }: { route: DashboardRoute }) {
  const { hosted } = useWorkspaceCatalog();
  const current = useCurrentTeam();
  if (route.screen === 'project' && hosted?.version === 2)
    return <ProjectTeamTree route={route} />;
  const active =
    route.screen === 'team' || route.screen === 'team-settings'
      ? route.teamId
      : route.screen === 'project'
        ? current.data?.id
        : null;
  return <TeamTree route={route} activeTeamId={active} />;
}
function ProjectTeamTree({
  route,
}: {
  route: Extract<DashboardRoute, { screen: 'project' }>;
}) {
  const query = useProjectRoute(route.projectId, route.linkId);
  return (
    <TeamTree
      route={route}
      activeTeamId={query.data?.project.teamId as TeamId | undefined}
    />
  );
}
function TeamTree({
  route,
  activeTeamId,
}: {
  route: DashboardRoute;
  activeTeamId?: TeamId | null;
}) {
  const teams = useTeams();
  const current = useCurrentTeam();
  const { hosted } = useWorkspaceCatalog();
  const entries = (teams.data ?? []).map((team) => ({
    id: team.id,
    name: teamDisplayName(team),
    local: team.authority !== 'hosted',
    canCreate: team.authority !== 'hosted' || team.capabilities.canCreateChild,
  }));
  // Legacy catalogs can retain a selected device team without a list projection.
  if (
    hosted?.version !== 2 &&
    current.data &&
    !entries.some((team) => team.id === current.data?.id)
  )
    entries.push({
      id: current.data.id,
      name: teamDisplayName(current.data),
      local: true,
      canCreate: true,
    });
  const groups = [
    { name: 'Teams', items: entries.filter((team) => !team.local) },
    {
      name: hosted ? 'Connected projects' : 'On this device',
      items: entries.filter((team) => team.local),
    },
  ];
  return (
    <>
      {teams.isError ? (
        <p role='alert' className='px-2 text-caption'>
          Teams could not load.{' '}
          <button onClick={() => void teams.refetch()}>Retry</button>
        </p>
      ) : null}
      {groups.map((group) =>
        group.items.length || group.name === 'Teams' ? (
          <section key={group.name} className='mt-4'>
            <h2 className='select-none px-2 pb-2 text-caption font-semibold text-foreground-muted'>
              {group.name}
            </h2>
            {group.items.map((team) =>
              team.local &&
              team.name === 'On this device' &&
              group.items.length === 1 ? (
                <div
                  key={team.id}
                  role='group'
                  aria-label='On this device projects'
                  className='pl-2'
                >
                  <ProjectRows teamId={team.id} local route={route} />
                  {team.canCreate ? (
                    <NewProjectRow
                      teamId={team.id}
                      teamName={team.name}
                      local={team.local}
                    />
                  ) : null}
                </div>
              ) : (
                <TeamProjectRows
                  key={team.id}
                  route={route}
                  team={team}
                  active={activeTeamId === team.id}
                  defaultExpanded={team.local && group.items.length === 1}
                />
              ),
            )}
            {group.name === 'Teams' && group.items.length === 0 ? (
              <p className='px-2 text-caption leading-relaxed text-foreground-muted'>
                Create a team from the menu above to share projects and files.
              </p>
            ) : null}
          </section>
        ) : null,
      )}
    </>
  );
}
function TeamProjectRows({
  team,
  active,
  defaultExpanded,
  route,
}: {
  team: { id: TeamId; name: string; local: boolean; canCreate: boolean };
  active: boolean;
  defaultExpanded: boolean;
  route: DashboardRoute;
}) {
  const selection = useTeamSelection();
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const open = expanded ?? (active || defaultExpanded);
  return (
    <div>
      <div className='flex items-center gap-0.5'>
        <button
          type='button'
          aria-label={`${open ? 'Collapse' : 'Expand'} ${team.name}`}
          aria-expanded={open}
          className='rounded-md p-1 text-foreground-muted hover:bg-app-control focus-visible:outline-2 focus-visible:outline-accent'
          onClick={() => setExpanded(!open)}
        >
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        <button
          type='button'
          aria-label={`Open ${team.name}`}
          aria-current={active && route.screen === 'team' ? 'page' : undefined}
          className='min-w-0 flex-1 truncate rounded-lg px-1 py-2 text-left text-label font-semibold hover:bg-app-control focus-visible:outline-2 focus-visible:outline-accent'
          onClick={() => {
            setExpanded(true);
            selection.selectTeam(team.id);
          }}
        >
          {team.name}
        </button>
      </div>
      {open ? (
        <div
          role='group'
          aria-label={`${team.name} projects`}
          className='ml-3 border-l border-border pl-2'
        >
          <SidebarRow
            icon={<Folder size={14} />}
            label='All projects'
            active={active && route.screen === 'team'}
            onClick={() => selection.selectTeam(team.id)}
          />
          <ProjectRows teamId={team.id} local={team.local} route={route} />
          {team.canCreate ? (
            <NewProjectRow
              teamId={team.id}
              teamName={team.name}
              local={team.local}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
function ProjectRows({
  teamId,
  local,
  route,
}: {
  teamId: TeamId;
  local: boolean;
  route: DashboardRoute;
}) {
  const { navigate } = useCatalogNavigation();
  const selection = useTeamSelection();
  const projects = useProjects(teamId);
  const visible = (projects.data ?? []).filter(
    (project) => project.teamId === teamId && project.trashedAt === null,
  );
  return (
    <>
      {projects.isPending ? (
        <p role='status' className='px-2 text-caption text-foreground-muted'>
          Loading projects…
        </p>
      ) : projects.isError ? (
        <p role='alert' className='px-2 text-caption'>
          Projects could not load.{' '}
          <button onClick={() => void projects.refetch()}>Retry</button>
        </p>
      ) : visible.length === 0 ? (
        <p className='px-2 py-1 text-caption text-foreground-muted'>
          No projects yet
        </p>
      ) : null}
      {visible.map((project) => (
        <SidebarRow
          key={project.id}
          icon={<Folder size={14} />}
          label={project.name}
          active={route.screen === 'project' && route.projectId === project.id}
          onClick={() =>
            local
              ? selection.selectProject(teamId, project.id)
              : navigate({ screen: 'project', projectId: project.id })
          }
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
      <LegacyLibraryMigrationEntry />
      <LocalRecoveryImport />
      <CurrentLocalLibraryLocation />
      <AccountMenu />
    </div>
  );
}

/** The create affordance lives WITH the list it extends, as its last row. */
function NewProjectRow({
  teamId,
  teamName,
  local,
}: {
  teamId: TeamId;
  teamName: string;
  local: boolean;
}) {
  const { captureNavigation } = useCatalogNavigation();
  const selection = useTeamSelection();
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
          teamName={teamName}
          onClose={() => setIntent(null)}
          onCreated={(projectId) => {
            setIntent(null);
            if (local)
              selection.selectProject(teamId, projectId, intent.navigate);
            else intent.navigate({ screen: 'project', projectId });
          }}
        />
      ) : null}
    </>
  );
}
