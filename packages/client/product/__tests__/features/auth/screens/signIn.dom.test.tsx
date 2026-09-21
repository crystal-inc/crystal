import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SignInScreen } from '@/features/auth/sign-in/SignInScreen';
import { createFakeAuthServer } from '../_fakeAuthServer';
import { currentRoute, renderAuthScreen } from '../_renderAuthScreen';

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
    const server = createFakeAuthServer();
    server.addAccount('ada@crystal.test', 'correct horse battery');
    const { user, session } = renderAuthScreen(<SignInScreen />, server);

    await user.type(screen.getByLabelText('Email'), 'ada@crystal.test');
    await user.type(screen.getByLabelText('Password'), 'correct horse battery');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() =>
      expect(session.getSnapshot().status).toBe('authenticated'),
    );
    expect(server.isSignedIn()).toBe(true);
  });

  it('says the same thing for a wrong password and for an unknown address', async () => {
    const server = createFakeAuthServer();
    server.addAccount('ada@crystal.test', 'correct horse battery');
    const { user, session } = renderAuthScreen(<SignInScreen />, server);

    await user.type(screen.getByLabelText('Email'), 'ada@crystal.test');
    await user.type(screen.getByLabelText('Password'), 'wrong password here');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    const wrongPassword = (await screen.findByRole('alert')).textContent;

    await user.clear(screen.getByLabelText('Email'));
    await user.type(screen.getByLabelText('Email'), 'nobody@crystal.test');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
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

  it('offers no provider button when the server publishes none', async () => {
    const server = createFakeAuthServer({ providers: [] });
    renderAuthScreen(<SignInScreen />, server);

    await waitFor(() =>
      expect(server.received).toContain('GET /auth/providers'),
    );
    expect(screen.queryByRole('link', { name: /google/i })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('links each published provider to the start URL the server gave', async () => {
    renderAuthScreen(
      <SignInScreen />,
      createFakeAuthServer({ providers: [GOOGLE] }),
    );

    const link = await screen.findByRole('link', {
      name: 'Continue with Google',
    });
    expect(link.getAttribute('href')).toBe(GOOGLE.startUrl);
  });

  it('leads to account creation and password recovery', async () => {
    const { user } = renderAuthScreen(<SignInScreen />);

    await user.click(screen.getByRole('button', { name: 'Create an account' }));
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
