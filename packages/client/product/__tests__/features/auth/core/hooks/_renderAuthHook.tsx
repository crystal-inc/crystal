import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import { createBrowserAuthSession } from '@/features/auth/authSession';
import { createPasswordAuthApi } from '@/features/auth/api/passwordAuthApi';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { useSession } from '@/features/auth/core/hooks/useSession';
import { useAuthActions } from '@/features/auth/mutations/useAuthActions';
import type { SessionCarrier } from '@/platform';
import { BASE_URL, createFakeAuthServer } from '../../_fakeAuthServer';

/**
 * Renders the two auth hooks together over one real `BrowserAuthSession` and one real
 * `PasswordAuthApi`, both talking to the fake server — so an action's effect is read back
 * through `useSession`, exactly as a screen would see it.
 */
export function renderAuthHooks(
  server = createFakeAuthServer(),
  fetch: typeof server.fetch = server.fetch,
  sessionCarrier?: SessionCarrier,
) {
  const carrier = sessionCarrier ? () => sessionCarrier : undefined;
  const session = createBrowserAuthSession({
    baseUrl: BASE_URL,
    fetch,
    sessionCarrier: carrier,
  });
  const api = createPasswordAuthApi({
    baseUrl: BASE_URL,
    fetch,
    sessionCarrier: carrier,
  });
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <AuthServicesProvider session={session} api={api}>
        {children}
      </AuthServicesProvider>
    </QueryClientProvider>
  );
  const hook = renderHook(
    () => ({ session: useSession(), actions: useAuthActions() }),
    { wrapper },
  );
  return { server, session, queryClient, hook };
}
