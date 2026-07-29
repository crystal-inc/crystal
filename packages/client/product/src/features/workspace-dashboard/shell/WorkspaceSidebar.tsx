import type { MouseEvent } from 'react';
import {
  File,
  Folder,
  MessageCircle,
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

const NAVIGATION_ITEMS: readonly NavigationItem[] = [
  {
    label: 'Agent',
    route: { screen: 'agent' },
    icon: MessageCircle,
    activeScreens: new Set(['agent']),
  },
  {
    label: 'Recent',
    route: { screen: 'recent' },
    icon: RotateCw,
    activeScreens: new Set(['recent']),
  },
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

      <div className='px-3 py-2'>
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
          <p className='text-section-label font-medium text-foreground'>
            {`${teamName}'s Team`}
          </p>
        )}
      </div>

      <nav
        aria-label='Workspace navigation'
        className='flex flex-col gap-1 px-2'
      >
        {NAVIGATION_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = item.activeScreens.has(route.screen);

          return (
            <a
              key={item.label}
              href={routeToPath(item.route)}
              aria-current={active ? 'page' : undefined}
              onClick={navigateTo(item.route)}
              className='flex h-8 items-center gap-2 rounded-lg px-2 text-title text-foreground-secondary transition-colors hover:bg-app-control-hover hover:text-foreground'
            >
              <Icon aria-hidden='true' size={16} strokeWidth={1.5} />
              <span>{item.label}</span>
            </a>
          );
        })}
      </nav>
    </div>
  );
}
