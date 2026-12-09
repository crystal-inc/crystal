import { describe, expect, it } from 'vitest';

import {
  PluginStorage,
  type PluginStorageBackend,
  type PluginStorageMutation,
} from '../../src/storage/PluginStorage';

class MemoryBackend implements PluginStorageBackend {
  readonly values = new Map<string, Map<string, Uint8Array>>();

  async read(namespace: string, key: string): Promise<Uint8Array | undefined> {
    return this.values.get(namespace)?.get(key)?.slice();
  }

  async keys(namespace: string): Promise<readonly string[]> {
    return [...(this.values.get(namespace)?.keys() ?? [])];
  }

  async mutate(
    namespace: string,
    mutation: PluginStorageMutation,
  ): Promise<'committed' | 'quota-exceeded'> {
    const current = new Map(this.values.get(namespace) ?? []);
    if (mutation.value === undefined) current.delete(mutation.key);
    else current.set(mutation.key, mutation.value.slice());
    const bytes = [...current].reduce(
      (total, [key, value]) =>
        total + new TextEncoder().encode(key).length + value.length,
      0,
    );
    if (bytes > mutation.maxTotalBytes || current.size > mutation.maxEntries)
      return 'quota-exceeded';
    this.values.set(namespace, current);
    return 'committed';
  }

  async clear(namespace: string): Promise<void> {
    this.values.delete(namespace);
  }
}

describe('PluginStorage', () => {
  it('derives identity host-side and never crosses plugin namespaces', async () => {
    const backend = new MemoryBackend();
    const storage = new PluginStorage(backend);
    const first = storage.forPlugin('plugin.first');
    const second = storage.forPlugin('plugin.second');

    expect(await first.set('token', new Uint8Array([1, 2]))).toEqual({
      ok: true,
    });
    expect(await second.get('token')).toEqual({ ok: true, value: undefined });
    expect(await first.get('token')).toEqual({
      ok: true,
      value: new Uint8Array([1, 2]),
    });
  });

  it('enforces key, value, entry and total quotas at the atomic backend boundary', async () => {
    const storage = new PluginStorage(new MemoryBackend(), {
      maxKeyBytes: 4,
      maxValueBytes: 3,
      maxEntries: 1,
      maxTotalBytes: 6,
    }).forPlugin('plugin.test');

    expect(await storage.set('toolong', new Uint8Array([1]))).toMatchObject({
      ok: false,
      error: { kind: 'InvalidKey' },
    });
    expect(await storage.set('a', new Uint8Array([1, 2, 3, 4]))).toMatchObject({
      ok: false,
      error: { kind: 'ValueTooLarge' },
    });
    expect(await storage.set('a', new Uint8Array([1, 2, 3]))).toEqual({
      ok: true,
    });
    expect(await storage.set('b', new Uint8Array([1]))).toMatchObject({
      ok: false,
      error: { kind: 'QuotaExceeded' },
    });
  });

  it('copies values and clears exactly one plugin namespace', async () => {
    const backend = new MemoryBackend();
    const storage = new PluginStorage(backend);
    const first = storage.forPlugin('plugin.first');
    const second = storage.forPlugin('plugin.second');
    const input = new Uint8Array([7]);
    await first.set('k', input);
    await second.set('k', new Uint8Array([8]));
    input[0] = 0;

    await first.clear();
    expect(await first.keys()).toEqual({ ok: true, value: [] });
    expect(await second.get('k')).toEqual({
      ok: true,
      value: new Uint8Array([8]),
    });
  });
});
