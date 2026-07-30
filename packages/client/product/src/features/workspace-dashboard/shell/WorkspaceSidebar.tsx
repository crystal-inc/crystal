import type { MouseEvent } from 'react';
import {
  Braces,
  ChevronDown,
  File,
  Folder,
  MessageCircle,
  Plus,
  Puzzle,
  RotateCw,
  type IconComponent,
} from '@repo/ui-kit/icons';
import { useCurrentTeam } from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import { routeToPath, type Route } from '@/navigation/routes';
import { AppShell } from '@/shared/app-shell';

interface NavigationItem {
  label: string;
  route: Route;
  icon: IconComponent;
  activeScreens: ReadonlySet<Route['screen']>;
}

const PERSONAL_NAVIGATION_ITEMS: readonly NavigationItem[] = [
  {
    label: 'Recent',
    route: { screen: 'recent' },
    icon: RotateCw,
    activeScreens: new Set(['recent']),
  },
  {
    label: 'Agent',
    route: { screen: 'agent' },
    icon: MessageCircle,
    activeScreens: new Set(['agent']),
  },
];

const TEAM_NAVIGATION_ITEMS: readonly NavigationItem[] = [
  {
    label: 'Drafts',
    route: { screen: 'drafts' },
    icon: File,
    activeScreens: new Set(['drafts']),
  },
  {
    label: 'Projects',
    route: { screen: 'projects' },
    icon: Folder,
    activeScreens: new Set(['projects', 'project']),
  },
];

interface PlaceholderNavigationItem {
  label: string;
  icon: IconComponent;
}

const PERSONAL_PLACEHOLDER_ITEMS: readonly PlaceholderNavigationItem[] = [
  { label: 'Plugins', icon: Puzzle },
];

const TEAM_PLACEHOLDER_ITEMS: readonly PlaceholderNavigationItem[] = [
  { label: 'Sources', icon: Braces },
];

export function WorkspaceSidebar() {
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

  return (
    <div className='flex h-full min-h-0 flex-col'>
      <AppShell.LeftPanel.Titlebar />

      <div className='flex items-center gap-2 px-3 pb-3 pt-2'>
        <span
          aria-hidden='true'
          className='flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-label font-semibold text-primary-foreground'
        >
          D
        </span>
        <span className='flex min-w-0 items-center gap-0.5'>
          <span className='truncate text-section-label font-medium text-foreground'>
            Default
          </span>
          <ChevronDown
            aria-hidden='true'
            size={14}
            className='shrink-0 text-foreground-subtle'
          />
        </span>
      </div>

      <AppShell.Menu.Nav
        aria-label='Personal navigation'
        className='px-2'
      >
        {PERSONAL_NAVIGATION_ITEMS.map((item) => (
          <NavigationLink
            key={item.label}
            item={item}
            active={item.activeScreens.has(route.screen)}
            onClick={navigateTo(item.route)}
          />
        ))}
        {PERSONAL_PLACEHOLDER_ITEMS.map((item) => (
          <PlaceholderNavigationButton key={item.label} item={item} />
        ))}
      </AppShell.Menu.Nav>

      <div className='mt-4 px-3 pb-2 pt-1'>
        {currentTeam.isPending ? (
          <p
            role='status'
            className='text-section-label font-medium text-foreground-muted'
          >
            Loading team…
          </p>
        ) : currentTeam.isError || !teamName ? (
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
        ) : (
          <div className='group flex items-center'>
            <span className='flex min-w-0 items-center gap-0.5'>
              <span className='truncate text-section-label font-normal text-foreground'>
                {`${teamName}'s Team`}
              </span>
              <ChevronDown
                aria-hidden='true'
                size={14}
                className='shrink-0 text-foreground-subtle'
              />
            </span>
            <Plus
              aria-hidden='true'
              size={14}
              className='pointer-events-none ml-auto shrink-0 text-foreground-subtle opacity-0 transition-opacity group-hover:opacity-100'
            />
          </div>
        )}
      </div>

      <AppShell.Menu.Nav
        aria-label='Team navigation'
        className='px-2'
      >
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
    </div>
  );
}

interface NavigationLinkProps {
  item: NavigationItem;
  active: boolean;
  onClick(event: MouseEvent<HTMLAnchorElement>): void;
}

function NavigationLink({
  item,
  active,
  onClick,
}: NavigationLinkProps) {
  const Icon = item.icon;

  return (
    <AppShell.Menu.Link
      href={routeToPath(item.route)}
      current={active}
      onClick={onClick}
    >
      <Icon aria-hidden='true' strokeWidth={1.5} />
      <span>{item.label}</span>
    </AppShell.Menu.Link>
  );
}

function PlaceholderNavigationButton({
  item,
}: {
  item: PlaceholderNavigationItem;
}) {
  const Icon = item.icon;

  return (
    <AppShell.Menu.Button>
      <Icon aria-hidden='true' strokeWidth={1.5} />
      <span>{item.label}</span>
    </AppShell.Menu.Button>
  );
}
