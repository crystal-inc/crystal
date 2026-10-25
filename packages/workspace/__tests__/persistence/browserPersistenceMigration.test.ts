import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { Persistence } from '../../src/persistence/Persistence';
import { withBrowserPersistenceMigration } from '../../src/persistence/browserPersistenceMigration';
it('current source authors refuse migration and migration refuses new source authors', async () => {
  const name = `migration-lock-${crypto.randomUUID()}`;
  const doc = new Y.Doc();
  const owner = new Persistence(name, doc);
  await owner.whenSynced();
  await expect(
    withBrowserPersistenceMigration([name], async () => {}),
  ).rejects.toThrow('Close open');
  await owner.destroy();
  doc.destroy();
  await withBrowserPersistenceMigration([name], async () => {
    expect(() => new Persistence(name, new Y.Doc())).toThrow('being imported');
  });
  const request = indexedDB.deleteDatabase(name);
  await new Promise<void>((resolve, reject) => {
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
});
