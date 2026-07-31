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

export function TeamNavigation() {
  const { route, navigate } = useNavigation();
  const currentTeam = useCurrentTeam();
  const teamName = currentTeam.data?.name;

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
      <div className='mt-4 pb-2 pl-4 pr-3 pt-1'>
        <p
          role='status'
          className='text-section-label font-medium text-foreground-muted'
        >
          Loading team…
        </p>
      </div>
    );
  }

  if (currentTeam.isError || !teamName) {
    return (
      <div className='mt-4 pb-2 pl-4 pr-3 pt-1'>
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
    );
  }

  return (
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
        <AppShell.Menu.Nav aria-label='Team navigation' className='ml-2'>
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
      </AppShell.Menu.Disclosure.Content>
    </AppShell.Menu.Disclosure.Root>
  );
}
