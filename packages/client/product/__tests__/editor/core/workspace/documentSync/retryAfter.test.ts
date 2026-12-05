import { describe, expect, it, vi } from 'vitest';
import { MAX_RETRY_AFTER_MS, parseRetryAfter } from '@/shared/sync/retryAfter';

// RFC 9110 §5.6.7: the same instant in the three HTTP-date formats.
const IMF_FIXDATE = 'Sun, 06 Nov 1994 08:49:37 GMT';
const RFC_850 = 'Sunday, 06-Nov-94 08:49:37 GMT';
const ASCTIME = 'Sun Nov  6 08:49:37 1994';
const NOW = Date.UTC(1994, 10, 6, 8, 49, 30);

describe('parseRetryAfter', () => {
  it('parses delay-seconds and clamps it to the ceiling', () => {
    expect(parseRetryAfter('0', NOW)).toBe(0);
    expect(parseRetryAfter('3', NOW)).toBe(3000);
    expect(parseRetryAfter(' 2 ', NOW)).toBe(2000);
    expect(parseRetryAfter('120', NOW)).toBe(MAX_RETRY_AFTER_MS);
    expect(MAX_RETRY_AFTER_MS).toBe(60_000);
  });

  it('parses all HTTP-date formats as UTC in every local time zone', () => {
    try {
      for (const zone of ['UTC', 'America/New_York', 'Asia/Tokyo']) {
        vi.stubEnv('TZ', zone);
        for (const value of [IMF_FIXDATE, RFC_850, ASCTIME]) {
          expect
            .soft(parseRetryAfter(value, NOW), `${value} in ${zone}`)
            .toBe(7000);
        }
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('reads a two-digit RFC 850 year as the most recent matching past year', () => {
    const now = Date.UTC(2026, 8, 24, 0, 0, 0);
    // 30 → 2030 is not more than 50 years ahead, so it stays in this century.
    expect(parseRetryAfter('Tuesday, 24-Sep-30 00:00:00 GMT', now)).toBe(
      MAX_RETRY_AFTER_MS,
    );
    // 99 → 2099 is more than 50 years ahead, so it means 1999: in the past.
    expect(parseRetryAfter('Friday, 24-Sep-99 00:00:00 GMT', now)).toBe(0);
  });

  it('rejects missing and malformed Retry-After headers', () => {
    const values = [
      null,
      '',
      '   ',
      '-1',
      '1.5',
      '+3',
      'soon',
      '0x10',
      'Sun, 32 Nov 1994 08:49:37 GMT',
      'Sun, 06 Nov 1994 24:49:37 GMT',
      'Sun, 06 Foo 1994 08:49:37 GMT',
      'Sun, 06 Nov 1994 08:49:37 UTC',
      'Sun, 31 Feb 1994 08:49:37 GMT',
    ];

    for (const value of values) {
      expect
        .soft(parseRetryAfter(value, NOW), JSON.stringify(value))
        .toBeNull();
    }
  });

  it('treats a past date as no wait', () => {
    expect(parseRetryAfter(IMF_FIXDATE, NOW + 60_000)).toBe(0);
  });
});
