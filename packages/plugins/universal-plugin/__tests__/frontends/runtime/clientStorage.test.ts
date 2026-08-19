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

/**
 * The quota is measured without `TextEncoder`, because a plugin's main thread is
 * not a browser and Figma's has none — constructing one at module scope threw
 * `ReferenceError: 'TextEncoder' is not defined` on import, killing every plugin
 * this SDK builds before its own code ran. Observed in Figma Desktop.
 *
 * These run in Node, where the real `TextEncoder` exists, so the count is pinned
 * against it rather than against a second hand-written expectation that could
 * drift the same way the first one would.
 */
describe('byte measurement without TextEncoder', () => {
  const reference = new TextEncoder();

  const HIGH_SURROGATE = String.fromCharCode(0xd800);
  const LOW_SURROGATE = String.fromCharCode(0xdc00);

  const cases: readonly (readonly [string, string])[] = [
    ['ascii', 'hello world'],
    ['empty', ''],
    ['two-byte latin', 'zażółć gęślą jaźń'],
    ['two-byte boundary', String.fromCharCode(0x7ff)],
    ['three-byte boundary', String.fromCharCode(0x800) + String.fromCharCode(0xffff)],
    ['cjk', '設計ツール'],
    ['surrogate pair, four bytes', '😀🎨'],
    ['pair beside plain text', 'a😀b'],
    ['lone high surrogate', `a${HIGH_SURROGATE}b`],
    ['lone low surrogate', `a${LOW_SURROGATE}b`],
    ['high surrogate at the very end', `a${HIGH_SURROGATE}`],
    ['reversed surrogates', `${LOW_SURROGATE}${HIGH_SURROGATE}`],
  ];

  it.each(cases)('counts %s exactly as TextEncoder does', async (_label, text) => {
    const port = makeFakeKVPort();
    // A zero cap rejects every value, and the error carries the measured length —
    // which is the number under test.
    const storage = createClientStorage(port, { maxValueBytes: 0 });

    // JSON.stringify is what the quota actually measures, so measure the same.
    const expected = reference.encode(JSON.stringify(text)).length;

    await expect(storage.setAsync('k', text)).rejects.toSatisfy(
      (error: unknown) => (error as ClientStorageQuotaError).byteLength === expected,
    );
  });
});
