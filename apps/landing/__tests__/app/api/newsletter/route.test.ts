import { beforeEach, describe, expect, it, vi } from 'vitest';

import { d1NewsletterRepository } from '../../../../src/server/newsletter/d1-newsletter-runtime';
import { NewsletterConfigurationError } from '../../../../src/server/newsletter/d1-newsletter-repository';
import { POST } from '../../../../src/app/api/newsletter/route';

vi.mock('../../../../src/server/newsletter/d1-newsletter-runtime', async () => {
  return {
    d1NewsletterRepository: { insert: vi.fn() },
  };
});

vi.mock(
  '../../../../src/server/newsletter/d1-newsletter-repository',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/server/newsletter/d1-newsletter-repository')
      >();

    return { ...actual };
  },
);

const insert = vi.mocked(d1NewsletterRepository.insert);

function request(body: string, headers: HeadersInit = {}): Request {
  return new Request('http://localhost/api/newsletter', {
    method: 'POST',
    headers: {
      origin: 'http://localhost',
      'content-type': 'application/json',
      ...headers,
    },
    body,
  });
}

describe('POST /api/newsletter', () => {
  beforeEach(() => {
    insert.mockReset();
  });

  it.each([
    ['created', 201],
    ['already-subscribed', 200],
  ] as const)(
    'maps %s to %i and records the server-owned source',
    async (outcome, status) => {
      insert.mockResolvedValue(outcome);

      const response = await POST(
        request('{"email":"  Designer@Example.COM  "}'),
      );

      expect(response.status).toBe(status);
      await expect(response.json()).resolves.toEqual({
        data: { status: 'subscribed' },
      });
      expect(insert).toHaveBeenCalledExactlyOnceWith({
        email: 'designer@example.com',
        source: 'landing_newsletter',
      });
    },
  );

  it.each([
    ['{"email":"invalid"}', 'INVALID_EMAIL'],
    [
      '{"email":"designer@example.com","source":"landing_waitlist"}',
      'INVALID_REQUEST',
    ],
  ])(
    'rejects invalid public input without persisting it: %s',
    async (body, code) => {
      const response = await POST(request(body));

      expect(response.status).toBe(400);
      expect((await response.json()).error.code).toBe(code);
      expect(insert).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['another origin', { origin: 'https://other.example' }, 403, 'FORBIDDEN'],
    ['no origin', { origin: '' }, 403, 'FORBIDDEN'],
    ['text/plain', { 'content-type': 'text/plain' }, 415, 'INVALID_JSON'],
  ] as const)(
    'refuses a request from %s without persisting it',
    async (_, headers, status, code) => {
      const response = await POST(
        request('{"email":"designer@example.com"}', headers),
      );

      expect(response.status).toBe(status);
      expect((await response.json()).error.code).toBe(code);
      expect(insert).not.toHaveBeenCalled();
    },
  );

  it.each(['{', 'null', '[]'])(
    'rejects malformed or non-object JSON: %s',
    async (body) => {
      const response = await POST(request(body));

      expect(response.status).toBe(400);
      expect((await response.json()).error.code).toBe('INVALID_JSON');
      expect(insert).not.toHaveBeenCalled();
    },
  );

  it('rejects an oversized request', async () => {
    const response = await POST(request('{}', { 'content-length': '1025' }));

    expect(response.status).toBe(413);
    expect((await response.json()).error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(insert).not.toHaveBeenCalled();
  });

  it('maps missing database configuration to SERVICE_UNAVAILABLE', async () => {
    insert.mockRejectedValue(new NewsletterConfigurationError());

    const response = await POST(request('{"email":"designer@example.com"}'));

    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('hides unexpected persistence details', async () => {
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    insert.mockRejectedValue(new Error('password=secret'));

    const response = await POST(request('{"email":"designer@example.com"}'));

    expect(response.status).toBe(500);
    const responseBody = await response.text();
    expect(responseBody).not.toContain('secret');
    expect(JSON.parse(responseBody).error.code).toBe('INTERNAL_ERROR');
    expect(errorSpy).toHaveBeenCalledWith('Newsletter persistence failed.');
    errorSpy.mockRestore();
  });
});
