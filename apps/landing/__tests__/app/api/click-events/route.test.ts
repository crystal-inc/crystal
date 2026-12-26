import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../../../../src/app/api/click-events/route';

const { settings, waitUntil } = vi.hoisted(() => ({
  settings: vi.fn(),
  waitUntil: vi.fn<(promise: Promise<void>) => void>(),
}));

vi.mock('../../../../src/server/analytics/analytics-runtime', () => ({
  landingAnalyticsSettings: settings,
  finishAnalyticsWork: waitUntil,
}));

const pageId = 'f07ac6ec-223f-4fc9-b1ad-298dee40d411';
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockResolvedValue(new Response(null));
  settings.mockReturnValue({
    url: 'https://eu.i.posthog.com/i/v0/e/',
    token: 'phc_project',
  });
});

afterEach(() => vi.unstubAllGlobals());

async function post(body: object, headers: Record<string, string> = {}) {
  const response = await POST(
    new Request('https://crystal.design/api/click-events', {
      method: 'POST',
      headers: {
        origin: 'https://crystal.design',
        'content-type': 'application/json',
        'user-agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );
  await waitUntil.mock.lastCall?.[0];
  return response.status;
}

describe('POST /api/click-events', () => {
  it.each([
    [{ event: 'download_cta_clicked', placement: 'hero' }],
    [{ event: 'waitlist_link_clicked', placement: 'download-page' }],
    [
      {
        event: 'outbound_link_clicked',
        destination: 'github',
        placement: 'navigation',
      },
    ],
  ])('sends %o with the visitor’s system', async ({ event, ...properties }) => {
    expect(
      await post({
        event,
        ...properties,
        pageId,
        locale: 'ja',
        attribution: { utmSource: 'hn' },
        email: 'person@example.com',
      }),
    ).toBe(204);
    const body = JSON.parse(String(fetchMock.mock.lastCall?.[1]?.body));
    expect(body).toMatchObject({ event, distinct_id: pageId });
    expect(body.properties).toEqual({
      $process_person_profile: false,
      $geoip_disable: true,
      $referring_domain: '$direct',
      acquisition_source: 'hackernews',
      utm_source: 'hn',
      $os: 'Windows',
      $browser: 'Chrome',
      $device_type: 'Desktop',
      locale: 'ja',
      ...properties,
    });
  });

  it('names the page of the click as a page view does', async () => {
    expect(
      await post({
        event: 'outbound_link_clicked',
        destination: 'github',
        placement: 'navigation',
        pageId,
        path: '/ja/pricing',
      }),
    ).toBe(204);
    const body = JSON.parse(String(fetchMock.mock.lastCall?.[1]?.body));
    expect(body.properties).toMatchObject({
      placement: 'navigation',
      $current_url: 'https://crystal.design/ja/pricing',
      $host: 'crystal.design',
      $pathname: '/ja/pricing',
    });
  });

  it.each(['/invite', '/ja/invite', '/pricing?email=private', 7])(
    'counts a click on %s without its page',
    async (path) => {
      expect(
        await post({
          event: 'download_cta_clicked',
          placement: 'navigation',
          pageId,
          path,
        }),
      ).toBe(204);
      const body = JSON.parse(String(fetchMock.mock.lastCall?.[1]?.body));
      expect(body.event).toBe('download_cta_clicked');
      expect(body.properties).not.toHaveProperty('$pathname');
      expect(body.properties).not.toHaveProperty('$current_url');
      expect(JSON.stringify(body)).not.toMatch(/invite|private/);
    },
  );

  it.each([
    [{ event: 'other', placement: 'hero', pageId }],
    [{ event: 'download_cta_clicked', placement: 'other', pageId }],
    [{ event: 'waitlist_link_clicked', placement: 'hero', pageId }],
    [
      {
        event: 'outbound_link_clicked',
        destination: 'https://example.com',
        placement: 'hero',
        pageId,
      },
    ],
    [{ event: 'download_cta_clicked', placement: 'hero', pageId: 'person' }],
  ])('refuses %o', async (body) => {
    expect(await post(body)).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends nothing for a visitor who opted out', async () => {
    expect(
      await post(
        { event: 'download_cta_clicked', placement: 'hero', pageId },
        { 'sec-gpc': '1' },
      ),
    ).toBe(204);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
