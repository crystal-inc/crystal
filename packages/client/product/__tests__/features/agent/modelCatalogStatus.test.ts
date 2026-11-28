import { describe, expect, it } from 'vitest';
import { modelCatalogStatus } from '@/features/agent/queries/useAgentModels';

const query = (
  state: Partial<Parameters<typeof modelCatalogStatus>[0]>,
): Parameters<typeof modelCatalogStatus>[0] => ({
  data: undefined,
  isError: false,
  isFetching: false,
  errorUpdatedAt: 0,
  dataUpdatedAt: 0,
  ...state,
});

describe('modelCatalogStatus', () => {
  it('keeps a failure while a retry runs, until the retry answers', () => {
    // React Query puts a query that never succeeded back to pending, error cleared, on refetch.
    expect(
      modelCatalogStatus(query({ isFetching: true, errorUpdatedAt: 1000 })),
    ).toBe('error');
    expect(
      modelCatalogStatus(query({ isError: true, errorUpdatedAt: 1000 })),
    ).toBe('error');
  });

  it('is loading on the first attempt and ready once a catalogue arrived', () => {
    expect(modelCatalogStatus(query({ isFetching: true }))).toBe('loading');
    expect(
      modelCatalogStatus(
        query({ data: { models: [] }, dataUpdatedAt: 2000, isFetching: true }),
      ),
    ).toBe('ready');
  });
});
