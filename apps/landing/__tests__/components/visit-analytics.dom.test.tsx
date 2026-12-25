import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DownloadLink } from '../../src/components/download-link';
import { PageViewAnalytics } from '../../src/components/page-view-analytics';
import { UmamiAnalytics } from '../../src/components/umami-analytics';
import { useDownloadEvents } from '../../src/components/use-download-events';
import { VisitAttributionProvider } from '../../src/components/visit-attribution';

vi.mock('next/navigation', () => ({
  usePathname: () => window.location.pathname,
}));
vi.mock('next/script', () => ({
  default: ({
    src,
    'data-before-send': filter,
  }: {
    src: string;
    'data-before-send': string;
  }) => <span data-testid='tracker' data-src={src} data-filter={filter} />,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.history.replaceState(null, '', '/');
});

function Installer() {
  const recordClick = useDownloadEvents();
  return <button onClick={() => recordClick('aarch64')}>Install</button>;
}

function Visit({ download = false }) {
  return (
    <VisitAttributionProvider>
      {download ? (
        <Installer />
      ) : (
        <DownloadLink placement='hero'>Download</DownloadLink>
      )}
      <PageViewAnalytics />
      <UmamiAnalytics />
    </VisitAttributionProvider>
  );
}

it('keeps the original campaign on navigation, download view and installer click', () => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null));
  vi.stubGlobal('fetch', send);
  window.history.replaceState(
    null,
    '',
    '/?utm_source=newsletter&utm_campaign=launch&email=private',
  );
  const screen = render(<Visit />);
  const href = screen.getByRole('link').getAttribute('href');
  expect(href).toBe('/download');
  window.history.pushState(null, '', href);
  screen.rerender(<Visit download />);
  screen.getByRole('button').click();

  const events = send.mock.calls.map(([, options]) =>
    JSON.parse(String(options?.body)),
  );
  expect(events.map((event) => event.path ?? event.event).sort()).toEqual([
    '/',
    '/download',
    'download_clicked',
    'download_page_viewed',
  ]);
  for (const event of events) {
    expect(event.attribution).toEqual({
      utmSource: 'newsletter',
      utmCampaign: 'launch',
    });
  }
});

it.each([{ globalPrivacyControl: true }, { doNotTrack: '1' }])(
  'honors %o before loading Umami or sending events',
  (signal) => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubGlobal('navigator', signal);
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null));
    vi.stubGlobal('fetch', send);
    const screen = render(<Visit download />);
    screen.getByRole('button').click();
    expect(screen.queryByTestId('tracker')).toBeNull();
    expect(send).not.toHaveBeenCalled();
  },
);

it('allows just receipt verification for a download with GPC', () => {
  vi.stubGlobal('navigator', { globalPrivacyControl: true });
  const receipt = 'x'.repeat(64);
  window.history.replaceState(
    null,
    '',
    '/download?utm_source=twitter#' + receipt,
  );
  const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null));
  vi.stubGlobal('fetch', send);
  const screen = render(<Visit download />);
  screen.getByRole('button').click();
  expect(send).toHaveBeenCalledTimes(1);
  const event = JSON.parse(String(send.mock.calls[0]?.[1]?.body));
  expect(event).toMatchObject({ receipt, optOut: true });
  expect(event).not.toHaveProperty('attribution');
});

it('keeps invitations out of both trackers before and after navigation', () => {
  vi.stubEnv('NODE_ENV', 'production');
  const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null));
  vi.stubGlobal('fetch', send);
  window.history.replaceState(null, '', '/ja/invite#secret');
  const screen = render(<Visit />);
  expect(screen.queryByTestId('tracker')).toBeNull();
  expect(send).not.toHaveBeenCalled();

  window.history.pushState(null, '', '/pricing');
  screen.rerender(<Visit />);
  const tracker = screen.getByTestId('tracker');
  expect(tracker.dataset.src).toBe('/api/umami');
  const filter = Reflect.get(window, tracker.dataset.filter!);
  expect(
    filter('event', {
      url:
        window.location.origin +
        '/pricing?utm_source=twitter&email=private#receipt',
      referrer: 'https://github.com/account/repo?secret=1',
    }),
  ).toEqual({
    url: '/pricing?utm_source=twitter',
    referrer: 'https://github.com',
  });
  expect(
    filter('event', { url: '/pricing', referrer: 'https://192.0.2.3/' })
      .referrer,
  ).toBe('');
  expect(
    filter('event', { url: '/pricing', referrer: '/ja/invite' }),
  ).toMatchObject({ url: '/pricing', referrer: '' });
  expect(filter('event', { url: '/invite' })).toBeFalsy();
  window.history.pushState(null, '', '/invite');
  screen.rerender(<Visit />);
  expect(filter('event', { url: '/invite' })).toBeFalsy();
  expect(send).toHaveBeenCalledTimes(1);
});
