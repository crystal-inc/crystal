import { useCallback } from 'react';
import {
  useNavigation,
  useOptionalNavigation,
} from '@/navigation/RouterProvider';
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

type Navigation = ReturnType<typeof useNavigation>;

function openSettings(
  { route, navigate }: Navigation,
  section: SettingsSection,
): void {
  if (route.screen === 'settings' && route.section === section) return;
  const returnTo =
    route.screen === 'settings'
      ? route.returnTo
      : RETURNABLE_SCREENS.has(route.screen)
        ? (route as SettingsReturnRoute)
        : undefined;
  navigate({ screen: 'settings', section, returnTo });
}

/** Menu and keyboard entry points preserve the same route to return to. */
export function useOpenSettings(section: SettingsSection = 'profile') {
  const navigation = useNavigation();
  return useCallback(
    () => openSettings(navigation, section),
    [navigation, section],
  );
}

/**
 * The same, for a surface that may be rendered without a router (the agent chat on its own):
 * there it does nothing.
 */
export function useOpenSettingsIfRouted(section: SettingsSection = 'profile') {
  const navigation = useOptionalNavigation();
  return useCallback(() => {
    if (navigation) openSettings(navigation, section);
  }, [navigation, section]);
}
