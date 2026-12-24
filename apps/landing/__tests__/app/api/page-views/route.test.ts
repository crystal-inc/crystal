import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../../../../src/app/api/page-views/route';

const { settings, waitUntil } = vi.hoisted(() => ({
  settings: vi.fn(),
  waitUntil: vi.fn<(promise: Promise<void>) => void>(),
}));

vi.mock('../../../../src/server/analytics/analytics-runtime', () => ({
  landingAnalyticsSettings: settings,
  finishAnalyticsWork: waitUntil,
}));

const posthogUrl = 'https://eu.i.posthog.com/i/v0/e/';
const pageId = 'f07ac6ec-223f-4fc9-b1ad-298dee40d411';
const fetchMock = vi.fn<typeof fetch>();

function request(body: object, headers: Record<string, string> = {}) {
  return new Request('https://crystal.design/api/page-views', {
    method: 'POST',
    headers: {
      origin: 'https://crystal.design',
      'content-type': 'application/json',
      'cf-connecting-ip': '192.0.2.5',
      'user-agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
  settings.mockReturnValue({ url: posthogUrl, token: 'phc_project' });
});

afterEach(() => vi.unstubAllGlobals());

async function post(body: object, headers?: Record<string, string>) {
  const response = await POST(request(body, headers));
  await waitUntil.mock.lastCall?.[0];
  return response.status;
}

describe('POST /api/page-views', () => {
  it('sends a $pageview with the path and where the visit came from', async () => {
    expect(
      await post({
        pageId,
        path: '/ja/pricing',
        locale: 'ja',
        attribution: { referringDomain: 'github.com' },
      }),
    ).toBe(204);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      api_key: 'phc_project',
      event: '$pageview',
      distinct_id: pageId,
      timestamp: expect.any(String),
      properties: {
        $process_person_profile: false,
        $geoip_disable: true,
        $referring_domain: 'github.com',
        acquisition_source: 'github',
        $current_url: 'https://crystal.design/ja/pricing',
        $host: 'crystal.design',
        $pathname: '/ja/pricing',
        $os: 'Mac OS X',
        $browser: 'Safari',
        $device_type: 'Desktop',
        locale: 'ja',
      },
    });
  });

  it.each([
    '/invite',
    '/ja/invite',
    '/en/invite',
    '/invite/abc',
    '/x/../invite',
    '//',
    '//other.example/path',
    '/pricing?x=1',
    'pricing',
  ])('refuses %s', async (path) => {
    expect(await post({ pageId, path })).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends nothing under Do Not Track or Global Privacy Control', async () => {
    expect(await post({ pageId, path: '/' }, { dnt: '1' })).toBe(204);
    expect(await post({ pageId, path: '/' }, { 'sec-gpc': '1' })).toBe(204);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'python-requests/2.32.3',
    '',
  ])('sends nothing for an automated client: %s', async (agent) => {
    expect(await post({ pageId, path: '/' }, { 'user-agent': agent })).toBe(
      204,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses another origin', async () => {
    expect(
      await post({ pageId, path: '/' }, { origin: 'https://example.com' }),
    ).toBe(403);
  });
});
