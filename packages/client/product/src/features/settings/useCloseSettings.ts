import { useCallback } from 'react';
import { useNavigation } from '@/navigation/RouterProvider';

/** Leaves Settings for the screen they were opened from, else for Home. */
export function useCloseSettings() {
  const { route, navigate } = useNavigation();
  const returnTo = route.screen === 'settings' ? route.returnTo : undefined;
  return useCallback(
    () => navigate(returnTo ?? { screen: 'dashboard' }),
    [navigate, returnTo],
  );
}
