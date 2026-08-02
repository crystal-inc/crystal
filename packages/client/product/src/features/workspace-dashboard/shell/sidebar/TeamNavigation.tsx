import type { MouseEvent } from 'react';
import { Plus } from '@repo/ui-kit/icons';
import { useCurrentTeam } from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import type { Route } from '@/navigation/routes';
import { AppShell } from '@/shared/app-shell';
import { NavigationLink } from './NavigationLink';
import { PlaceholderNavigationButton } from './PlaceholderNavigationButton';
import {
  TEAM_NAVIGATION_ITEMS,
  TEAM_PLACEHOLDER_ITEMS,
} from './navigationItems';
import { AiHistoryPanel } from '../../ai-history/AiHistoryPanel';

export function TeamNavigation() {
  const { route, navigate } = useNavigation();
  const currentTeam = useCurrentTeam();
  const team = currentTeam.data;
  const teamName = team?.name;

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

  if (currentTeam.isPending) {
    return (
      <AppShell.Menu.Section>
        <div className='px-2 py-2'>
          <p
            role='status'
            className='text-section-label font-medium text-foreground-muted'
          >
            Loading team…
          </p>
        </div>
      </AppShell.Menu.Section>
    );
  }

  if (currentTeam.isError || !team || !teamName) {
    return (
      <AppShell.Menu.Section>
        <div className='px-2 py-2'>
          <div
            role='alert'
            className='flex items-center gap-2 text-section-label text-foreground-muted'
          >
            <span>Couldn’t load team.</span>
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
    <AppShell.Menu.Section>
      <AppShell.Menu.Disclosure.Root defaultExpanded>
        <AppShell.Menu.SectionHeader role='heading' aria-level={2}>
          <AppShell.Menu.Disclosure.Trigger>
            <span className='truncate text-section-label font-normal text-foreground'>
              {`${teamName}'s Team`}
            </span>
            <AppShell.Menu.Disclosure.Indicator />
            <Plus
              aria-hidden='true'
              size={14}
              className='pointer-events-none ml-auto shrink-0 text-foreground-subtle opacity-0 transition-opacity group-hover:opacity-100'
            />
          </AppShell.Menu.Disclosure.Trigger>
        </AppShell.Menu.SectionHeader>

        <AppShell.Menu.Disclosure.Content>
          <AppShell.Menu.Indent>
            <AppShell.Menu.Nav aria-label='Team navigation'>
              {TEAM_NAVIGATION_ITEMS.map((item) => (
                <NavigationLink
                  key={item.label}
                  item={item}
                  active={item.activeScreens.has(route.screen)}
                  onClick={navigateTo(item.route)}
                />
              ))}
              {TEAM_PLACEHOLDER_ITEMS.map((item) => (
                <PlaceholderNavigationButton key={item.label} item={item} />
              ))}
            </AppShell.Menu.Nav>
          </AppShell.Menu.Indent>
        </AppShell.Menu.Disclosure.Content>
      </AppShell.Menu.Disclosure.Root>

      {/* Team-scoped, but a sibling of the disclosure: collapsing the team
          section hides its navigation links, never the chat history. */}
      <AppShell.Menu.Indent>
        <AiHistoryPanel teamId={team.id} />
      </AppShell.Menu.Indent>
    </AppShell.Menu.Section>
  );
}
