import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SignInScreen } from '@/features/auth/sign-in/SignInScreen';
import { env } from '@/env';
import { createFakeAuthServer } from '../_fakeAuthServer';
import { currentRoute, renderAuthScreen } from '../_renderAuthScreen';
import { createMemorySessionCarrier } from '../_memorySessionCarrier';

const GOOGLE = {
  provider: 'google',
  displayName: 'Google',
  startUrl: 'https://api.test/auth/oidc/google/start',
};

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('SignInScreen', () => {
  it('signs a known account in through the one session path', async () => {
    const server = createFakeAuthServer({ providers: [] });
    server.addAccount('ada@crystal.test', 'correct horse battery');
    const { user, session } = renderAuthScreen(<SignInScreen />, server);

    await waitFor(() =>
      expect(server.received).toContain('GET /auth/providers'),
    );
    expect(screen.queryByRole('link', { name: /google/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /google/i })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();

    await user.type(screen.getByLabelText('Email'), 'ada@crystal.test');
    await user.type(screen.getByLabelText('Password'), 'correct horse battery');
    await user.click(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() =>
      expect(session.getSnapshot().status).toBe('authenticated'),
    );
    expect(server.isSignedIn()).toBe(true);
  });

  it('links the Terms and the Privacy Policy it asks the reader to agree to', () => {
    renderAuthScreen(<SignInScreen />, createFakeAuthServer());

    expect(
      screen.getByRole('link', { name: 'Terms' }).getAttribute('href'),
    ).toBe('https://crystal.design/terms');
    expect(
      screen.getByRole('link', { name: 'Privacy Policy' }).getAttribute('href'),
    ).toBe('https://crystal.design/privacy');
  });

  it('says the same thing for a wrong password and for an unknown address', async () => {
    const server = createFakeAuthServer();
    server.addAccount('ada@crystal.test', 'correct horse battery');
    const { user, session } = renderAuthScreen(<SignInScreen />, server);

    await user.type(screen.getByLabelText('Email'), 'ada@crystal.test');
    await user.type(screen.getByLabelText('Password'), 'wrong password here');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    const wrongPassword = (await screen.findByRole('alert')).textContent;

    await user.clear(screen.getByLabelText('Email'));
    await user.type(screen.getByLabelText('Email'), 'nobody@crystal.test');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    await waitFor(() =>
      expect(
        server.received.filter((request) => request.endsWith('/sign-in')),
      ).toHaveLength(2),
    );

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(wrongPassword),
    );
    expect(session.getSnapshot().status).not.toBe('authenticated');
  });

  it('starts a published provider on the API and returns to the app', async () => {
    renderAuthScreen(
      <SignInScreen />,
      createFakeAuthServer({
        providers: [{ ...GOOGLE, startUrl: '/auth/oidc/google/start' }],
      }),
    );

    const link = await screen.findByRole('link', {
      name: 'Continue with Google',
    });
    const destination = new URL(link.getAttribute('href') ?? '');
    expect(destination.origin).toBe(new URL(env.VITE_API_URL).origin);
    expect(destination.pathname).toBe('/auth/oidc/google/start');
    expect(destination.searchParams.get('returnTo')).toBe(
      window.location.origin,
    );
  });

  describe('where the host runs the provider in the system browser', () => {
    function packagedApp() {
      const server = createFakeAuthServer({
        origin: 'native',
        providers: [GOOGLE],
      });
      server.addAccount('ada@crystal.test', 'correct horse battery');
      const keychain = createMemorySessionCarrier();
      return {
        keychain,
        ...renderAuthScreen(<SignInScreen />, server, keychain.carrier),
      };
    }

    it('signs in with the provider and keeps the session in the host', async () => {
      const { server, keychain, user, session } = packagedApp();
      keychain.useBrowser(async (startUrl) => ({
        code: server.completeProviderSignIn(startUrl, 'ada@crystal.test'),
      }));

      await user.click(
        await screen.findByRole('button', { name: 'Continue with Google' }),
      );

      await waitFor(() =>
        expect(session.getSnapshot().status).toBe('authenticated'),
      );
      expect(
        screen.queryByRole('link', { name: 'Continue with Google' }),
      ).toBeNull();
      expect(keychain.stored()).not.toBeNull();
    });

    it('says so when the browser never brings the sign-in back', async () => {
      const { user, session } = packagedApp();

      await user.click(
        await screen.findByRole('button', { name: 'Continue with Google' }),
      );

      expect((await screen.findByRole('alert')).textContent).toBe(
        'Sign-in was not finished in the browser. Try again.',
      );
      expect(session.getSnapshot().status).not.toBe('authenticated');
    });
  });

  it('leads to account creation and password recovery', async () => {
    const { user } = renderAuthScreen(<SignInScreen />);

    await user.click(screen.getByRole('button', { name: 'Sign up' }));
    expect(currentRoute()).toEqual({ screen: 'sign-up' });

    await user.click(screen.getByRole('button', { name: 'Forgot password?' }));
    expect(currentRoute()).toEqual({ screen: 'forgot-password' });
  });

  it('confirms a changed password when the reset screen sent the visitor here', () => {
    renderAuthScreen(<SignInScreen notice='password-changed' />);

    expect(screen.getByRole('status').textContent).toMatch(
      /password (was )?changed/i,
    );
  });
});
