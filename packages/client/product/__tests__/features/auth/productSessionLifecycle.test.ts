import { expect, it, vi } from 'vitest';
import { createProductSessionLifecycle } from '@/features/auth/productSessionLifecycle';
it('retains a failed writer for retry and drains before forgetting local authority', async () => {
  const events: string[] = [];
  const retire = vi.fn(async () => {
    events.push('write');
    if (retire.mock.calls.length === 1) throw Error('disk full');
  });
  const lifecycle = createProductSessionLifecycle(async () => {
    events.push('forget');
  });
  lifecycle.retain(retire);
  await expect(lifecycle.drain()).rejects.toThrow('disk full');
  await lifecycle.beforeChange();
  expect(events).toEqual(['write', 'write', 'forget']);
  expect(lifecycle.getSnapshot().allowOffline).toBe(false);
  lifecycle.afterChange();
  lifecycle.verified();
  expect(lifecycle.getSnapshot().allowOffline).toBe(true);
});
it('cannot forget or advance an account while admitted writes still fail', async () => {
  const forget = vi.fn(async () => {});
  const lifecycle = createProductSessionLifecycle(forget);
  lifecycle.retain(async () => {
    throw Error('disk full');
  });
  await Promise.resolve();
  await Promise.resolve();
  await expect(lifecycle.beforeChange()).rejects.toThrow('disk full');
  expect(forget).not.toHaveBeenCalled();
});
it('keeps a failed retirement visible and lets a local transition drain without forgetting offline identity', async () => {
  const forget = vi.fn(async () => {});
  const lifecycle = createProductSessionLifecycle(forget);
  let failed = true;
  lifecycle.retain(async () => {
    if (failed) throw Error('DISK_FULL');
  });
  await expect(lifecycle.drain()).rejects.toThrow();
  expect(lifecycle.getSnapshot().error?.message).toBe('DISK_FULL');
  lifecycle.beginLocalChange();
  expect(lifecycle.getSnapshot().allowOffline).toBe(true);
  failed = false;
  await lifecycle.drain();
  expect(lifecycle.getSnapshot().error).toBeNull();
  expect(forget).not.toHaveBeenCalled();
  lifecycle.afterChange();
});
