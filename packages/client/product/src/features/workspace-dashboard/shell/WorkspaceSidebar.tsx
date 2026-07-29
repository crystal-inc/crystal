import type { MouseEvent } from 'react';
import {
  Braces,
  ChevronDown,
  File,
  Folder,
  MessageCircle,
  Puzzle,
  RotateCw,
  type IconComponent,
} from '@repo/ui-kit/icons';
import { useCurrentTeam } from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import { routeToPath, type Route } from '@/navigation/routes';
import { APP_SHELL_BAR_HEIGHT } from '@/shared/app-shell';
import { WorkspaceTitlebarControls } from './WorkspaceTitlebarControls';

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

interface DisabledNavigationItem {
  label: string;
  icon: IconComponent;
}

const PERSONAL_DISABLED_ITEMS: readonly DisabledNavigationItem[] = [
  { label: 'Plugins', icon: Puzzle },
];

const TEAM_DISABLED_ITEMS: readonly DisabledNavigationItem[] = [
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
      <div
        className='relative flex shrink-0 items-center'
        data-tauri-drag-region
        style={{ height: APP_SHELL_BAR_HEIGHT }}
      >
        <WorkspaceTitlebarControls position='absolute' />
      </div>

      <div className='flex items-center gap-2 px-3 pb-3 pt-2'>
        <span
          aria-hidden='true'
          className='flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-label font-semibold text-primary-foreground'
        >
          D
        </span>
        <span className='min-w-0 flex-1 truncate text-section-label font-medium text-foreground'>
          Default
        </span>
        <ChevronDown
          aria-hidden='true'
          size={14}
          className='shrink-0 text-foreground-subtle'
        />
      </div>

      <nav
        aria-label='Personal navigation'
        className='flex flex-col gap-1 px-2'
      >
        {PERSONAL_NAVIGATION_ITEMS.map((item) => (
          <NavigationLink
            key={item.label}
            item={item}
            active={item.activeScreens.has(route.screen)}
            onClick={navigateTo(item.route)}
          />
        ))}
        {PERSONAL_DISABLED_ITEMS.map((item) => (
          <DisabledNavigationLink key={item.label} item={item} />
        ))}
      </nav>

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
          <div className='flex items-center gap-2'>
            <span
              aria-hidden='true'
              className='text-title font-semibold text-warning'
            >
              #
            </span>
            <p className='min-w-0 flex-1 truncate text-section-label font-semibold text-foreground'>
              {`${teamName}'s Team`}
            </p>
            <ChevronDown
              aria-hidden='true'
              size={14}
              className='shrink-0 text-foreground-subtle'
            />
          </div>
        )}
      </div>

      <nav
        aria-label='Team navigation'
        className='flex flex-col gap-1 px-2'
      >
        {TEAM_NAVIGATION_ITEMS.map((item) => (
          <NavigationLink
            key={item.label}
            item={item}
            active={item.activeScreens.has(route.screen)}
            onClick={navigateTo(item.route)}
          />
        ))}
        {TEAM_DISABLED_ITEMS.map((item) => (
          <DisabledNavigationLink key={item.label} item={item} />
        ))}
      </nav>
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
    <a
      href={routeToPath(item.route)}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className='flex h-8 items-center gap-2 rounded-lg px-2 text-title text-foreground-secondary transition-colors hover:bg-app-control-hover hover:text-foreground aria-[current=page]:bg-app-control aria-[current=page]:font-medium aria-[current=page]:text-foreground'
    >
      <Icon aria-hidden='true' size={16} strokeWidth={1.5} />
      <span>{item.label}</span>
    </a>
  );
}

function DisabledNavigationLink({
  item,
}: {
  item: DisabledNavigationItem;
}) {
  const Icon = item.icon;

  return (
    <div
      aria-disabled='true'
      className='flex h-8 cursor-default items-center gap-2 rounded-lg px-2 text-title text-foreground-subtle'
    >
      <Icon aria-hidden='true' size={16} strokeWidth={1.5} />
      <span>{item.label}</span>
    </div>
  );
}
