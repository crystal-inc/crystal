import { describe, expect, it } from 'vitest';
import {
  AnalyticsDataSchema,
  ProductAnalyticsEventSchema,
} from '../../src/product-analytics/contract';
import { IMPORT_FAILURE_CODE_LIST } from '../../src/product-analytics/importFailures';

const event = (data: unknown) => ({
  schemaVersion: 1,
  eventId: '00000000-0000-4000-8000-000000000001',
  occurredAt: '2026-11-25T12:00:00Z',
  installId: '00000000-0000-4000-8000-000000000002',
  launchId: '00000000-0000-4000-8000-000000000003',
  platform: 'macos',
  build: '1.1.0',
  storage: 'hosted',
  actor: 'human',
  data,
});

describe('import.failed', () => {
  it('admits every failure code, from either capture path or none', () => {
    for (const code of IMPORT_FAILURE_CODE_LIST) {
      for (const engine of ['crystal', 'device', undefined] as const) {
        const data = {
          type: 'import.failed',
          source: 'web',
          code,
          ...(engine ? { engine } : {}),
        };
        expect(AnalyticsDataSchema.parse(data)).toEqual(data);
        expect(ProductAnalyticsEventSchema.safeParse(event(data)).success).toBe(
          true,
        );
      }
    }
  });

  it('refuses an open code, an unknown source or engine, and any extra field', () => {
    const data = { type: 'import.failed', source: 'web', code: 'timeout' };
    for (const invalid of [
      { ...data, code: 'CAPTURE_TIMEOUT' },
      { ...data, code: 'Page did not respond' },
      { ...data, source: 'sketch' },
      { ...data, engine: 'server' },
      { ...data, url: 'https://example.com' },
      { ...data, message: 'Page did not respond' },
      { type: 'import.failed', source: 'web' },
    ])
      expect(AnalyticsDataSchema.safeParse(invalid).success).toBe(false);
  });
});
