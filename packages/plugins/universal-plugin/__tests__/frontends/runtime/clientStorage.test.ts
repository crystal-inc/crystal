import { describe, it, expect } from 'vitest';
import {
  createClientStorage,
  ClientStorageQuotaError,
  CLIENT_STORAGE_MAX_VALUE_BYTES,
} from '../../../src/frontends/runtime/clientStorage';
import { makeFakeKVPort } from './_fakeSideChannels';

describe('createClientStorage (R5 neutral capability)', () => {
  it('accepts a value within the UTF-8 quota and rejects an over-cap write with typed details', async () => {
    expect(CLIENT_STORAGE_MAX_VALUE_BYTES).toBe(1024 * 1024);
    const port = makeFakeKVPort();
    const storage = createClientStorage(port, { maxValueBytes: 10 });

    await storage.setAsync('ok', 'é'.repeat(4));
    expect(await storage.getAsync('ok')).toBe('é'.repeat(4));

    const error = await storage
      .setAsync('big', 'é'.repeat(5))
      .catch((error: unknown) => error);
    expect(error).toBeInstanceOf(ClientStorageQuotaError);
    expect(error).toMatchObject({ key: 'big', byteLength: 12, limit: 10 });
    expect(port.store.has('big')).toBe(false);
  });
});
