import { describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import {
  MAX_RETRY_AFTER_MS,
  parseRetryAfter,
} from '@/features/editor/core/workspace/documentSync/retryAfter';

describe('parseRetryAfter invariants', () => {
  it.prop([fc.nat(), fc.nat()])(
    'delay-seconds is n seconds, clamped to the ceiling',
    (seconds, now) => {
      expect(parseRetryAfter(String(seconds), now)).toBe(
        Math.min(seconds * 1000, MAX_RETRY_AFTER_MS),
      );
    },
  );

  it.prop([fc.string(), fc.integer({ min: 0, max: 4_102_444_800_000 })])(
    'any header value is absent or a wait within [0, ceiling]',
    (value, now) => {
      const delay = parseRetryAfter(value, now);
      if (delay !== null) {
        expect(delay).toBeGreaterThanOrEqual(0);
        expect(delay).toBeLessThanOrEqual(MAX_RETRY_AFTER_MS);
      }
    },
  );
});
