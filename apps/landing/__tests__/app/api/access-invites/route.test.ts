import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as redeem } from '../../../../src/app/api/access-invites/redeem/route';
import { POST as reserve } from '../../../../src/app/api/access-invites/reserve/route';

vi.mock('../../../../src/server/http/landing-api-runtime', () => ({
  landingApiSettings: () => ({
    origin: 'https://api.crystal.design',
    key: 'worker-secret',
  }),
}));

const token = 'a'.repeat(43);
const browserSession = 'f07ac6ec-223f-4fc9-b1ad-298dee40d411';
const cookie = `__Host-crystal-invite-session=${browserSession}`;
const expiresAt = '2026-11-13T14:30:00.000Z';
const fetchMock = vi.fn<typeof fetch>();

function request(
  path: 'reserve' | 'redeem',
  body: object,
  headers?: HeadersInit,
) {
  return new NextRequest(`https://crystal.design/api/access-invites/${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'https://crystal.design',
      cookie,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe('public invite proxy', () => {
  it('forwards only the invite token and the anonymous session on reserve', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ expiresAt, secret: 'omitted' }),
    );
    const response = await reserve(
      request(
        'reserve',
        { token, browserSession: 'spoof', email: 'ignore' },
        {
          cookie: `${cookie}; crystal_session=account-secret`,
          authorization: 'Bearer account-secret',
          'cf-connecting-ip': '192.0.2.5',
          'x-crystal-landing-key': 'untrusted-key',
          'x-crystal-landing-client-ip': '198.51.100.7',
        },
      ),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.crystal.design/auth/product-invites/public/reserve',
      expect.objectContaining({
        method: 'POST',
        redirect: 'manual',
        headers: {
          'content-type': 'application/json',
          'x-crystal-landing-key': 'worker-secret',
          'x-crystal-landing-client-ip': '192.0.2.5',
        },
        body: JSON.stringify({ token, browserSession }),
      }),
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    await expect(response.json()).resolves.toEqual({ expiresAt });
  });

  it('reuses the browser session after a lost reserve response', async () => {
    fetchMock
      .mockRejectedValueOnce(new Error('upstream connection lost'))
      .mockResolvedValueOnce(Response.json({ expiresAt }));

    expect((await reserve(request('reserve', { token }))).status).toBe(503);
    const retry = await reserve(request('reserve', { token }));
    expect(retry.status).toBe(200);
    await expect(retry.json()).resolves.toEqual({ expiresAt });
    expect(fetchMock.mock.calls.map(([, options]) => options?.body)).toEqual([
      JSON.stringify({ token, browserSession }),
      JSON.stringify({ token, browserSession }),
    ]);
  });

  it('forwards invalid email and a successful retry using the same reservation', async () => {
    fetchMock
      .mockResolvedValueOnce(
        Response.json({ error: 'INVALID_EMAIL' }, { status: 400 }),
      )
      .mockResolvedValueOnce(Response.json({ status: 'accepted' }));
    const invalid = await redeem(
      request('redeem', { token, email: 'invalid' }),
    );
    expect(invalid.status).toBe(400);
    await expect(invalid.json()).resolves.toEqual({ error: 'INVALID_EMAIL' });
    const email = 'designer@example.com';
    const accepted = await redeem(
      request('redeem', { token, email, locale: 'ja' }),
    );
    await expect(accepted.json()).resolves.toEqual({ status: 'accepted' });
    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://api.crystal.design/auth/product-invites/public/redeem',
      expect.objectContaining({
        body: JSON.stringify({ token, browserSession, email }),
        headers: expect.objectContaining({ 'accept-language': 'ja' }),
      }),
    );
  });

  it('maps unavailable and rate-limited responses without sensitive details', async () => {
    fetchMock
      .mockResolvedValueOnce(
        Response.json({ error: 'INVITE_UNAVAILABLE' }, { status: 410 }),
      )
      .mockResolvedValueOnce(
        Response.json(
          { error: 'RATE_LIMITED', token },
          {
            status: 429,
            headers: { 'retry-after': '8' },
          },
        ),
      );
    const unavailable = await reserve(request('reserve', { token }));
    expect(unavailable.status).toBe(410);
    await expect(unavailable.json()).resolves.toEqual({
      error: 'INVITE_UNAVAILABLE',
    });
    const limited = await reserve(request('reserve', { token }));
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('8');
    await expect(limited.json()).resolves.toEqual({ error: 'RATE_LIMITED' });
  });

  it('keeps invalid or unauthenticated requests away from the Crystal API', async () => {
    expect(
      (
        await reserve(
          request('reserve', { token }, { origin: 'https://other.example' }),
        )
      ).status,
    ).toBe(403);
    expect(
      (await reserve(request('reserve', { token }, { cookie: '' }))).status,
    ).toBe(403);
    expect(
      (await reserve(request('reserve', { token: 'missing' }))).status,
    ).toBe(410);
    expect(
      (await reserve(request('reserve', { token, ignored: 'x'.repeat(2048) })))
        .status,
    ).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
