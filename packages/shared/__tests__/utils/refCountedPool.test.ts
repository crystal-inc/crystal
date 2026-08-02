import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRefCountedPool } from '../../src/utils/refCountedPool';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('createRefCountedPool', () => {
  it('resolves a canceled release when the resource is reacquired before teardown', async () => {
    vi.useFakeTimers();
    const pool = createRefCountedPool<object>(100);
    const resource = {};
    const factory = vi.fn(async () => resource);
    const teardown = vi.fn();

    await expect(pool.acquire('resource', factory)).resolves.toBe(resource);
    const canceledRelease = pool.release('resource', teardown);
    const reacquired = pool.acquire('resource', factory);

    let canceledReleaseResolved = false;
    void canceledRelease.then(() => {
      canceledReleaseResolved = true;
    });
    await Promise.resolve();
    expect(canceledReleaseResolved).toBe(true);
    await canceledRelease;
    await expect(reacquired).resolves.toBe(resource);
    expect(teardown).not.toHaveBeenCalled();
    expect(factory).toHaveBeenCalledTimes(1);

    const finalRelease = pool.release('resource', teardown);
    await vi.advanceTimersByTimeAsync(100);
    await expect(finalRelease).resolves.toBeUndefined();
    expect(teardown).toHaveBeenCalledTimes(1);
  });

  it('resolves every pending release waiter when reacquire cancels teardown', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const pool = createRefCountedPool<object>(100);
    const resource = {};
    const teardown = vi.fn();
    await pool.acquire('resource', async () => resource);

    const firstRelease = pool.release('resource', teardown);
    const secondRelease = pool.release('resource', teardown);
    await expect(pool.acquire('resource', async () => resource)).resolves.toBe(
      resource,
    );

    await expect(Promise.all([firstRelease, secondRelease])).resolves.toEqual([
      undefined,
      undefined,
    ]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(teardown).not.toHaveBeenCalled();

    const finalRelease = pool.release('resource', teardown);
    await vi.advanceTimersByTimeAsync(100);
    await finalRelease;
    expect(teardown).toHaveBeenCalledTimes(1);
  });

  it('resolves release and permits a fresh resource after teardown rejects', async () => {
    vi.useFakeTimers();
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    const pool = createRefCountedPool<object>(100);
    const first = {};
    const second = {};
    const factory = vi
      .fn<() => Promise<object>>()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    const teardown = vi.fn(async () => {
      throw new Error('teardown failed');
    });

    await expect(pool.acquire('resource', factory)).resolves.toBe(first);
    const release = pool.release('resource', teardown);
    await vi.advanceTimersByTimeAsync(100);
    await expect(release).resolves.toBeUndefined();
    await expect(pool.acquire('resource', factory)).resolves.toBe(second);
    expect(report).toHaveBeenCalledTimes(1);
  });
});
