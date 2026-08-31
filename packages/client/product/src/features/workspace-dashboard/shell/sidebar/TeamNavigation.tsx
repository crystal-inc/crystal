import type { MouseEvent } from 'react';
import type { TeamId } from '@repo/workspace';
import {
  useCurrentTeam,
  useDraftWorkspaces,
} from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import type { Route } from '@/navigation/routes';
import { AppShell } from '@/shared/app-shell';
import { NavigationLink } from './NavigationLink';
import { TEAM_NAVIGATION_ITEMS } from './navigationItems';
import { AiHistoryPanel } from '../../ai-history/AiHistoryPanel';

// The team still scopes these links and the chat history, so the query stays
// and this file keeps its name. What the team no longer does is appear: the
// product has no collaboration, so a heading naming one would promise a concept
// that is not there. Restoring it later is adding a header back, not rebuilding
// this component.
export function TeamNavigation() {
  const currentTeam = useCurrentTeam();
  const team = currentTeam.data;

  if (currentTeam.isPending) {
    return (
      <AppShell.Menu.Section>
        <div className='px-2 py-2'>
          <p
            role='status'
            className='text-section-label font-medium text-foreground-muted'
          >
            Loading…
          </p>
        </div>
      </AppShell.Menu.Section>
    );
  }

  if (currentTeam.isError || !team) {
    return (
      <AppShell.Menu.Section>
        <div className='px-2 py-2'>
          <div
            role='alert'
            className='flex items-center gap-2 text-section-label text-foreground-muted'
          >
            <span>Couldn’t load navigation.</span>
            <button
              type='button'
              onClick={() => void currentTeam.refetch()}
              className='font-medium text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
            >
              Try again
            </button>
          </div>
        </div>
      </AppShell.Menu.Section>
    );
  }

  return (
    <>
      {/* No section wrapper: these links continue the personal list as one flat
          run. The history below brings its own spacing. */}
      <TeamCollectionNavigation teamId={team.id} />

      <AiHistoryPanel teamId={team.id} />
    </>
  );
}

function TeamCollectionNavigation({ teamId }: { teamId: TeamId }) {
  const { route, navigate } = useNavigation();
  const drafts = useDraftWorkspaces(teamId);
  const visibleItems = TEAM_NAVIGATION_ITEMS.filter(
    (item) =>
      item.route.screen !== 'drafts' || (drafts.data?.length ?? 0) > 0,
  );
  const navigateTo =
    (nextRoute: Route) => (event: MouseEvent<HTMLAnchorElement>) => {
      if (
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      event.preventDefault();
      navigate(nextRoute);
    };

  return (
    <AppShell.Menu.Nav aria-label='Collections navigation'>
      {visibleItems.map((item) => (
        <NavigationLink
          key={item.label}
          item={item}
          active={item.activeScreens.has(route.screen)}
          onClick={navigateTo(item.route)}
        />
      ))}
    </AppShell.Menu.Nav>
  );
}
