import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../../../../src/app/api/download-events/route';

const { settings, waitUntil, inviteSettings } = vi.hoisted(() => ({
  settings: vi.fn(),
  waitUntil: vi.fn<(promise: Promise<void>) => void>(),
  inviteSettings: vi.fn(),
}));

vi.mock('../../../../src/server/downloads/download-events-runtime', () => ({
  downloadAnalyticsSettings: settings,
  finishDownloadEvents: waitUntil,
}));
vi.mock('../../../../src/server/access-invites/invite-api-runtime', () => ({
  upstreamSettings: inviteSettings,
}));

const posthogUrl = 'https://eu.i.posthog.com/i/v0/e/';
const inviteUrl =
  'https://api.crystal.design/auth/product-invites/public/download';
const pageId = 'f07ac6ec-223f-4fc9-b1ad-298dee40d411';
const receipt = 'a'.repeat(64);
const pageView = { event: 'download_page_viewed', pageId };
const click = { event: 'download_clicked', pageId, architecture: 'x86_64' };
const fetchMock = vi.fn<typeof fetch>();

function request(body: object, headers: Record<string, string> = {}) {
  return new Request('https://crystal.design/api/download-events', {
    method: 'POST',
    headers: {
      origin: 'https://crystal.design',
      'content-type': 'application/json',
      'cf-connecting-ip': '192.0.2.5',
      cookie: 'account=private',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', fetchMock);
  settings.mockReturnValue({ url: posthogUrl, token: 'phc_project' });
  inviteSettings.mockReturnValue({
    origin: 'https://api.crystal.design',
    key: 'worker-secret',
  });
});

afterEach(() => vi.unstubAllGlobals());

async function post(body: object, headers?: Record<string, string>) {
  const response = await POST(request(body, headers));
  expect(response.status).toBe(204);
  expect(response.headers.get('cache-control')).toBe('no-store');
  await waitUntil.mock.lastCall?.[0];
}

function expectCapture(event: string, properties: object) {
  const capture = fetchMock.mock.calls.find(([url]) => url === posthogUrl);
  expect(capture).toBeDefined();
  expect(capture?.[1]?.headers).toEqual({ 'content-type': 'application/json' });
  expect(JSON.parse(String(capture?.[1]?.body))).toEqual({
    api_key: 'phc_project',
    event,
    distinct_id: pageId,
    timestamp: expect.any(String),
    properties: {
      $process_person_profile: false,
      $geoip_disable: true,
      ...properties,
    },
  });
}

describe('POST /api/download-events', () => {
  it('does not attribute a pageview, even if the request contains a receipt', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    await post({ ...pageView, receipt, email: 'person@example.com' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expectCapture('download_page_viewed', {});
  });

  it('records a valid receipt and sends only anonymous click properties to PostHog', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    await post({
      ...click,
      receipt,
      email: 'person@example.com',
      note: 'private',
      url: 'https://example.com/#secret',
      source: 'spoof',
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      inviteUrl,
      expect.objectContaining({
        method: 'POST',
        redirect: 'manual',
        headers: {
          'content-type': 'application/json',
          'x-product-invites-key': 'worker-secret',
          'x-product-invites-client-ip': '192.0.2.5',
        },
        body: JSON.stringify({ receipt }),
      }),
    );
    expectCapture('download_clicked', {
      architecture: 'x86_64',
      source: 'invite',
    });
  });

  it('records a public download even when the receipt has an invalid format', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    await post({ ...click, architecture: 'aarch64', receipt: 'invalid' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expectCapture('download_clicked', {
      architecture: 'aarch64',
      source: 'public',
    });
  });

  it.each([
    [410, 'public'],
    [429, 'unknown'],
    [503, 'unknown'],
  ])(
    'captures aggregate click analytics after the invite API responds %i',
    async (status, source) => {
      fetchMock
        .mockResolvedValueOnce(new Response(null, { status }))
        .mockResolvedValueOnce(new Response(null, { status: 200 }));
      await post({ ...click, receipt });
      expectCapture('download_clicked', { architecture: 'x86_64', source });
    },
  );

  it('captures aggregate click analytics when the invite API is unreachable', async () => {
    fetchMock
      .mockRejectedValueOnce(new Error('network unavailable'))
      .mockResolvedValueOnce(new Response(null));
    await post({ ...click, receipt });
    expectCapture('download_clicked', {
      architecture: 'x86_64',
      source: 'unknown',
    });
  });

  it('still records receipt attribution when PostHog is disabled or DNT is enabled', async () => {
    fetchMock.mockImplementation(
      async () => new Response(null, { status: 204 }),
    );
    await post({ ...click, receipt }, { dnt: '1' });
    settings.mockReturnValue(undefined);
    await post({ ...click, receipt });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      inviteUrl,
      inviteUrl,
    ]);
  });

  it('rejects invalid origins, event names, architectures, device IDs and large bodies', async () => {
    expect(
      (await POST(request(click, { origin: 'https://example.com' }))).status,
    ).toBe(403);
    expect(
      (await POST(request({ ...click, event: 'other', receipt }))).status,
    ).toBe(400);
    expect(
      (await POST(request({ ...click, architecture: 'other', receipt })))
        .status,
    ).toBe(400);
    expect(
      (await POST(request({ ...click, pageId: 'person@example.com', receipt })))
        .status,
    ).toBe(400);
    expect(
      (await POST(request({ ...click, ignored: 'x'.repeat(1024) }))).status,
    ).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(waitUntil).not.toHaveBeenCalled();
  });
});
