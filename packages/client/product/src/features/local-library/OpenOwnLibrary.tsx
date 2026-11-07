import { useMountEffect } from '@repo/shared/react';
import { useOptionalNavigation } from '@/navigation/RouterProvider';

/**
 * Stands in for an address that names another account's library: it opens the signed-in account's
 * own Home, whose catalog is that account's primary library. Neither library is touched.
 */
export function OpenOwnLibrary() {
  const navigation = useOptionalNavigation();
  useMountEffect(() => {
    navigation?.navigate({ screen: 'dashboard' });
  });
  return null;
}
