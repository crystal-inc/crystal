import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
import { useNavigation } from '@/navigation/RouterProvider';
import { renderWithRouter } from '../_helpers/renderWithRouter';

function CurrentRoute() {
  const { route } = useNavigation();
  return <output aria-label='route'>{JSON.stringify(route)}</output>;
}

describe('RouterProvider', () => {
  afterEach(() => {
    cleanup();
    window.history.replaceState(null, '', '/');
  });

  it('reads a mailed link token from the address the page was opened on', () => {
    window.history.replaceState(null, '', '/auth/confirm?token=from-mail');

    renderWithRouter(<CurrentRoute />);

    expect(JSON.parse(screen.getByLabelText('route').textContent!)).toEqual({
      screen: 'confirm',
      token: 'from-mail',
    });
  });

  it('reads the query again when history moves back to a mailed link', () => {
    window.history.replaceState(null, '', '/auth/reset?token=first');
    window.history.pushState(null, '', '/auth/sign-in');
    renderWithRouter(<CurrentRoute />);

    act(() => {
      window.history.replaceState(null, '', '/auth/reset?token=second');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(JSON.parse(screen.getByLabelText('route').textContent!)).toEqual({
      screen: 'reset-password',
      token: 'second',
    });
  });
});
