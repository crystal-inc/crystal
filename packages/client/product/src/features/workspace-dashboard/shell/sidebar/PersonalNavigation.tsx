import type { MouseEvent } from 'react';
import { useNavigation } from '@/navigation/RouterProvider';
import type { Route } from '@/navigation/routes';
import { AppShell } from '@/shared/app-shell';
import { NavigationLink } from './NavigationLink';
import { PlaceholderNavigationButton } from './PlaceholderNavigationButton';
import {
  PERSONAL_NAVIGATION_ITEMS,
  PERSONAL_PLACEHOLDER_ITEMS,
} from './navigationItems';

export function PersonalNavigation() {
  const { route, navigate } = useNavigation();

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
    <AppShell.Menu.Nav aria-label='Personal navigation'>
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
  );
}
