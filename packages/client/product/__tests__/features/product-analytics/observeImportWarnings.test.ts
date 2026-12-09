import { beforeEach, expect, it, vi } from 'vitest';
import { AnalyticsDataSchema } from '@repo/api-contracts';

const tracked = vi.hoisted(() => [] as unknown[]);
vi.mock('@/features/product-analytics/core/productAnalytics', () => ({
  canCollectProduct: () => true,
  trackProduct: (data: unknown) => tracked.push(data),
}));

import {
  countImportWarnings,
  observeImportWarnings,
} from '@/features/product-analytics/core/observeImportWarnings';

beforeEach(() => {
  tracked.length = 0;
});

it('classifies importer kinds into the general codes', () => {
  expect(
    countImportWarnings(
      [
        'PAGE_TRUNCATED',
        'STYLE_UNSUPPORTED',
        'Blend mode',
        'Fill',
        'asset',
        'Font',
        'Auto Layout gap',
        'Component property',
        'Interaction',
        'node-slice',
      ].map((kind) => ({ kind })),
    ),
  ).toEqual(
    expect.arrayContaining([
      { code: 'page-capture', count: 1 },
      { code: 'style', count: 3 },
      { code: 'image', count: 1 },
      { code: 'font', count: 1 },
      { code: 'layout', count: 1 },
      { code: 'component', count: 1 },
      { code: 'interaction', count: 1 },
      { code: 'unsupported-element', count: 1 },
    ]),
  );
});

it('still sends a kind it does not know, named by a slug only', () => {
  observeImportWarnings('web', [
    { kind: 'Web import' },
    { kind: 'Web import' },
    { kind: '42 Weird: thing!' },
  ]);
  expect(tracked).toEqual([
    {
      type: 'import.warning',
      source: 'web',
      code: 'other',
      detail: 'web-import',
      count: 2,
    },
    {
      type: 'import.warning',
      source: 'web',
      code: 'other',
      detail: 'unknown',
      count: 1,
    },
  ]);
  for (const event of tracked)
    expect(AnalyticsDataSchema.safeParse(event).success).toBe(true);
});

it('sends nothing for a clean import', () => {
  observeImportWarnings('figma', []);
  expect(tracked).toEqual([]);
});
