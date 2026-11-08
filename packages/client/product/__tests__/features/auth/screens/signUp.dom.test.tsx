import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SignUpScreen } from '@/features/auth/sign-up/SignUpScreen';
import { createFakeAuthServer } from '../_fakeAuthServer';
import { currentRoute, renderAuthScreen } from '../_renderAuthScreen';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('SignUpScreen', () => {
  it('asks for no password: the owner of the mailbox sets it from the link', () => {
    renderAuthScreen(<SignUpScreen />);

    expect(screen.getByLabelText('Email')).toBeTruthy();
    expect(screen.getByLabelText('Full name')).toBeTruthy();
    expect(screen.queryByLabelText(/password/i)).toBeNull();
  });

  it('registers exactly an address and a name, then sends the visitor to their inbox', async () => {
    const server = createFakeAuthServer();
    const { user } = renderAuthScreen(<SignUpScreen />, server);

    await user.type(screen.getByLabelText('Full name'), 'Ada');
    await user.type(screen.getByLabelText('Email'), 'ada@crystal.test');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() =>
      expect(currentRoute()).toEqual({
        screen: 'check-inbox',
        email: 'ada@crystal.test',
        name: 'Ada',
      }),
    );
    expect(server.registrations).toEqual([
      { email: 'ada@crystal.test', displayName: 'Ada' },
    ]);
    expect(server.mailbox).toEqual([
      expect.objectContaining({ kind: 'confirm', email: 'ada@crystal.test' }),
    ]);
  });

  it('shows a taken address exactly as it shows a new one', async () => {
    const server = createFakeAuthServer();
    server.addAccount('ada@crystal.test', 'correct horse battery');
    const { user } = renderAuthScreen(<SignUpScreen />, server);

    await user.type(screen.getByLabelText('Full name'), 'Ada');
    await user.type(screen.getByLabelText('Email'), 'ada@crystal.test');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() =>
      expect(currentRoute()).toEqual({
        screen: 'check-inbox',
        email: 'ada@crystal.test',
        name: 'Ada',
      }),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('opens with the name and address check-inbox hands back through "Change it"', () => {
    renderAuthScreen(<SignUpScreen name='Ada' email='ada@crystal.test' />);

    expect(
      (screen.getByLabelText('Full name') as HTMLInputElement).value,
    ).toBe('Ada');
    expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe(
      'ada@crystal.test',
    );
  });

  it('keeps the visitor on the form when the input itself is refused', async () => {
    const server = createFakeAuthServer();
    const { user } = renderAuthScreen(<SignUpScreen />, server);

    await user.type(screen.getByLabelText('Full name'), 'Ada');
    // Valid to the browser's `type=email` check, refused by the server's stricter one.
    await user.type(screen.getByLabelText('Email'), 'ada@crystal');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Enter a valid email address.',
    );
    expect(currentRoute()).toEqual({ screen: 'dashboard' });
  });
});
