import { AtomicError } from '@repo/workspace';
import { beforeEach, expect, it, vi } from 'vitest';

const observed = vi.hoisted(() => [] as unknown[]);
vi.mock('@/features/product-analytics/core/observe', () => ({
  observeProduct: (data: unknown) => observed.push(data),
}));

import {
  importJob,
  runImportJob,
} from '@/features/import-jobs/core/importJobs';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const outcome = (status: string) => ({
  type: 'output',
  kind: 'import',
  status,
});

beforeEach(() => {
  observed.length = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

it('shows a safe write failure without exposing the underlying diagnostic', async () => {
  const cause = Object.assign(new Error('private file path'), {
    userMessage: 'Local write limit exceeded.',
  });
  const job = runImportJob('limit', () =>
    Promise.reject(new AtomicError('Import', cause, true)),
  );
  await settle();
  expect(importJob('limit')).toMatchObject({
    status: 'failed',
    message: cause.userMessage,
  });
  job.cancel();
});

it('counts a job that ends after a failure as failed, once', async () => {
  const job = runImportJob('failed-then-ended', () =>
    Promise.reject(new Error('boom')),
  );
  await settle();
  expect(importJob('failed-then-ended')).toMatchObject({
    status: 'failed',
    message: 'Import failed',
  });
  job.cancel();
  job.cancel();
  expect(observed).toEqual([outcome('failed')]);
});

it('counts a job its owner ends before anything failed as cancelled', async () => {
  const owner = new AbortController();
  runImportJob('ended-running', () => new Promise(() => {}), {
    signal: owner.signal,
  });
  owner.abort();
  await settle();
  expect(observed).toEqual([outcome('cancelled')]);
});

it('counts a retried job that lands as succeeded only', async () => {
  let attempts = 0;
  runImportJob('retried', async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('boom');
  });
  await settle();
  const failed = importJob('retried');
  if (failed?.status === 'failed') failed.retry();
  await settle();
  expect(importJob('retried')).toBeUndefined();
  expect(observed).toEqual([outcome('succeeded')]);
});

it('finishes a retry after the content landed through the run, before succeeding', async () => {
  const calls: boolean[] = [];
  let finishing!: () => void;
  runImportJob('landed-then-failed', (_signal, landed, hasLanded) => {
    calls.push(hasLanded);
    if (hasLanded)
      return new Promise<void>((resolve) => {
        finishing = resolve;
      });
    landed();
    return Promise.reject(new Error('flush failed'));
  });
  await settle();
  const failed = importJob('landed-then-failed');
  if (failed?.status === 'failed') failed.retry();
  await settle();
  expect(calls).toEqual([false, true]);
  expect(importJob('landed-then-failed')?.status).toBe('importing');
  expect(observed).toEqual([]);
  finishing();
  await settle();
  expect(importJob('landed-then-failed')).toBeUndefined();
  expect(observed).toEqual([outcome('succeeded')]);
});
