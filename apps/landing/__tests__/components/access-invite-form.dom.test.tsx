import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessInviteForm } from '../../src/components/access-invite-form';

const token = 'a'.repeat(43);
const visible = vi.spyOn(document, 'visibilityState', 'get');
const fetchMock = vi.fn<typeof fetch>();

function reservation(millisecondsRemaining = 30 * 60 * 1000) {
  return Response.json({
    expiresAt: new Date(Date.now() + millisecondsRemaining).toISOString(),
  });
}

beforeEach(() => {
  visible.mockReturnValue('visible');
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState(null, '', `/invite#${token}`);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('AccessInviteForm', () => {
  it('does not reserve on server render or in a hidden preview', async () => {
    visible.mockReturnValue('hidden');
    fetchMock.mockResolvedValueOnce(reservation());
    expect(renderToString(<AccessInviteForm />)).toContain(
      'Crystal invitation',
    );
    render(<AccessInviteForm />);
    expect(fetchMock).not.toHaveBeenCalled();

    visible.mockReturnValue('visible');
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(await screen.findByLabelText('Email address')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      '/api/access-invites/reserve',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ token }),
      }),
    );
  });

  it('resumes the reservation after a refresh with no visible countdown', async () => {
    fetchMock.mockImplementation(async () => reservation(12 * 60 * 1000));
    const first = render(<AccessInviteForm />);
    expect(await screen.findByLabelText('Email address')).toBeTruthy();
    expect(screen.queryByText(/minutes? remaining/)).toBeNull();
    first.unmount();
    render(<AccessInviteForm />);
    expect(await screen.findByLabelText('Email address')).toBeTruthy();
    expect(screen.queryByText(/minutes? remaining/)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps the address after an invalid submission and confirms a corrected one', async () => {
    fetchMock
      .mockResolvedValueOnce(reservation())
      .mockResolvedValueOnce(
        Response.json({ error: 'INVALID_EMAIL' }, { status: 400 }),
      )
      .mockResolvedValueOnce(Response.json({ status: 'accepted' }));
    const user = userEvent.setup();
    render(<AccessInviteForm />);
    const input = await screen.findByLabelText('Email address');
    await user.type(input, 'designer@example.com');
    await user.click(screen.getByRole('button', { name: 'Get access' }));
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'Enter a valid email address.',
    );
    expect(input).toHaveProperty('value', 'designer@example.com');
    await user.clear(input);
    await user.type(input, 'other@example.com');
    await user.click(screen.getByRole('button', { name: 'Get access' }));
    const heading = await screen.findByRole('heading', {
      name: 'Check your email',
      description: 'other@example.com',
    });
    const card = heading.closest('[data-invite-confirmation]');
    expect(card?.contains(screen.getByText('other@example.com'))).toBe(true);
    expect(document.activeElement).toBe(heading);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('form')).toBeNull();
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/access-invites/redeem',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          token,
          email: 'other@example.com',
          locale: 'en',
        }),
      }),
    );
  });

  it('asks for a new link when the reservation expires', async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValueOnce(reservation(800));
    await act(async () => {
      render(<AccessInviteForm />);
    });
    expect(screen.getByLabelText('Email address')).toBeTruthy();
    act(() => vi.advanceTimersByTime(1000));
    expect(
      screen.getByText(/Ask the organizer for a new invitation/),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Email address')).toBeNull();
  });

  it('allows retrying a temporarily unavailable reservation', async () => {
    fetchMock
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(reservation());
    const user = userEvent.setup();
    render(<AccessInviteForm />);
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByLabelText('Email address')).toBeTruthy();
  });
});
