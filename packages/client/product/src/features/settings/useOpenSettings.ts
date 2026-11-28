import { useCallback } from 'react';
import { useNavigation } from '@/navigation/RouterProvider';
import type { SettingsReturnRoute, SettingsSection } from '@/navigation/routes';

/** Every screen Settings can return to — and whose library and catalog it keeps meanwhile. */
const RETURNABLE_SCREENS: ReadonlySet<string> = new Set<
  SettingsReturnRoute['screen']
>([
  'dashboard',
  'project',
  'editor',
  'team',
  'team-settings',
  'drafts',
  'recents',
  'shared-with-me',
  'favorites',
  'resource-trash',
]);

/** Menu and keyboard entry points preserve the same route to return to. */
export function useOpenSettings(section: SettingsSection = 'profile') {
  const { route, navigate } = useNavigation();
  return useCallback(() => {
    if (route.screen === 'settings' && route.section === section) return;
    const returnTo =
      route.screen === 'settings'
        ? route.returnTo
        : RETURNABLE_SCREENS.has(route.screen)
          ? (route as SettingsReturnRoute)
          : undefined;
    navigate({ screen: 'settings', section, returnTo });
  }, [route, navigate, section]);
}
