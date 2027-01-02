import { LoadingStatus } from '@/shared/components/LoadingStatus';
import { useNavigation as useRootNavigation } from '@/navigation/RouterProvider';
import { useProductCapability } from '@/features/product-access/useProductAccess';
import { LocalLibraryEntry } from '@/features/product-access/LocalLibraryEntry';
import { TeamSwitcher } from '@/features/teams/ui/TeamSwitcher';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { useTeamSelection } from '@/features/teams/queries/useTeamSelection';
import { useState } from 'react';
import { matchesShortcut } from '@repo/shared';
import { useKeyDown } from '@repo/shared/react';
import { isApplePlatform } from '@/shared/utils/keyboard';
import {
  Clock,
  Cloud,
  File,
  Folder,
  Group,
  Home,
  Search,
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
import { AccountMenu } from '@/features/auth/account-menu/AccountMenu';
import { FeedbackRow } from '@/features/feedback/ui/FeedbackRow';
import { WhatsNewRow } from '@/features/whats-new/ui/WhatsNewRow';
import {
  CreateProjectAction,
  type ProjectCreationTeam,
} from '../projects/create-project/CreateProjectAction';
import { useDefaultTeam } from '@/features/teams/queries/useDefaultTeam';
import { useTeams } from '@/features/teams/queries/useTeams';
import { teamDisplayName } from '@/features/teams/ui/teamLabels';
import {
  SIDEBAR_LIST_CLASS_NAME,
  SIDEBAR_QUIET_TEXT_CLASS_NAME,
  SIDEBAR_ROW_CLASS_NAME,
  SIDEBAR_SEARCH_ROW_CLASS_NAME,
  SIDEBAR_TRAILING_TEXT_CLASS_NAME,
} from '@/shared/app-shell/sidebar/rowStyles';
import { Sidebar } from '@/shared/app-shell/sidebar/Sidebar';
import { SidebarGroup } from '@/shared/app-shell/sidebar/SidebarGroup';
import { SidebarNotice } from '@/shared/app-shell/sidebar/SidebarNotice';
import { SidebarPlusButton } from '@/shared/app-shell/sidebar/SidebarPlusButton';
import { SidebarRow } from '@/shared/app-shell/sidebar/SidebarRow';
import { useSidebarPanel } from '@/shared/app-shell/sidebar/useSidebarPanel';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { cn } from '@repo/ui-kit/utils/cn';
import { DashboardSearch } from './DashboardSearch';
import { NewWorkspaceButton } from './NewWorkspaceButton';
import { useProjectRoute } from '../projects/queries/useProjectRoute';

/** The next run of rows, as far from the one before it as the Projects heading is from its own. */
const NEXT_ROWS_CLASS_NAME = cn(SIDEBAR_LIST_CLASS_NAME, 'mt-[15px]');

/**
 * Where the dashboard can go, on every one of its pages: its places, then Search and New file,
 * then the projects, and at the foot Feedback and the account, whose menu leads to Settings. It is
 * the editor's sidebar, with the same rows, and Home and the foot in the same spots, except that it
 * does not fold.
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
  const sidebar = useSidebarPanel({ open: true });

  return (
    <Sidebar
      id='dashboard-navigation'
      label='Dashboard navigation'
      resizeLabel='Resize sidebar'
      sidebar={sidebar}
      lead={
        <>
          <SidebarRow
            icon={Home}
            label='Home'
            active={current && route.screen === 'dashboard'}
            onClick={() => navigate({ screen: 'dashboard' })}
          />
          <SidebarRow
            icon={Clock}
            label='Recents'
            active={current && route.screen === 'recents'}
            onClick={() => navigate({ screen: 'recents' })}
          />
          <SidebarRow
            icon={File}
            label='Drafts'
            trailing={<DraftsCount />}
            active={current && route.screen === 'drafts'}
            onClick={selection.selectPersonalSpace}
          />
          {cloud ? (
            <SidebarRow
              icon={Group}
              label='Shared with me'
              active={current && route.screen === 'shared-with-me'}
              onClick={() => navigate({ screen: 'shared-with-me' })}
            />
          ) : null}
          {cloud ? (
            <LocalLibraryEntry />
          ) : full ? (
            <SidebarRow
              icon={Cloud}
              label='Cloud projects'
              onClick={() => rootNavigation.navigate({ screen: 'dashboard' })}
            />
          ) : null}
          <div className={NEXT_ROWS_CLASS_NAME}>
            <SearchRow />
            <NewWorkspaceButton route={route} appearance='sidebar' />
          </div>
          {/* Last, over the projects it chooses between. */}
          {cloud ? (
            <div className={NEXT_ROWS_CLASS_NAME}>
              <RouteTeamSwitcher route={route} />
            </div>
          ) : null}
        </>
      }
      footRows={
        <>
          <WhatsNewRow />
          <FeedbackRow />
        </>
      }
      foot={<AccountMenu appearance='sidebar' />}
    >
      {cloud ? (
        <RouteTeamProjects route={route} />
      ) : (
        <LocalProjects route={route} />
      )}
    </Sidebar>
  );
}

/**
 * Finds any file or project, from here or with ⌘K / Ctrl+K anywhere on the dashboard. It looks as
 * the editor's search does: one more row at rest, a field while it is pointed at.
 */
function SearchRow() {
  const [searching, setSearching] = useState(false);
  const selection = useTeamSelection();
  const apple = isApplePlatform;
  useKeyDown((event) => {
    if (!matchesShortcut(event, { key: 'k', modifiers: ['ctrl'] })) return;
    event.preventDefault();
    setSearching(true);
  });
  return (
    <>
      <SidebarRow
        icon={Search}
        label='Search'
        shortcut={apple ? '⌘K' : 'Ctrl K'}
        className={SIDEBAR_SEARCH_ROW_CLASS_NAME}
        aria-label='Search files and projects'
        aria-keyshortcuts={apple ? 'Meta+K' : 'Control+K'}
        onClick={() => setSearching(true)}
      />
      {searching ? (
        <DashboardSearch
          onClose={() => setSearching(false)}
          onOpenLocalProject={(teamId, projectId) =>
            selection.selectProject(teamId, projectId)
          }
        />
      ) : null}
    </>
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
    <span className={SIDEBAR_TRAILING_TEXT_CLASS_NAME}>{count}</span>
  ) : null;
}

function LocalProjects({ route }: { route: DashboardRoute }) {
  const { team } = useDefaultTeam();
  if (!team) return null;
  return (
    <SidebarGroup
      label='Projects'
      action={
        <NewProjectButton
          teamId={team.id}
          teamName={teamDisplayName(team)}
          local
        />
      }
    >
      <ProjectRows teamId={team.id} local route={route} />
    </SidebarGroup>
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
  if (route.screen === 'team' || route.screen === 'team-settings')
    return <TeamSwitcher teamId={route.teamId} />;
  // Drafts is the personal space. Pages that are no place of their own
  // (Recents, Shared with me) keep the team the sidebar's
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
    <SidebarGroup
      label='Projects'
      action={
        canCreate ? (
          <NewProjectButton
            teamId={team.id}
            teamName={teamDisplayName(team)}
            local={local}
          />
        ) : null
      }
    >
      <ProjectRows teamId={team.id} local={local} route={route} />
    </SidebarGroup>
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
        <LoadingStatus label='Loading projects' />
      ) : projects.isError ? (
        <SidebarNotice role='alert'>
          Projects could not load.{' '}
          <button
            type='button'
            className='underline'
            onClick={() => void projects.refetch()}
          >
            Retry
          </button>
        </SidebarNotice>
      ) : visible.length === 0 ? (
        <p
          className={cn(
            'px-[var(--sidebar-row-inset)] py-[5px]',
            SIDEBAR_QUIET_TEXT_CLASS_NAME,
          )}
        >
          No projects yet
        </p>
      ) : null}
      {visible.map((project) => {
        const active =
          route.screen === 'project' && route.projectId === project.id;
        return (
          <button
            key={project.id}
            type='button'
            aria-current={active ? 'page' : undefined}
            className={SIDEBAR_ROW_CLASS_NAME}
            onClick={() =>
              local
                ? selection.selectProject(teamId, project.id)
                : navigate({ screen: 'project', projectId: project.id })
            }
          >
            <Folder
              aria-hidden='true'
              size={16}
              strokeWidth={1.5}
              className='shrink-0'
            />
            <OverflowFadeText
              title={project.name}
              tooltipPlacement='right'
              className='min-w-0 flex-1'
              {...REPLAY_PRIVATE}
            >
              {project.name}
            </OverflowFadeText>
          </button>
        );
      })}
    </>
  );
}

function NewProjectButton(team: ProjectCreationTeam) {
  return (
    <CreateProjectAction {...team}>
      {(start) => <SidebarPlusButton label='New project' onClick={start} />}
    </CreateProjectAction>
  );
}
