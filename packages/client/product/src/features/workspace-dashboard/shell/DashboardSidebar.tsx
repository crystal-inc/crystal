import { useNavigation as useRootNavigation } from '@/navigation/RouterProvider';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { useProductCapability } from '@/features/product-access/useProductAccess';
import { LocalLibraryEntry } from '@/features/product-access/LocalLibraryEntry';
import { TeamSwitcher } from '@/features/teams/ui/TeamSwitcher';
import { useTeamSelection } from '@/features/teams/queries/useTeamSelection';
import { useState, type ReactNode } from 'react';
import { useKeyDown } from '@repo/shared/react';
import {
  Clock,
  Folder,
  Group,
  File,
  Plus,
  Search,
  Home,
} from '@repo/ui-kit/icons';
import { type TeamId } from '@repo/workspace';
import { useCatalogNavigation } from '@/features/workspace-catalog';
import { type DashboardRoute } from '@/navigation/routes';
import {
  useCurrentTeam,
  useProjects,
  useWorkspaceCatalog,
  useWorkspaceCollection,
} from '@/features/workspace-catalog';
import { SidebarAccount } from '@/features/auth/account-menu/SidebarAccount';
import {
  CreateProjectAction,
  type ProjectCreationTeam,
} from '../projects/create-project/CreateProjectAction';
import { useTeams } from '@/features/teams/queries/useTeams';
import { teamDisplayName } from '@/features/teams/ui/teamLabels';
import {
  SidebarBrand,
  SidebarGroup,
  SidebarNav,
  SidebarNavRow,
} from '@/shared/app-shell/sidebar/SidebarNav';
import { DashboardSearch } from './DashboardSearch';
import { NewWorkspaceButton } from './NewWorkspaceButton';
import { useProjectRoute } from '../projects/queries/useProjectRoute';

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

export function DashboardSidebar({
  route,
  current = true,
}: {
  route: DashboardRoute;
  /**
   * Whether `route` is the screen on show. Settings keeps this sidebar beside a page of its own,
   * so no row is the open one there.
   */
  current?: boolean;
}) {
  const { navigate } = useCatalogNavigation();
  const selection = useTeamSelection();
  const catalog = useWorkspaceCatalog();
  const full = useProductCapability('cloud-projects');
  const rootNavigation = useRootNavigation();
  const cloud =
    useProductCapability('collaboration') && catalog.origin?.kind !== 'local';

  return (
    <SidebarNav label='Dashboard navigation'>
      <SidebarHeader route={route} cloud={cloud} />
      <NewWorkspaceButton route={route} appearance='row' />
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
      <div aria-hidden='true' className='h-2 shrink-0' />
      <SidebarNavRow
        icon={<Home aria-hidden='true' size={16} strokeWidth={1.5} />}
        label='Home'
        active={current && route.screen === 'dashboard'}
        onClick={() => navigate({ screen: 'dashboard' })}
      />
      <SidebarNavRow
        icon={<Clock aria-hidden='true' size={16} strokeWidth={1.5} />}
        label='Recents'
        active={current && route.screen === 'recents'}
        onClick={() => navigate({ screen: 'recents' })}
      />
      <SidebarNavRow
        icon={<File aria-hidden='true' size={16} strokeWidth={1.5} />}
        label='Drafts'
        trailing={<DraftsCount />}
        active={current && route.screen === 'drafts'}
        onClick={selection.selectPersonalSpace}
      />
      {cloud ? (
        <SidebarNavRow
          icon={<Group aria-hidden='true' size={16} strokeWidth={1.5} />}
          label='Shared with me'
          active={current && route.screen === 'shared-with-me'}
          onClick={() => navigate({ screen: 'shared-with-me' })}
        />
      ) : null}
      {cloud ? (
        <RouteTeamProjects route={route} />
      ) : (
        <LocalProjects route={route} />
      )}
      <SidebarAccount />
    </SidebarNav>
  );
}

/**
 * The sidebar's head: the product's name (or, for an account with teams, the team switcher) over
 * a search field that finds any file or project (⌘K / Ctrl+K anywhere on the dashboard).
 */
function SidebarHeader({
  route,
  cloud,
}: {
  route: DashboardRoute;
  cloud: boolean;
}) {
  const [searching, setSearching] = useState(false);
  const apple =
    typeof navigator !== 'undefined' &&
    /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  useKeyDown((event) => {
    if (event.key.toLowerCase() !== 'k' || event.shiftKey || event.altKey)
      return;
    if (!(apple ? event.metaKey : event.ctrlKey)) return;
    event.preventDefault();
    setSearching(true);
  });
  return (
    <div className='flex shrink-0 flex-col gap-1'>
      {cloud ? (
        <RouteTeamSwitcher route={route} />
      ) : (
        // One library, on this machine: the product's own name heads it.
        // Centred between the window's controls above and the search field below: the same gap on
        // both sides of the name.
        <SidebarBrand />
      )}
      <button
        type='button'
        aria-label='Search files and projects'
        aria-keyshortcuts={apple ? 'Meta+K' : 'Control+K'}
        onClick={() => setSearching(true)}
        className='flex h-8 w-full items-center gap-2 rounded-[8px] px-2 text-left text-[13px] leading-5 text-[var(--dashboard-text-tertiary)] transition-colors hover:text-[var(--dashboard-text-secondary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30'
        style={{
          background: 'var(--dashboard-raised)',
          boxShadow: 'var(--dashboard-shadow)',
        }}
      >
        <Search
          aria-hidden='true'
          size={16}
          strokeWidth={1.5}
          className='shrink-0'
        />
        <span className='min-w-0 flex-1 truncate'>Search</span>
        <kbd className='shrink-0 font-sans text-[11px] font-medium leading-4'>
          {apple ? '⌘K' : 'Ctrl K'}
        </kbd>
      </button>
      {searching ? (
        <DashboardSearch onClose={() => setSearching(false)} />
      ) : null}
    </div>
  );
}

function DraftsCount() {
  const { identity } = useWorkspaceCatalog();
  const drafts = useWorkspaceCollection({
    kind: 'drafts',
    userId: identity.userId,
  });
  const count = (drafts.data ?? []).filter(
    (workspace) => workspace.trashedAt === null,
  ).length;
  return count > 0 ? (
    <span className='shrink-0 text-[12px] leading-4 tabular-nums text-[var(--dashboard-text-tertiary)]'>
      {count}
    </span>
  ) : null;
}

function LocalProjects({ route }: { route: DashboardRoute }) {
  const current = useCurrentTeam();
  const teams = useTeams();
  const team = current.data ?? teams.data?.[0];
  if (!team) return null;
  return (
    <ProjectsSection>
      <ProjectRows teamId={team.id} local route={route} />
      <NewProjectRow teamId={team.id} teamName={teamDisplayName(team)} local />
    </ProjectsSection>
  );
}

/** "Projects" over the current team's projects: one flat list, then the way to make one. */
function ProjectsSection({ children }: { children: ReactNode }) {
  return <SidebarGroup label='Projects'>{children}</SidebarGroup>;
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
  if (route.screen === 'team' || route.screen === 'team-settings')
    return <TeamSwitcher teamId={route.teamId} />;
  // Drafts is the personal space. Pages that are no place of their own
  // (Recents, Favorites, Shared with me, the trash) keep the team the sidebar's
  // projects belong to, as Home does, instead of flipping it on every visit.
  return <TeamSwitcher teamId={route.screen === 'drafts' ? null : undefined} />;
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
/** The selected team's projects; the personal space has Drafts and no projects. */
function RouteTeamProjects({ route }: { route: DashboardRoute }) {
  const { hosted } = useWorkspaceCatalog();
  if (route.screen === 'project' && hosted?.version === 2)
    return <ProjectRouteTeamProjects route={route} />;
  return (
    <CurrentTeamProjects
      route={route}
      teamId={
        route.screen === 'team' || route.screen === 'team-settings'
          ? route.teamId
          : undefined
      }
    />
  );
}
function ProjectRouteTeamProjects({
  route,
}: {
  route: Extract<DashboardRoute, { screen: 'project' }>;
}) {
  const query = useProjectRoute(route.projectId, route.linkId);
  return (
    <CurrentTeamProjects
      route={route}
      teamId={query.data?.project.teamId as TeamId | undefined}
    />
  );
}
function CurrentTeamProjects({
  route,
  teamId,
}: {
  route: DashboardRoute;
  teamId?: TeamId;
}) {
  const teams = useTeams();
  const current = useCurrentTeam();
  const team =
    (teamId ? teams.data?.find((entry) => entry.id === teamId) : null) ??
    current.data ??
    null;
  if (!team) return null;
  const hostedTeam = 'authority' in team && team.authority === 'hosted';
  const local = !hostedTeam;
  const canCreate = !hostedTeam || team.capabilities.canCreateChild;
  return (
    <ProjectsSection>
      <ProjectRows teamId={team.id} local={local} route={route} />
      {canCreate ? (
        <NewProjectRow
          teamId={team.id}
          teamName={teamDisplayName(team)}
          local={local}
        />
      ) : null}
    </ProjectsSection>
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
      {visible.length > 0 ? (
        <div className='contents' {...REPLAY_PRIVATE}>
          {visible.map((project) => (
            <SidebarNavRow
              key={project.id}
              icon={<Folder aria-hidden='true' size={16} strokeWidth={1.5} />}
              label={project.name}
              active={
                route.screen === 'project' && route.projectId === project.id
              }
              onClick={() =>
                local
                  ? selection.selectProject(teamId, project.id)
                  : navigate({ screen: 'project', projectId: project.id })
              }
            />
          ))}
        </div>
      ) : null}
    </>
  );
}

/** The create affordance lives WITH the list it extends, as its last row. */
function NewProjectRow(team: ProjectCreationTeam) {
  return (
    <CreateProjectAction {...team}>
      {(start) => (
        <SidebarNavRow
          icon={<Plus aria-hidden='true' size={16} strokeWidth={1.5} />}
          label='New project'
          onClick={start}
        />
      )}
    </CreateProjectAction>
  );
}
