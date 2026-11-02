import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { openDocumentImageCache } from '@/features/document-images/documentImageCache';

describe('Document image cache connection lifecycle', () => {
  it('releases its open connection when application storage is deleted', async () => {
    const indexedDB = new IDBFactory();
    const name = 'document-image-lifecycle';
    const cache = openDocumentImageCache({
      accountId: 'account',
      indexedDB,
      name,
    });
    await cache.write('workspace', 'image', new Uint8Array([1, 2, 3]));

    try {
      await expect(
        new Promise<void>((resolve, reject) => {
          const request = indexedDB.deleteDatabase(name);
          request.onsuccess = () => resolve();
          request.onerror = () => reject(request.error);
          request.onblocked = () =>
            reject(new Error('Image cache blocked storage deletion'));
        }),
      ).resolves.toBeUndefined();
      expect(await cache.read('workspace', 'image')).toBeNull();
      await cache.write('workspace', 'after-reset', new Uint8Array([4]));
      expect(await indexedDB.databases()).toEqual([]);
    } finally {
      cache.close();
    }
  });
});
