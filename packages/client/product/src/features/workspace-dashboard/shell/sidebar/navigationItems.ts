import {
  File,
  Folder,
  MessageCircle,
  Puzzle,
  RotateCw,
  type IconComponent,
} from '@repo/ui-kit/icons';
import type { Route } from '@/navigation/routes';

export interface NavigationItem {
  label: string;
  route: Route;
  icon: IconComponent;
  activeScreens: ReadonlySet<Route['screen']>;
}

export interface PlaceholderNavigationItem {
  label: string;
  icon: IconComponent;
}

export const PERSONAL_NAVIGATION_ITEMS: readonly NavigationItem[] = [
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

export const TEAM_NAVIGATION_ITEMS: readonly NavigationItem[] = [
  {
    label: 'Drafts',
    route: { screen: 'drafts' },
    icon: File,
    activeScreens: new Set(['drafts']),
  },
  // "All projects" opens the project collection. The AI history has its own
  // "Projects" heading for the projects that group chats; the two sit next to
  // each other in the sidebar, so they must not share a label.
  {
    label: 'All projects',
    route: { screen: 'projects' },
    icon: Folder,
    activeScreens: new Set(['projects', 'project']),
  },
];

export const PERSONAL_PLACEHOLDER_ITEMS: readonly PlaceholderNavigationItem[] =
  [{ label: 'Plugins', icon: Puzzle }];
