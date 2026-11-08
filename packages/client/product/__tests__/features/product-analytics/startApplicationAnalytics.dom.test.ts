import { expect, it, vi } from 'vitest';
import { startApplicationAnalytics } from '@/features/product-analytics/startApplicationAnalytics';
import { readLocalAnalytics } from '@/features/product-analytics/core/productAnalytics';

it('denies optional startup collection before React or authentication have mounted', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const stop = startApplicationAnalytics({
    platform: 'web',
    build: 'test',
    databaseName: crypto.randomUUID(),
  });
  window.dispatchEvent(
    new ErrorEvent('error', { error: new Error('private content') }),
  );
  const snapshot = await readLocalAnalytics();
  expect(snapshot?.events).toEqual([]);
  expect(JSON.stringify(snapshot)).not.toContain('private content');
  expect(fetch).not.toHaveBeenCalled();
  await stop();
  vi.unstubAllGlobals();
});
