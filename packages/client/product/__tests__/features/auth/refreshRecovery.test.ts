import { describe, expect, it } from 'vitest';
import {
  createCookieRefreshRecovery,
  keepRefreshAttempt,
  newRefreshAttempt,
  readKeptRefresh,
} from '@/features/auth/refreshRecovery';

const attemptId = 'A'.repeat(43);

describe('native refresh recovery entry', () => {
  it('keeps an ordinary opaque credential without marking a refresh pending', () => {
    expect(readKeptRefresh('refresh-token')).toEqual({
      token: 'refresh-token',
    });
  });

  it('accepts a credential at the server size bound including JSON escaping', () => {
    const token = '\u0000'.repeat(8192);
    expect(readKeptRefresh(keepRefreshAttempt(token, attemptId))).toEqual({
      token,
      attemptId,
    });
    expect(readKeptRefresh('x'.repeat(8192))).toEqual({
      token: 'x'.repeat(8192),
    });
  });

  it.each(['', 'x'.repeat(8193)])(
    'rejects an invalid credential on write and read',
    (token) => {
      expect(() => keepRefreshAttempt(token, attemptId)).toThrow(
        'AUTH_REFRESH_RECOVERY_INVALID',
      );
      expect(() => readKeptRefresh(token)).toThrow(
        'AUTH_REFRESH_RECOVERY_INVALID',
      );
      expect(() =>
        readKeptRefresh(JSON.stringify({ token, attemptId })),
      ).toThrow('AUTH_REFRESH_RECOVERY_INVALID');
    },
  );

  it.each(['', 'A'.repeat(42), 'A'.repeat(42) + 'B', 'A'.repeat(44)])(
    'rejects a malformed operation identifier on write and read',
    (invalid) => {
      expect(() => keepRefreshAttempt('refresh-token', invalid)).toThrow(
        'AUTH_REFRESH_RECOVERY_INVALID',
      );
      expect(() =>
        readKeptRefresh(
          JSON.stringify({ token: 'refresh-token', attemptId: invalid }),
        ),
      ).toThrow('AUTH_REFRESH_RECOVERY_INVALID');
    },
  );

  it.each([
    '{',
    '{}',
    '{"token":"refresh-token"}',
    JSON.stringify({ token: 'refresh-token', attemptId, extra: true }),
    JSON.stringify({ token: 12, attemptId }),
    JSON.stringify({ token: 'refresh-token', attemptId: null }),
  ])(
    'rejects malformed envelopes without leaking stored contents in the error',
    (entry) => {
      expect(() => readKeptRefresh(entry)).toThrow(
        'AUTH_REFRESH_RECOVERY_INVALID',
      );
    },
  );

  it('generates canonical unpadded operation identifiers from 256 random bits', () => {
    const values = Array.from({ length: 64 }, newRefreshAttempt);
    for (const value of values) {
      expect(value).toMatch(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
      expect(
        atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='),
      ).toHaveLength(32);
    }
    expect(new Set(values).size).toBe(values.length);
  });
});

it('serializes non-browser callers in memory and releases rejected operations', async () => {
  const owner = createCookieRefreshRecovery('https://api.example.test');
  let pending = '';
  const failed = owner.run(async () => {
    pending = owner.attempt();
    throw new Error('response lost');
  });
  const recovered = owner.run(async () => {
    expect(owner.pending()).toBe(pending);
    expect(owner.attempt()).toBe(pending);
    owner.complete(pending);
    return 'recovered';
  });
  await expect(failed).rejects.toThrow('response lost');
  await expect(recovered).resolves.toBe('recovered');
  expect(owner.pending()).toBeNull();
});
