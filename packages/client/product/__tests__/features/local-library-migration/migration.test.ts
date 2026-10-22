import { createLocalWorkspaceCatalog } from '@repo/workspace';
import { afterEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { inspectLegacyLocalLibrary } from '@/features/local-library-migration/migrationManifest';
import { migrateLegacyLocalLibrary } from '@/features/local-library-migration/migration';
import { localLibraryFixture } from '../workspace-runtime/_library';
import { withBrowserPersistenceMigration } from '@repo/workspace/persistence';
const names = new Set<string>();
async function seed(
  name: string,
  doc: Y.Doc,
  custom: Record<string, unknown> = {},
) {
  names.add(name);
  return new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('updates', { autoIncrement: true });
      request.result.createObjectStore('custom');
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(['updates', 'custom'], 'readwrite');
      tx.objectStore('updates').add(Y.encodeStateAsUpdate(doc));
      Object.entries(custom).forEach(([key, value]) =>
        tx.objectStore('custom').put(value, key),
      );
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
  });
}
afterEach(async () => {
  for (const name of names)
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  names.clear();
});
async function legacy(trashed = true) {
  const doc = new Y.Doc();
  doc.getMap('plugin-data').set('private', new Uint8Array([0, 255, 3]));
  doc.getMap('tokens').set('primary', '#abc');
  doc.getMap('themes').set('dark', { color: 'primary' });
  doc.getMap('fonts').set('font', { bytes: new Uint8Array([1, 0, 2]) });
  doc.getMap('images').set('image', new Uint8Array([255, 7, 0]));
  doc.getArray('pages').push([{ id: 'page', groups: [{ id: 'group' }] }]);
  names.add('designer-workspace-catalog-v1');
  const ids = ['legacy-user', 'team', 'project', 'same-id'];
  const catalog = await createLocalWorkspaceCatalog({
    generateId: () => ids.shift()!,
  });
  const identity = await catalog.getLocalIdentity();
  const team = await catalog.getCurrentTeam();
  const [file] = await catalog.listWorkspaces({
    kind: 'project',
    teamId: team!.id,
    projectId: (await catalog.listProjects(team!.id))[0]!.id,
  });
  if (trashed) await catalog.trashWorkspace(file!.id, identity.userId, 123);
  await catalog.destroy();
  await seed('designer-workspace-same-id', doc);
  return { doc, catalog, workspaceId: file!.id };
}
it.each([false, true])(
  'migration_keeps_original_and_deduplicates full Yjs roots, bytes and catalog order (trash=%s)',
  async (trashed) => {
    const { doc, workspaceId } = await legacy(trashed);
    const manifest = (await inspectLegacyLocalLibrary())!;
    expect(manifest.sourceIdentity).toBe('legacy-user');
    const target = await localLibraryFixture(undefined, false).host.open(
      'test-user',
    );
    const claim = {
      sourceId: manifest.sourceId,
      sourceRevision: manifest.revision,
      accountId: 'test-user',
      confirmed: true as const,
      closedOtherInstances: true as const,
    };
    const input = {
      manifest,
      target,
      claim,
      signal: new AbortController().signal,
    };
    const receipt = await migrateLegacyLocalLibrary(input);
    const again = await migrateLegacyLocalLibrary(input);
    expect(again).toEqual(receipt);
    const read = await target.journal.load('same-id');
    expect(read.updates).toHaveLength(1);
    const reopened = new Y.Doc();
    for (const update of read.updates) Y.applyUpdate(reopened, update);
    expect(Y.encodeStateAsUpdate(reopened)).toEqual(Y.encodeStateAsUpdate(doc));
    expect(await inspectLegacyLocalLibrary()).toEqual(manifest);
    const reopenedCatalog = await createLocalWorkspaceCatalog({
      storage: target.storage,
      values: target.values,
    });
    expect((await reopenedCatalog.getWorkspace(workspaceId))?.id ?? null).toBe(
      trashed ? null : workspaceId,
    );
    const catalogState = new Y.Doc();
    for (const update of (await target.journal.load('catalog')).updates)
      Y.applyUpdate(catalogState, update);
    expect(
      catalogState
        .getMap<Y.Map<unknown>>('workspaces')
        .get(workspaceId)!
        .get('record'),
    ).toMatchObject({ trashedAt: trashed ? 123 : null });
    catalogState.destroy();
    expect(
      await reopenedCatalog.listProjects(
        (await reopenedCatalog.getCurrentTeam())!.id,
      ),
    ).toHaveLength(1);
    const [project] = await reopenedCatalog.listProjects(
      (await reopenedCatalog.getCurrentTeam())!.id,
    );
    expect(
      await reopenedCatalog.listWorkspaces({
        kind: 'project',
        teamId: project!.teamId,
        projectId: project!.id,
      }),
    ).toHaveLength(trashed ? 0 : 1);
    await reopenedCatalog.destroy();
    // Opening the imported catalog may legitimately append bootstrap clocks.
    expect(await migrateLegacyLocalLibrary(input)).toEqual(receipt);
    await target.close();
  },
);
it('requires an explicit claim and refuses a source that changed after inspection', async () => {
  const { doc } = await legacy();
  const manifest = (await inspectLegacyLocalLibrary())!;
  const target = await localLibraryFixture(undefined, false).host.open(
    'test-user',
  );
  const claim = {
    sourceId: manifest.sourceId,
    sourceRevision: manifest.revision,
    accountId: 'test-user',
    confirmed: true as const,
    closedOtherInstances: true as const,
  };
  await expect(
    migrateLegacyLocalLibrary({
      manifest,
      target,
      claim: { ...claim, accountId: 'other' },
      signal: new AbortController().signal,
    }),
  ).rejects.toThrow('claim');
  doc.getMap('tokens').set('primary', 'changed');
  await seed('designer-workspace-same-id', doc);
  await expect(
    migrateLegacyLocalLibrary({
      manifest,
      target,
      claim,
      signal: new AbortController().signal,
    }),
  ).rejects.toThrow('changed');
  await target.close();
});
it('does not inspect hosted acquisition caches or invent a legacy database', async () => {
  await seed('designer-hosted-workspace-catalog-v1-account', new Y.Doc());
  expect(await inspectLegacyLocalLibrary()).toBeNull();
  const databases = await indexedDB.databases();
  expect(
    databases.some((db) => db.name === 'designer-workspace-catalog-v1'),
  ).toBe(false);
});
it('rejects simultaneous migration while the source is exclusively owned', async () => {
  await legacy();
  const manifest = (await inspectLegacyLocalLibrary())!;
  await withBrowserPersistenceMigration(
    manifest.documents.map((doc) => doc.database),
    async () => {
      await expect(
        withBrowserPersistenceMigration(
          manifest.documents.map((doc) => doc.database),
          async () => {},
        ),
      ).rejects.toThrow('open');
    },
  );
});

it.each([
  'before append',
  'after append',
  'before receipt',
  'after publication',
] as const)(
  'resumes an interrupted copy without duplicate documents: %s',
  async (barrier) => {
    await legacy();
    const manifest = (await inspectLegacyLocalLibrary())!;
    const target = await localLibraryFixture(undefined, false).host.open(
      'test-user',
    );
    const claim = {
      sourceId: manifest.sourceId,
      sourceRevision: manifest.revision,
      accountId: 'test-user',
      confirmed: true as const,
      closedOtherInstances: true as const,
    };
    const input = {
      manifest,
      target,
      claim,
      signal: new AbortController().signal,
    };
    if (barrier === 'before append' || barrier === 'after append') {
      const append = target.journal.append;
      vi.spyOn(target.journal, 'append').mockImplementationOnce(
        async (entry) => {
          if (barrier === 'after append') await append(entry);
          throw Error('Interrupted');
        },
      );
    } else if (barrier === 'before receipt') {
      const put = target.values.put;
      let interrupted = false;
      vi.spyOn(target.values, 'put').mockImplementation(async (key, value) => {
        if (!interrupted && key.endsWith(':same-id')) {
          interrupted = true;
          throw Error('Interrupted');
        }
        await put(key, value);
      });
    } else {
      const publish = target.storage.markPublished;
      vi.spyOn(target.storage, 'markPublished').mockImplementationOnce(
        async (reservation) => {
          await publish(reservation);
          throw Error('Interrupted');
        },
      );
    }
    await expect(migrateLegacyLocalLibrary(input)).rejects.toThrow(
      'Interrupted',
    );
    await migrateLegacyLocalLibrary(input);
    expect((await target.journal.load('same-id')).updates).toHaveLength(1);
    expect(await inspectLegacyLocalLibrary()).toEqual(manifest);
    await target.close();
  },
);
it('cancellation after a native commit keeps the source and permits a receipt-based retry', async () => {
  await legacy();
  const manifest = (await inspectLegacyLocalLibrary())!;
  const target = await localLibraryFixture(undefined, false).host.open(
    'test-user',
  );
  const stop = new AbortController();
  const append = target.journal.append;
  vi.spyOn(target.journal, 'append').mockImplementationOnce(async (entry) => {
    const result = await append(entry);
    stop.abort();
    return result;
  });
  const claim = {
    sourceId: manifest.sourceId,
    sourceRevision: manifest.revision,
    accountId: 'test-user',
    confirmed: true as const,
    closedOtherInstances: true as const,
  };
  await expect(
    migrateLegacyLocalLibrary({ manifest, target, claim, signal: stop.signal }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  await migrateLegacyLocalLibrary({
    manifest,
    target,
    claim,
    signal: new AbortController().signal,
  });
  expect((await target.journal.load('same-id')).updates).toHaveLength(1);
  expect(await inspectLegacyLocalLibrary()).toEqual(manifest);
  await target.close();
});
