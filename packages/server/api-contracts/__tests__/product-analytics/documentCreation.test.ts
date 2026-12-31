import { describe, expect, it } from 'vitest';
import {
  AnalyticsDataSchema,
  DOCUMENT_CREATION_ORIGINS,
} from '../../src/product-analytics/contract';

describe('document.created', () => {
  it.each(DOCUMENT_CREATION_ORIGINS)('accepts %s', (origin) => {
    const data = { type: 'document.created', origin };
    expect(AnalyticsDataSchema.parse(data)).toEqual(data);
  });

  it('rejects unknown origins and private document information', () => {
    const data = { type: 'document.created', origin: 'web' };
    for (const invalid of [
      { ...data, origin: 'https://private.example' },
      { ...data, name: 'Private design' },
      { ...data, documentId: 'private-id' },
      { ...data, url: 'https://private.example' },
      { ...data, contents: 'private contents' },
      { type: 'document.created' },
    ]) {
      expect(AnalyticsDataSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it('does not require a new property in an already shipped analytics event', () => {
    const legacy = { type: 'output', kind: 'import', status: 'succeeded' };
    expect(AnalyticsDataSchema.parse(legacy)).toEqual(legacy);
  });
});
