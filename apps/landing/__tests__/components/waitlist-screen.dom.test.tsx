import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WaitlistScreen } from '../../src/components/waitlist-screen';

const emailAddress = 'designer@example.com';
const subscribed = (status = 201) =>
  new Response(JSON.stringify({ data: { status: 'subscribed' } }), { status });

async function expectConfirmation() {
  const heading = await screen.findByRole('heading', {
    name: "You're on the list.",
  });
  expect(document.activeElement).toBe(heading);
  expect(screen.queryByRole('form')).toBeNull();
}

function subscriptionRequest(newsletterConsent: boolean) {
  return expect.objectContaining({
    method: 'POST',
    body: JSON.stringify({ email: emailAddress, newsletterConsent }),
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('WaitlistScreen', () => {
  it('lets a new subscriber join on the standalone page with consent off by default', async () => {
    const fetchMock = vi.fn().mockResolvedValue(subscribed());
    const track = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('umami', { track });
    const user = userEvent.setup();
    render(<WaitlistScreen locale='en' />);

    expect(screen.getByRole('main')).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Go back' }).getAttribute('href'),
    ).toBe('/');
    expect(
      screen.getByRole('link', { name: 'Privacy' }).getAttribute('href'),
    ).toBe('/privacy');
    const email = screen.getByLabelText('Email address');
    expect(email.getAttribute('type')).toBe('email');
    expect(screen.getByRole('checkbox')).toHaveProperty('checked', false);
    await user.type(email, emailAddress);
    await user.click(screen.getByRole('button', { name: 'Join the waitlist' }));

    await expectConfirmation();
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      '/api/waitlist',
      subscriptionRequest(false),
    );
    expect(track).toHaveBeenCalledExactlyOnceWith('waitlist_signup_success');
  });

  it('keeps entered data and opted-in consent after a server error, then signs up on retry', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          { error: { message: 'Please try again shortly.' } },
          { status: 503 },
        ),
      )
      .mockResolvedValueOnce(subscribed());
    const track = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('umami', { track });
    const user = userEvent.setup();
    render(<WaitlistScreen locale='en' />);
    const email = screen.getByLabelText('Email address');
    const consent = screen.getByRole('checkbox');
    expect(consent).toHaveProperty('checked', false);
    await user.type(email, emailAddress);
    await user.click(consent);
    await user.click(screen.getByRole('button', { name: 'Join the waitlist' }));

    const error = await screen.findByRole('alert');
    expect(error.textContent).toBe('Please try again shortly.');
    expect(email.getAttribute('aria-describedby')).toBe(error.id);
    expect(email).toHaveProperty('value', emailAddress);
    expect(consent).toHaveProperty('checked', true);
    expect(track).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Join the waitlist' }));

    await expectConfirmation();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const attempt of [1, 2]) {
      expect(fetchMock).toHaveBeenNthCalledWith(
        attempt,
        '/api/waitlist',
        subscriptionRequest(true),
      );
    }
    expect(track).toHaveBeenCalledExactlyOnceWith('waitlist_signup_success');
  });

  it('prevents duplicate submissions while waiting for the API', async () => {
    let complete: (value: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => {
      complete = resolve;
    });
    const fetchMock = vi.fn().mockReturnValue(pending);
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    render(<WaitlistScreen locale='en' />);
    await user.type(screen.getByLabelText('Email address'), emailAddress);
    const form = screen.getByRole('form');
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Joining…' })).toHaveProperty(
      'disabled',
      true,
    );
    complete(subscribed());
    await expectConfirmation();
  });

  it('rejects invalid email, reports an offline attempt and confirms a returning subscriber on retry', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(subscribed(200));
    const track = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('umami', { track });
    const user = userEvent.setup();
    render(<WaitlistScreen locale='en' />);
    const email = screen.getByLabelText('Email address');
    const submit = screen.getByRole('button', { name: 'Join the waitlist' });
    await user.type(email, 'invalid');
    await user.click(submit);
    expect(fetchMock).not.toHaveBeenCalled();

    await user.clear(email);
    await user.type(email, emailAddress);
    await user.click(submit);
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(track).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Join the waitlist' }));
    await expectConfirmation();
    expect(track).toHaveBeenCalledExactlyOnceWith('waitlist_signup_existing');
  });
});
