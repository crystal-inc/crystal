import { beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from '../../../../src/app/api/waitlist/route';
import { d1WaitlistRepository } from '../../../../src/server/waitlist/d1-waitlist-runtime';
import { WaitlistConfigurationError } from '../../../../src/server/waitlist/d1-waitlist-repository';

vi.mock('../../../../src/server/waitlist/d1-waitlist-runtime', async () => {
  return {
    d1WaitlistRepository: { insert: vi.fn() },
  };
});

vi.mock(
  '../../../../src/server/waitlist/d1-waitlist-repository',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../src/server/waitlist/d1-waitlist-repository')
      >();

    return {
      ...actual,
    };
  },
);

const insert = vi.mocked(d1WaitlistRepository.insert);

function request(body: string, headers: HeadersInit = {}): Request {
  return new Request('http://localhost/api/waitlist', {
    method: 'POST',
    headers: {
      origin: 'http://localhost',
      'content-type': 'application/json',
      ...headers,
    },
    body,
  });
}

describe('POST /api/waitlist', () => {
  beforeEach(() => {
    insert.mockReset();
  });

  it.each([
    ['created', 201],
    ['already-subscribed', 200],
  ] as const)(
    'maps %s to %i with the stable success body',
    async (outcome, status) => {
      insert.mockResolvedValue(outcome);

      const response = await POST(request('{"email":"designer@example.com"}'));

      expect(response.status).toBe(status);
      await expect(response.json()).resolves.toEqual({
        data: { status: 'subscribed' },
      });
      expect(insert).toHaveBeenCalledExactlyOnceWith({
        email: 'designer@example.com',
        newsletterConsent: false,
      });
    },
  );

  it('forwards an explicit newsletter opt-in', async () => {
    insert.mockResolvedValue('created');

    const response = await POST(
      request('{"email":"designer@example.com","newsletterConsent":true}'),
    );

    expect(response.status).toBe(201);
    expect(insert).toHaveBeenCalledExactlyOnceWith({
      email: 'designer@example.com',
      newsletterConsent: true,
    });
  });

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

  it('returns INVALID_JSON for malformed JSON', async () => {
    const response = await POST(request('{'));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: { code: 'INVALID_JSON', message: 'Send a valid JSON object.' },
    });
  });

  it.each(['null', '[]', '"designer@example.com"'])(
    'returns INVALID_JSON for non-object JSON: %s',
    async (body) => {
      const response = await POST(request(body));

      expect(response.status).toBe(400);
      expect((await response.json()).error.code).toBe('INVALID_JSON');
    },
  );

  it('returns INVALID_EMAIL without persisting invalid input', async () => {
    const response = await POST(request('{"email":"invalid"}'));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: { code: 'INVALID_EMAIL', message: 'Enter a valid email address.' },
    });
    expect(insert).not.toHaveBeenCalled();
  });

  it.each([
    [JSON.stringify({ email: `${'a'.repeat(1025)}` }), {}],
    ['{}', { 'content-length': '1025' }],
  ])(
    'returns PAYLOAD_TOO_LARGE for an oversized request',
    async (body, headers) => {
      const response = await POST(request(body, headers));

      expect(response.status).toBe(413);
      expect((await response.json()).error.code).toBe('PAYLOAD_TOO_LARGE');
      expect(insert).not.toHaveBeenCalled();
    },
  );

  it('maps missing database configuration to SERVICE_UNAVAILABLE', async () => {
    insert.mockRejectedValue(new WaitlistConfigurationError());

    const response = await POST(request('{"email":"designer@example.com"}'));

    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('hides unexpected persistence details', async () => {
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    insert.mockRejectedValue(
      new Error('password=secret email=designer@example.com'),
    );

    const response = await POST(request('{"email":"designer@example.com"}'));

    expect(response.status).toBe(500);
    const responseBody = await response.text();
    expect(responseBody).not.toContain('secret');
    expect(responseBody).not.toContain('designer@example.com');
    expect(JSON.parse(responseBody).error.code).toBe('INTERNAL_ERROR');
    expect(errorSpy).toHaveBeenCalledWith('Waitlist persistence failed.');
    errorSpy.mockRestore();
  });

  it('measures the actual UTF-8 byte size', async () => {
    const response = await POST(
      request(JSON.stringify({ email: `a@${'ą'.repeat(600)}.pl` })),
    );

    expect(response.status).toBe(413);
    expect(insert).not.toHaveBeenCalled();
  });

  it('stops reading an oversized stream without a content-length header', async () => {
    const totalChunks = 300;
    let chunksProduced = 0;
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          chunksProduced += 1;
          controller.enqueue(new Uint8Array(512));

          if (chunksProduced === totalChunks) {
            controller.close();
          }
        },
        cancel,
      },
      { highWaterMark: 0 },
    );
    const streamedRequest = new Request('http://localhost/api/waitlist', {
      method: 'POST',
      headers: {
        origin: 'http://localhost',
        'content-type': 'application/json',
      },
      body: stream,
      duplex: 'half',
    } as RequestInit);

    const response = await POST(streamedRequest);

    expect(response.status).toBe(413);
    expect(chunksProduced).toBeLessThan(totalChunks);
    expect(cancel).toHaveBeenCalledOnce();
    expect(insert).not.toHaveBeenCalled();
  });
});
