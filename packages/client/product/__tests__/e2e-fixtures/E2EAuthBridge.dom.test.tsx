import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createBrowserAuthSession } from '@/features/auth/authSession';
import { createPasswordAuthApi } from '@/features/auth/api/passwordAuthApi';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { E2EAuthBridge } from '@/features/e2e-fixtures/E2EAuthBridge';
import { RouterProvider } from '@/navigation/RouterProvider';
import {
  BASE_URL,
  createFakeAuthServer,
} from '../features/auth/_fakeAuthServer';
import { createMemorySessionCarrier } from '../features/auth/_memorySessionCarrier';

const PASSWORD = 'correct horse battery';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

/**
 * The bridge over a real session and a real password API, both talking to a fake server that
 * classifies the caller as the native shell — the packaged app's carrier, whose refresh token the
 * host keeps (here in a one-variable "Keychain").
 */
async function renderNativeBridge() {
  const server = createFakeAuthServer({ origin: 'native' });
  server.addAccount('ada@example.com', PASSWORD);
  const keychain = createMemorySessionCarrier();
  const carrier = () => keychain.carrier;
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
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider>
        <AuthServicesProvider session={session} api={api}>
          {children}
        </AuthServicesProvider>
      </RouterProvider>
    </QueryClientProvider>
  );
  render(<E2EAuthBridge />, { wrapper });
  await session.bootstrap();
  return { server, keychain, user: userEvent.setup() };
}

function readStatus(): unknown {
  const status = screen.getByRole('textbox', { name: 'E2E auth status' });
  return JSON.parse((status as HTMLInputElement).value);
}

async function enterCredentials(
  user: ReturnType<typeof userEvent.setup>,
  credentials: unknown,
) {
  const input = screen.getByRole('textbox', {
    name: 'E2E account credentials',
  });
  await user.click(input);
  await user.paste(JSON.stringify(credentials));
  return input as HTMLInputElement;
}

describe('E2EAuthBridge', () => {
  it('publishes the committed product route after a history navigation', async () => {
    window.history.replaceState(null, '', '/drafts');
    await renderNativeBridge();
    expect(
      (
        screen.getByRole('textbox', {
          name: 'E2E committed route',
        }) as HTMLInputElement
      ).value,
    ).toBe('/drafts');
    act(() => {
      window.history.pushState(null, '', '/shared-with-me');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(
      (
        screen.getByRole('textbox', {
          name: 'E2E committed route',
        }) as HTMLInputElement
      ).value,
    ).toBe('/shared-with-me');
  });
  it('signs in through the product, which keeps the refresh token in the host', async () => {
    const { user, keychain } = await renderNativeBridge();
    expect(readStatus()).toEqual({ session: 'unauthenticated', request: null });

    const credentials = await enterCredentials(user, {
      email: 'ada@example.com',
      password: PASSWORD,
    });
    await user.click(
      screen.getByRole('button', { name: 'Sign in E2E account' }),
    );

    await waitFor(() =>
      expect(readStatus()).toEqual({
        session: 'authenticated',
        request: { id: 1, action: 'sign-in', state: 'succeeded' },
      }),
    );
    expect(keychain.stored()).not.toBeNull();
    // The password does not outlive the request in the document.
    expect(credentials.value).toBe('');
  });

  it('reports a refused sign-in as a failed request with the product error kind', async () => {
    const { user, keychain } = await renderNativeBridge();

    await enterCredentials(user, {
      email: 'ada@example.com',
      password: 'wrong password!',
    });
    await user.click(
      screen.getByRole('button', { name: 'Sign in E2E account' }),
    );

    await waitFor(() =>
      expect(readStatus()).toEqual({
        session: 'unauthenticated',
        request: {
          id: 1,
          action: 'sign-in',
          state: 'failed',
          error: 'invalid-credentials',
        },
      }),
    );
    expect(keychain.stored()).toBeNull();
  });

  it('refreshes the session from the kept token and signs out, forgetting it', async () => {
    const { user, keychain } = await renderNativeBridge();
    await enterCredentials(user, {
      email: 'ada@example.com',
      password: PASSWORD,
    });
    await user.click(
      screen.getByRole('button', { name: 'Sign in E2E account' }),
    );
    await waitFor(() =>
      expect(readStatus()).toMatchObject({ session: 'authenticated' }),
    );
    const signedInToken = keychain.stored();

    await user.click(
      screen.getByRole('button', { name: 'Refresh E2E session' }),
    );
    await waitFor(() =>
      expect(readStatus()).toEqual({
        session: 'authenticated',
        request: { id: 2, action: 'refresh', state: 'succeeded' },
      }),
    );
    // The refresh spent the kept token and kept the rotated one: the session came from the host.
    expect(keychain.stored()).not.toBeNull();
    expect(keychain.stored()).not.toBe(signedInToken);

    await user.click(
      screen.getByRole('button', { name: 'Sign out E2E account' }),
    );
    await waitFor(() =>
      expect(readStatus()).toEqual({
        session: 'unauthenticated',
        request: { id: 3, action: 'sign-out', state: 'succeeded' },
      }),
    );
    expect(keychain.stored()).toBeNull();
  });

  it('reports a refresh without a session as failed instead of throwing', async () => {
    const { user } = await renderNativeBridge();

    await user.click(
      screen.getByRole('button', { name: 'Refresh E2E session' }),
    );

    await waitFor(() =>
      expect(readStatus()).toMatchObject({
        session: 'unauthenticated',
        request: { id: 1, action: 'refresh', state: 'failed' },
      }),
    );
  });
});
