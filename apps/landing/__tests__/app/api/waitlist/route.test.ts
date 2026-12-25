import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../../../../src/app/api/waitlist/route';

const { api, bindings, settings, waitUntil } = vi.hoisted(() => ({
  api: vi.fn(),
  bindings: vi.fn(),
  settings: vi.fn(),
  waitUntil: vi.fn<(promise: Promise<void>) => void>(),
}));

vi.mock('../../../../src/server/waitlist/waitlist-runtime', () => ({
  waitlistBindings: bindings,
  finishAfterAnswer: waitUntil,
}));
vi.mock('../../../../src/server/http/landing-api-runtime', () => ({
  landingApiSettings: api,
}));
vi.mock('../../../../src/server/analytics/analytics-runtime', () => ({
  landingAnalyticsSettings: settings,
  finishAnalyticsWork: waitUntil,
}));

const WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const LINUX =
  'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0';
const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15';
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
const CHROMEBOOK =
  'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const pageId = 'f07ac6ec-223f-4fc9-b1ad-298dee40d411';
const email = 'designer@example.com';
const fetchMock = vi.fn<typeof fetch>();
const limit =
  vi.fn<(options: { key: string }) => Promise<{ success: boolean }>>();

/** SQLite, as D1 is, behind the calls the route makes. */
function d1(sqlite: DatabaseSync) {
  return {
    prepare: (query: string) => ({
      bind: (...values: SQLInputValue[]) => ({
        run: async () => ({
          success: true,
          meta: {
            changes: Number(sqlite.prepare(query).run(...values).changes),
          },
        }),
      }),
    }),
  };
}

const migrations = join(process.cwd(), 'db/migrations');
let sqlite: DatabaseSync;
const rows = () =>
  sqlite
    .prepare('SELECT email, os, arch, locale FROM desktop_waitlist')
    .all()
    .map((row) => ({ ...row }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  sqlite = new DatabaseSync(':memory:');
  for (const file of readdirSync(migrations).sort())
    sqlite.exec(readFileSync(join(migrations, file), 'utf8'));
  limit.mockResolvedValue({ success: true });
  bindings.mockReturnValue({ database: d1(sqlite), limiter: { limit } });
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockResolvedValue(new Response(null));
  settings.mockReturnValue({
    url: 'https://eu.i.posthog.com/i/v0/e/',
    token: 'phc_project',
  });
});

afterEach(() => {
  sqlite.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function signUp(
  body: object,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: unknown }> {
  const response = await POST(
    new Request('https://crystal.design/api/waitlist', {
      method: 'POST',
      headers: {
        origin: 'https://crystal.design',
        'content-type': 'application/json',
        'cf-connecting-ip': '192.0.2.5',
        'user-agent': WINDOWS,
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );
  expect(response.headers.get('cache-control')).toBe('no-store');
  await Promise.all(waitUntil.mock.calls.map(([work]) => work));
  return { status: response.status, body: await response.json() };
}

const captures = () =>
  fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
const JOINED = { status: 200, body: { status: 'joined' } };

describe('POST /api/waitlist', () => {
  it('saves the email with the system, processor and language', async () => {
    expect(
      await signUp({
        email: '  Designer@Example.com ',
        arch: 'arm64',
        locale: 'ja',
        pageId,
      }),
    ).toEqual(JOINED);
    expect(rows()).toEqual([
      { email, os: 'windows', arch: 'arm64', locale: 'ja' },
    ]);
    expect(limit).toHaveBeenCalledWith({ key: '192.0.2.5' });
  });

  it.each([
    [LINUX, 'linux'],
    [MAC, 'macos'],
    [IPHONE, 'ios'],
    [ANDROID, 'android'],
    [CHROMEBOOK, 'chromeos'],
    ['Mozilla/5.0 (PlayStation 5)', 'other'],
  ])('saves the system named by %s', async (agent, os) => {
    await signUp({ email, arch: 'x64', pageId }, { 'user-agent': agent });
    expect(rows()).toEqual([{ email, os, arch: 'x64', locale: 'en' }]);
  });

  it('keeps one row for one person and answers the same', async () => {
    await signUp({ email, pageId }, { 'user-agent': MAC });
    expect(
      await signUp({
        email: email.toUpperCase(),
        arch: 'x64',
        locale: 'es',
        pageId,
      }),
    ).toEqual(JOINED);
    const filled = [{ email, os: 'windows', arch: 'x64', locale: 'en' }];
    expect(rows()).toEqual(filled);
    for (const agent of [LINUX, MAC, IPHONE])
      await signUp({ email, arch: 'arm64', pageId }, { 'user-agent': agent });
    expect(rows()).toEqual(filled);
  });

  it('keeps the people already waiting when it starts saving every system', () => {
    const before = new DatabaseSync(':memory:');
    const apply = (file: string) =>
      before.exec(readFileSync(join(migrations, file), 'utf8'));
    apply('003_create_desktop_waitlist.sql');
    before.exec(`INSERT INTO desktop_waitlist (email, os, arch, locale)
      VALUES ('a@example.com', 'windows', 'x64', 'en'), ('b@example.com', NULL, NULL, 'ja')`);
    const all = () => before.prepare('SELECT * FROM desktop_waitlist').all();
    const waiting = all();
    apply('004_desktop_waitlist_every_system.sql');
    expect(all()).toEqual(waiting);
    before.close();
  });

  it('adds a processor the first browser did not tell', async () => {
    await signUp({ email, pageId });
    await signUp({ email, arch: 'x64', pageId });
    expect(rows()).toEqual([
      { email, os: 'windows', arch: 'x64', locale: 'en' },
    ]);
  });

  describe('the confirmation email', () => {
    const confirmations = () =>
      fetchMock.mock.calls
        .filter(([url]) => String(url).endsWith('/waitlist/confirmation'))
        .map(([, init]) => JSON.parse(String(init?.body)));
    beforeEach(() => {
      api.mockReturnValue({ origin: 'https://api.crystal.design', key: 'key' });
      settings.mockReturnValue(undefined);
    });

    it('goes once to a new signup, in its language', async () => {
      await signUp({ email: ' Designer@Example.com', locale: 'ja', pageId });
      await signUp({ email, locale: 'es', pageId });
      expect(confirmations()).toEqual([
        { email, locale: 'ja', system: 'windows' },
      ]);
    });

    it.each([MAC, IPHONE])('names no system for %s', async (agent) => {
      await signUp({ email, pageId }, { 'user-agent': agent });
      expect(confirmations()).toEqual([{ email, locale: 'en' }]);
    });

    it.each([
      () => Promise.resolve(new Response(null, { status: 503 })),
      () => Promise.reject(new Error(`could not reach ${email}`)),
    ])('leaves the signup standing when it fails', async (answer) => {
      fetchMock.mockImplementation(answer);
      expect(await signUp({ email, pageId })).toEqual(JOINED);
      expect(rows()).toHaveLength(1);
      expect(console.error).toHaveBeenCalledOnce();
      expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
        'example.com',
      );
    });
  });

  it('counts a new signup once, without the email', async () => {
    await signUp({ email, arch: 'x64', locale: 'ja', pageId });
    await signUp({ email, arch: 'x64', locale: 'ja', pageId });
    expect(captures()).toEqual([
      expect.objectContaining({
        event: 'waitlist_joined',
        distinct_id: pageId,
        properties: expect.objectContaining({
          $os: 'Windows',
          arch: 'x64',
          locale: 'ja',
        }),
      }),
    ]);
    expect(JSON.stringify(captures())).not.toContain('example.com');
  });

  it.each<Record<string, string>>([{ 'sec-gpc': '1' }, { dnt: '1' }])(
    'saves but does not count a visitor with %o',
    async (headers) => {
      expect(await signUp({ email, pageId }, headers)).toEqual(JOINED);
      expect(rows()).toHaveLength(1);
      expect(captures()).toEqual([]);
    },
  );

  it('saves but does not count a browser-only opt-out', async () => {
    expect(await signUp({ email, pageId, optOut: true })).toEqual(JOINED);
    expect(rows()).toHaveLength(1);
    expect(captures()).toEqual([]);
  });

  it.each([undefined, 'designer@studio', 'x'.repeat(250) + '@example.com'])(
    'refuses %s as an email',
    async (invalid) => {
      expect(await signUp({ email: invalid, pageId })).toEqual({
        status: 400,
        body: { error: 'INVALID_EMAIL' },
      });
      expect(rows()).toEqual([]);
      expect(captures()[0]).toMatchObject({
        event: 'waitlist_failed',
        properties: { reason: 'invalid_email' },
      });
    },
  );

  it('stops one address from filling the list', async () => {
    limit.mockResolvedValue({ success: false });
    expect(await signUp({ email, pageId })).toEqual({
      status: 429,
      body: { error: 'RATE_LIMITED' },
    });
    expect(rows()).toEqual([]);
    expect(captures()[0].properties.reason).toBe('rate_limited');
  });

  it.each([
    ['is not bound', () => bindings.mockReturnValue(undefined)],
    ['has no table', () => sqlite.exec('DROP TABLE desktop_waitlist')],
    [
      'has no working limiter',
      () => limit.mockRejectedValue(new Error('down')),
    ],
  ])('never reports success when the database %s', async (_, breakIt) => {
    breakIt();
    expect(await signUp({ email, pageId })).toEqual({
      status: 503,
      body: { error: 'WAITLIST_UNAVAILABLE' },
    });
    expect(captures()[0].properties.reason).toBe('unavailable');
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      'example.com',
    );
  });

  it('refuses another site', async () => {
    expect(
      (await signUp({ email, pageId }, { origin: 'https://example.com' }))
        .status,
    ).toBe(403);
    expect(rows()).toEqual([]);
  });
});
