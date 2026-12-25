import type { ReactElement, ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createBrowserAuthSession } from '@/features/auth/authSession';
import { createPasswordAuthApi } from '@/features/auth/api/passwordAuthApi';
import { AuthDraftProvider } from '@/features/auth/core/authDraft';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { RouterProvider, useNavigation } from '@/navigation/RouterProvider';
import type { SessionCarrier } from '@/platform';
import { BASE_URL, createFakeAuthServer } from './_fakeAuthServer';

/**
 * Publishes the router's current route, so a test reads where a screen SENT the visitor as state
 * (including in-memory fields such as `check-inbox`'s address) instead of spying on `navigate`.
 */
function CurrentRoute() {
  const { route } = useNavigation();
  // Not `<output>`: its implicit `status` role would collide with the screens' own.
  return <pre aria-label='Current route'>{JSON.stringify(route)}</pre>;
}

export function currentRoute(): unknown {
  return JSON.parse(
    screen.getByLabelText('Current route').textContent ?? 'null',
  );
}

/**
 * Renders one auth screen over a real `BrowserAuthSession` and a real `PasswordAuthApi`, both
 * talking to the fake server through `fetch`: the one I/O boundary the feature has.
 */
export function renderAuthScreen(
  ui: ReactElement,
  server = createFakeAuthServer(),
  sessionCarrier?: SessionCarrier,
) {
  const carrier = sessionCarrier ? () => sessionCarrier : undefined;
  const session = createBrowserAuthSession({
    baseUrl: BASE_URL,
    fetch: server.fetch,
    sessionCarrier: carrier,
  });
  const api = createPasswordAuthApi({
    baseUrl: BASE_URL,
    fetch: server.fetch,
    sessionCarrier: carrier,
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <RouterProvider>
      <QueryClientProvider client={queryClient}>
        <AuthServicesProvider session={session} api={api}>
          <AuthDraftProvider>{children}</AuthDraftProvider>
          <CurrentRoute />
        </AuthServicesProvider>
      </QueryClientProvider>
    </RouterProvider>
  );
  const user = userEvent.setup();
  render(ui, { wrapper });
  return { user, server, session };
}
