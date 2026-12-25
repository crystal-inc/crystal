import { cleanup, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MacDownloadLink } from '../../src/components/mac-download-link';
import { WaitlistForm } from '../../src/components/waitlist-form';
import { WaitlistLink } from '../../src/components/waitlist-link';

const answer = vi.fn<() => Promise<Response>>();
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  answer.mockReset();
  fetchMock.mockImplementation(async (url) =>
    url === '/api/waitlist' ? answer() : new Response(null),
  );
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const sent = (path: string) =>
  fetchMock.mock.calls
    .filter(([url]) => url === path)
    .map(([, options]) => JSON.parse(String(options?.body)));

async function submit(email: string) {
  const user = userEvent.setup();
  const field = screen.getByLabelText('Email address');
  await user.clear(field);
  await user.type(field, email);
  await user.click(screen.getByRole('button', { name: 'Join the waitlist' }));
}

it('joins with the processor and the page view it happened in', async () => {
  vi.stubGlobal('navigator', {
    userAgentData: {
      platform: 'Windows',
      getHighEntropyValues: async () => ({
        architecture: 'arm',
        bitness: '64',
      }),
    },
  });
  answer.mockResolvedValue(Response.json({ status: 'joined' }));
  render(<WaitlistForm />);
  await submit('ola@studio.com');

  const status = await screen.findByRole('status');
  expect(status.textContent).toContain('You’re on the list.');
  expect(status.textContent).toContain(
    'We’ll email ola@studio.com when it’s ready.',
  );
  expect(document.activeElement).toBe(status);
  expect(screen.queryByRole('button')).toBeNull();
  const [view] = sent('/api/download-events');
  expect(view).toMatchObject({
    event: 'download_page_viewed',
    view: 'waitlist',
  });
  expect(sent('/api/waitlist')).toEqual([
    {
      email: 'ola@studio.com',
      arch: 'arm64',
      pageId: view.pageId,
      attribution: {},
      locale: 'en',
      optOut: false,
    },
  ]);
});

it('keeps the email out of the address before the page is ready', () => {
  document.body.innerHTML = renderToString(<WaitlistForm />);
  const form = document.querySelector('form')!;
  expect(form.method).toBe('post');
  expect(form.querySelector('button')!.disabled).toBe(true);
  document.body.innerHTML = '';
});

it('leaves out a 32-bit processor', async () => {
  vi.stubGlobal('navigator', {
    userAgentData: {
      platform: 'Windows',
      getHighEntropyValues: async () => ({
        architecture: 'x86',
        bitness: '32',
      }),
    },
  });
  answer.mockResolvedValue(Response.json({ status: 'joined' }));
  render(<WaitlistForm />);
  await submit('ola@studio.com');
  await screen.findByRole('status');
  expect(sent('/api/waitlist')[0]).not.toHaveProperty('arch');
});

it('still joins where the browser hides the processor', async () => {
  answer.mockResolvedValue(Response.json({ status: 'joined' }));
  render(<WaitlistForm />);
  await submit('ola@studio.com');
  await screen.findByRole('status');
  expect(sent('/api/waitlist')[0]).not.toHaveProperty('arch');
});

it('sends one request for a double submit', async () => {
  let finish = (_: Response) => {};
  answer.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  render(<WaitlistForm />);
  await submit('ola@studio.com');
  const form = screen.getByLabelText('Email address').closest('form')!;
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  finish(Response.json({ status: 'joined' }));
  await screen.findByRole('status');
  expect(sent('/api/waitlist')).toHaveLength(1);
});

it.each([
  [
    () =>
      Promise.resolve(
        Response.json({ error: 'INVALID_EMAIL' }, { status: 400 }),
      ),
    'Enter a valid email address.',
  ],
  [
    () =>
      Promise.resolve(
        Response.json({ error: 'WAITLIST_UNAVAILABLE' }, { status: 503 }),
      ),
    'We couldn’t add you to the waitlist. Please try again in a moment.',
  ],
  [
    () => Promise.resolve(new Response('<html>')),
    'We couldn’t add you to the waitlist. Please try again in a moment.',
  ],
  [
    () => Promise.reject(new Error('offline')),
    'We couldn’t add you to the waitlist. Please try again in a moment.',
  ],
])(
  'keeps the email after a failure and can try again',
  async (fail, message) => {
    answer.mockImplementationOnce(fail);
    answer.mockResolvedValue(Response.json({ status: 'joined' }));
    render(<WaitlistForm />);
    await submit('ola@studio.com');
    expect((await screen.findByRole('alert')).textContent).toBe(message);
    expect(screen.getByLabelText('Email address')).toHaveProperty(
      'value',
      'ola@studio.com',
    );
    await submit('ola@studio.com');
    expect(await screen.findByRole('status')).toBeTruthy();
  },
);

it('asks for a valid email before sending anything', async () => {
  render(<WaitlistForm />);
  await submit('ola');
  expect(screen.getByRole('alert').textContent).toBe(
    'Enter a valid email address.',
  );
  expect(document.activeElement).toBe(screen.getByLabelText('Email address'));
  expect(sent('/api/waitlist')).toHaveLength(0);
});

it('keeps an invitation’s receipt between the two views', () => {
  const receipt = 'a'.repeat(64);
  window.history.replaceState(null, '', `/download#${receipt}`);
  render(
    <>
      <MacDownloadLink />
      <WaitlistLink placement='download-page' />
    </>,
  );
  expect(
    screen.getAllByRole('link').map((link) => link.getAttribute('href')),
  ).toEqual([
    `/download?for=mac#${receipt}`,
    `/download?for=waitlist#${receipt}`,
  ]);
});

it('counts a click to the waitlist by its place', async () => {
  render(<WaitlistLink placement='download-section' />);
  await userEvent.click(
    screen.getByRole('link', { name: 'Join the waitlist' }),
  );
  expect(sent('/api/click-events')).toEqual([
    expect.objectContaining({
      event: 'waitlist_link_clicked',
      placement: 'download-section',
    }),
  ]);
});
