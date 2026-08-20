// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from 'vitest';
import { clearE2EApplicationStorage } from '@/features/e2e-fixtures/appStorageReset';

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
