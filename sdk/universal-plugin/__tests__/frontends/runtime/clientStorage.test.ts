import { describe, it, expect } from 'vitest';
import {
  createClientStorage,
  ClientStorageQuotaError,
  CLIENT_STORAGE_MAX_VALUE_BYTES,
} from '../../../src/frontends/runtime/clientStorage';
import { makeFakeKVPort } from './_fakeSideChannels';

describe('createClientStorage (R5 neutral capability)', () => {
  it('round-trips get / set / keys / delete through the port', async () => {
    const port = makeFakeKVPort();
    const storage = createClientStorage(port);

    await storage.setAsync('theme', 'dark');
    await storage.setAsync('count', 3);

    expect(await storage.getAsync('theme')).toBe('dark');
    expect(await storage.getAsync('count')).toBe(3);
    expect((await storage.keysAsync()).sort()).toEqual(['count', 'theme']);

    await storage.deleteAsync('theme');
    expect(await storage.getAsync('theme')).toBeUndefined();
    expect(await storage.keysAsync()).toEqual(['count']);
  });

  it('exposes figma’s ~1 MB default per-value cap', () => {
    expect(CLIENT_STORAGE_MAX_VALUE_BYTES).toBe(1024 * 1024);
  });

  it('an over-cap setAsync REJECTS with a typed ClientStorageQuotaError (never-silent)', async () => {
    const port = makeFakeKVPort();
    const storage = createClientStorage(port, { maxValueBytes: 10 });

    await expect(storage.setAsync('big', 'x'.repeat(50))).rejects.toBeInstanceOf(ClientStorageQuotaError);
    // never-silent: the value must NOT have been written.
    expect(port.store.has('big')).toBe(false);
  });

  it('the quota error carries the key, byte length, and limit', async () => {
    const port = makeFakeKVPort();
    const storage = createClientStorage(port, { maxValueBytes: 10 });

    const err = await storage.setAsync('k', 'y'.repeat(40)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClientStorageQuotaError);
    const quota = err as ClientStorageQuotaError;
    expect(quota.key).toBe('k');
    expect(quota.limit).toBe(10);
    expect(quota.byteLength).toBeGreaterThan(10);
  });

  it('an under-cap value writes normally', async () => {
    const port = makeFakeKVPort();
    const storage = createClientStorage(port, { maxValueBytes: 100 });

    await storage.setAsync('ok', 'small');
    expect(await storage.getAsync('ok')).toBe('small');
  });
});
