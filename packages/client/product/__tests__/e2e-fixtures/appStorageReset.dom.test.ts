// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from 'vitest';
import { clearE2EApplicationStorage } from '@/features/e2e-fixtures/appStorageReset';
import { openDocumentImageCache } from '@/features/document-images/documentImageCache';
import { openSceneMirrorStore } from '@/features/editor/core/render-mirror/sceneMirrorStore';

function openDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
}

async function databaseNames(): Promise<string[]> {
  return (await indexedDB.databases())
    .map((database) => database.name)
    .filter((name): name is string => name !== undefined)
    .sort();
}

describe('clearE2EApplicationStorage', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('clears document caches while their account session is still mounted', async () => {
    const images = openDocumentImageCache({ accountId: 'account' });
    const mirrors = openSceneMirrorStore({ accountId: 'account' });
    await Promise.all([
      images.read('workspace', 'image'),
      mirrors.read('workspace'),
    ]);
    try {
      const result = await clearE2EApplicationStorage();
      expect(result.indexedDbDatabases).toBe(2);
      expect(await databaseNames()).toEqual([]);
      expect(await images.read('workspace', 'image')).toBeNull();
      expect(await mirrors.read('workspace')).toBeNull();
    } finally {
      images.close();
      mirrors.close();
    }
  });

  it('removes browser storage, every IndexedDB database, and every Cache Storage entry', async () => {
    localStorage.setItem('persisted-setting', 'value');
    sessionStorage.setItem('editing-memory', 'value');
    await openDatabase('designer-workspace-catalog-v1');
    await openDatabase('crystal-fonts');
    await openDatabase('future-app-cache');

    const deletedCaches: string[] = [];
    const cacheStorage = {
      keys: async () => ['font-responses', 'plugin-assets'],
      delete: async (name: string) => {
        deletedCaches.push(name);
        return true;
      },
    };

    const result = await clearE2EApplicationStorage({ cacheStorage });

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(await databaseNames()).toEqual([]);
    expect(deletedCaches).toEqual(['font-responses', 'plugin-assets']);
    expect(result).toEqual({
      indexedDbDatabases: 3,
      cacheStorageEntries: 2,
    });
  });
});
