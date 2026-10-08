import { useCallback } from 'react';
import { useNavigation } from '@/navigation/RouterProvider';

/** Menu and keyboard entry points preserve the same route to return to. */
export function useOpenSettings() {
  const { route, navigate } = useNavigation();
  return useCallback(() => {
    if (route.screen === 'settings' && route.section === 'profile') return;
    const returnTo =
      route.screen === 'settings'
        ? route.returnTo
        : route.screen === 'dashboard' ||
            route.screen === 'project' ||
            route.screen === 'editor'
          ? route
          : undefined;
    navigate({ screen: 'settings', section: 'profile', returnTo });
  }, [route, navigate]);
}
