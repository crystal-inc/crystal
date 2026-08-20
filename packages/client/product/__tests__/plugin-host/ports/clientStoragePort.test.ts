import { describe, it, expect } from 'vitest';
import type { KVPort } from '@crystal/universal-plugin/session';
import { createClientStoragePort } from '@/features/plugin-host/core/ports/clientStoragePort';

// IndexedDB is provided by `fake-indexeddb/auto` (product unit setup).

describe('clientStoragePort — per-plugin IndexedDB KV', () => {
  it('round-trips get / set / keys / delete', async () => {
    const kv: KVPort = createClientStoragePort(`p-${crypto.randomUUID()}`);

    expect(await kv.get('missing')).toBeUndefined();

    await kv.set('color', { r: 1, g: 2 });
    await kv.set('count', 3);
    expect(await kv.get('color')).toEqual({ r: 1, g: 2 });
    expect(await kv.get('count')).toBe(3);
    expect((await kv.keys()).sort()).toEqual(['color', 'count']);

    await kv.delete('color');
    expect(await kv.get('color')).toBeUndefined();
    expect(await kv.keys()).toEqual(['count']);
  });

  it('isolates keys per pluginId — two plugins never see each other', async () => {
    const suffix = crypto.randomUUID();
    const a = createClientStoragePort(`a-${suffix}`);
    const b = createClientStoragePort(`b-${suffix}`);

    await a.set('secret', 'from-a');
    await b.set('secret', 'from-b');

    // Same key name, different values — no cross-read.
    expect(await a.get('secret')).toBe('from-a');
    expect(await b.get('secret')).toBe('from-b');
    expect(await a.keys()).toEqual(['secret']);

    // Deleting in A leaves B untouched.
    await a.delete('secret');
    expect(await a.get('secret')).toBeUndefined();
    expect(await a.keys()).toEqual([]);
    expect(await b.get('secret')).toBe('from-b');
    expect(await b.keys()).toEqual(['secret']);
  });
});
