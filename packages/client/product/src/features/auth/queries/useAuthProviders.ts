import { useQuery } from '@tanstack/react-query';
import type { BrowserAuthProvider } from '../authSession';
import { useAuthServices } from '../core/authServices';

const NO_PROVIDERS: readonly BrowserAuthProvider[] = Object.freeze([]);

/**
 * The sign-in providers the SERVER publishes to a visitor without a session. The product never
 * names one itself, so an unconfigured provider simply has no button.
 *
 * A failed or malformed answer reads as "no providers" rather than as an error: the password form
 * next to the buttons still works, and telling a visitor that a list they never asked for could
 * not be loaded only gives them something to worry about.
 */
export function useAuthProviders(): readonly BrowserAuthProvider[] {
  const { api } = useAuthServices();
  const query = useQuery({
    queryKey: ['auth', 'providers'],
    queryFn: async () => {
      const result = await api.listProviders();
      return result.ok ? result.providers : NO_PROVIDERS;
    },
    // The list is server configuration: it does not change while a sign-in page is open.
    staleTime: Infinity,
    retry: false,
  });
  return query.data ?? NO_PROVIDERS;
}
