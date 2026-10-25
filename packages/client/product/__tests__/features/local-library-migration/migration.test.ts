import {
  createLocalWorkspaceCatalog,
  WorkspaceDoc,
  installWorkspaceImageStoreProvider,
} from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import { computeImageHash } from '@repo/shared';
import { afterEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { inspectLegacyLocalLibrary } from '@/features/local-library-migration/migrationManifest';
import { migrateLegacyLocalLibrary } from '@/features/local-library-migration/migration';
import { localLibraryFixture } from '../workspace-runtime/_library';
import { withBrowserPersistenceMigration } from '@repo/workspace/persistence';
const names = new Set<string>();
async function readUpdates(name: string): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(name);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result,
        tx = db.transaction('updates', 'readonly'),
        request = tx.objectStore('updates').getAll();
      tx.oncomplete = () => {
        db.close();
        resolve(request.result);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}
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
  installWorkspaceImageStoreProvider(null);
  for (const name of names)
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  names.clear();
});
async function legacy(trashed = true) {
  const actual = await WorkspaceDoc.createEphemeral({
    workspaceId: 'same-id',
    backend: 'yjs',
    imageStore: null,
  });
  actual.tokenStore.addSet({
    id: 'legacy-set',
    name: 'Legacy tokens',
    tokens: {},
  });
  actual.addFont({
    id: 'font',
    family: 'Legacy font',
    weight: 400,
    italic: false,
    bytes: new Uint8Array([1, 0, 2]),
  });
  actual.addImage('image', new Uint8Array([255, 7, 0]));
  const text = createNode(
    'text',
    {},
    { content: { textContent: 'Legacy body preserved' } },
  );
  actual.getPages()[0]!.sceneGraph.addNode(text);
  expect(
    actual.pluginData.writePrivate({
      targetId: text.id,
      pluginId: 'plugin.legacy',
      key: 'binary',
      value: '[0,255,3]',
    }).ok,
  ).toBe(true);
  actual.ydoc
    .getMap('editingSessions')
    .set('legacy-extension', {
      primary: '#abc',
      dark: { color: 'primary' },
      bytes: new Uint8Array([0, 255, 3]),
    });
  const doc = new Y.Doc();
  Y.applyUpdate(doc, actual.captureSnapshot().update);
  await actual.destroy();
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
  doc.getMap('editingSessions').set('changed', true);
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
it('refuses a compact sibling instead of migrating the stale Yjs copy and leaves both sources intact', async () => {
  const { doc } = await legacy();
  const resourceName = 'designer-workspace-same-id:compact-resources';
  const resources = new Y.Doc();
  resources.getMap('images').set('compact-image', new Uint8Array([9, 8, 7]));
  await seed(resourceName, resources);
  const before = await readUpdates('designer-workspace-same-id');
  const compactBefore = await readUpdates(resourceName);
  try {
    await expect(inspectLegacyLocalLibrary()).rejects.toThrow(
      /compact|unsupported.*format/i,
    );
    expect(await readUpdates('designer-workspace-same-id')).toEqual(before);
    expect(await readUpdates(resourceName)).toEqual(compactBefore);
  } finally {
    doc.destroy();
    resources.destroy();
  }
});
it('refuses an unsupported workspace schema without rewriting the original updates', async () => {
  const { doc } = await legacy();
  doc.getMap('meta').set('storeVersion', 999);
  await seed('designer-workspace-same-id', doc);
  const before = await readUpdates('designer-workspace-same-id');
  try {
    await expect(inspectLegacyLocalLibrary()).rejects.toThrow(
      /unsupported|schema/i,
    );
    expect(await readUpdates('designer-workspace-same-id')).toEqual(before);
  } finally {
    doc.destroy();
  }
});
it('refuses an unknown future workspace root without discarding it from the source', async () => {
  const { doc } = await legacy();
  doc.getMap('future-unknown').set('private', new Uint8Array([1, 2, 3]));
  await seed('designer-workspace-same-id', doc);
  const before = await readUpdates('designer-workspace-same-id');
  try {
    await expect(inspectLegacyLocalLibrary()).rejects.toThrow(
      /unsupported|unknown.*root/i,
    );
    expect(await readUpdates('designer-workspace-same-id')).toEqual(before);
  } finally {
    doc.destroy();
  }
});
it('refuses legacy external image references without consulting cloud storage or changing source data', async () => {
  const { doc } = await legacy();
  const current = await WorkspaceDoc.createEphemeralFromSnapshot({
    workspaceId: 'same-id',
    update: Y.encodeStateAsUpdate(doc),
    revision: 'legacy',
  });
  current
    .getPages()[0]!
    .sceneGraph.addNode(
      createNode('image', {
        image: {
          src: computeImageHash(new Uint8Array([7, 0, 7])),
          fit: 'cover',
        },
      }),
    );
  await seed('designer-workspace-same-id', current.ydoc);
  const before = await readUpdates('designer-workspace-same-id');
  const cloud = vi.fn(() => null);
  installWorkspaceImageStoreProvider(cloud);
  try {
    await expect(inspectLegacyLocalLibrary()).rejects.toThrow(
      /image|external|self-contained/i,
    );
    expect(cloud).not.toHaveBeenCalled();
    expect(await readUpdates('designer-workspace-same-id')).toEqual(before);
  } finally {
    await current.destroy();
    doc.destroy();
  }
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
