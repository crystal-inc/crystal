import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WaitlistScreen } from '../../src/components/waitlist-screen';

const success = () =>
  new Response(JSON.stringify({ data: { status: 'subscribed' } }), {
    status: 201,
  });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('WaitlistScreen', () => {
  it('confirms existing subscribers without counting them as new signups', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ data: { status: 'subscribed' } }), {
            status: 200,
          }),
        ),
    );
    const track = vi.fn();
    vi.stubGlobal('umami', { track });
    const user = userEvent.setup();
    render(<WaitlistScreen />);
    await user.type(
      screen.getByLabelText('Email address'),
      'designer@example.com',
    );
    await user.click(screen.getByRole('button', { name: 'Join the waitlist' }));
    expect(
      await screen.findByRole('heading', { name: "You're on the list." }),
    ).toBeTruthy();
    expect(track).not.toHaveBeenCalledWith('waitlist_signup_success');
    expect(track).toHaveBeenCalledWith('waitlist_signup_existing');
  });

  it('is a standalone page with a form, a home destination and legal links', () => {
    render(<WaitlistScreen />);
    expect(screen.getByRole('main')).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Go back' }).getAttribute('href'),
    ).toBe('/');
    expect(
      screen.getByRole('link', { name: 'Privacy' }).getAttribute('href'),
    ).toBe('/privacy');
    expect(screen.getByLabelText('Email address').getAttribute('type')).toBe(
      'email',
    );
  });

  it.each([false, true])(
    'submits the email with optional newsletter consent %s and focuses confirmation',
    async (consent) => {
      const fetchMock = vi.fn().mockResolvedValue(success());
      const track = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      vi.stubGlobal('umami', { track });
      const user = userEvent.setup();
      render(<WaitlistScreen />);
      await user.type(
        screen.getByLabelText('Email address'),
        'designer@example.com',
      );
      const checkbox = screen.getByRole('checkbox');
      expect(checkbox).toHaveProperty('checked', false);
      if (consent) await user.click(checkbox);
      await user.click(
        screen.getByRole('button', { name: 'Join the waitlist' }),
      );
      const confirmation = await screen.findByRole('heading', {
        name: "You're on the list.",
      });
      expect(document.activeElement).toBe(confirmation);
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/waitlist',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            email: 'designer@example.com',
            newsletterConsent: consent,
          }),
        }),
      );
      expect(track).toHaveBeenCalledWith('waitlist_signup_success');
      expect(screen.queryByRole('form')).toBeNull();
    },
  );

  it('keeps entered data after an API error and allows retry', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: { message: 'Please try again shortly.' } }),
          { status: 503 },
        ),
      )
      .mockResolvedValueOnce(success());
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    render(<WaitlistScreen />);
    await user.type(
      screen.getByLabelText('Email address'),
      'designer@example.com',
    );
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Join the waitlist' }));
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'Please try again shortly.',
    );
    expect(screen.getByLabelText('Email address')).toHaveProperty(
      'value',
      'designer@example.com',
    );
    expect(screen.getByRole('checkbox')).toHaveProperty('checked', true);
    await user.click(screen.getByRole('button', { name: 'Join the waitlist' }));
    expect(
      await screen.findByRole('heading', { name: "You're on the list." }),
    ).toBeTruthy();
  });

  it('prevents duplicate submissions while waiting for the API', async () => {
    let complete: (value: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => {
      complete = resolve;
    });
    const fetchMock = vi.fn().mockReturnValue(pending);
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    render(<WaitlistScreen />);
    await user.type(
      screen.getByLabelText('Email address'),
      'designer@example.com',
    );
    const form = screen.getByRole('form');
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Joining…' })).toHaveProperty(
      'disabled',
      true,
    );
    complete(success());
    await screen.findByRole('heading', { name: "You're on the list." });
  });

  it('handles network failures and lets browser validation reject invalid email', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    render(<WaitlistScreen />);
    await user.type(screen.getByLabelText('Email address'), 'invalid');
    await user.click(screen.getByRole('button', { name: 'Join the waitlist' }));
    expect(fetchMock).not.toHaveBeenCalled();
    await user.clear(screen.getByLabelText('Email address'));
    await user.type(
      screen.getByLabelText('Email address'),
      'designer@example.com',
    );
    await user.click(screen.getByRole('button', { name: 'Join the waitlist' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'Something went wrong. Please try again.',
      ),
    );
  });
});
