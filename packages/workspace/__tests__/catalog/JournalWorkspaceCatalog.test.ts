import { describe, expect, it } from 'vitest';
import {
  createLocalWorkspaceCatalog,
  getLocalWorkspaceCatalogBinding,
} from '../../src/catalog';
import { defineWorkspaceCatalogContract } from './_WorkspaceCatalog.contract';
import { createJournalWorkspaceStorage } from '../../src/persistence/createJournalWorkspaceStorage';
import { createVersionedKeyedValueStore } from '../../src/persistence/KeyedValueStore';
import { durableStorageRig } from '../persistence/_durableStorageRig';
defineWorkspaceCatalogContract((scope) => {
  const rig = durableStorageRig(scope);
  let next = 0;
  return {
    open: () =>
      createLocalWorkspaceCatalog({
        storage: rig.storage,
        values: rig.values,
        resourceKey: scope,
        generateId: () => `${scope}-${++next}`,
      }),
  };
});
describe('journal catalog barriers', () => {
  it('refuses a native document lease factory without native catalog storage', async () => {
    const { vi } = await import('vitest');
    const acquireDocument = vi.fn(async () => {
      throw Error('Must not acquire');
    });
    const operation = createLocalWorkspaceCatalog({
      dbName: crypto.randomUUID(),
      acquireDocument,
    }).then(async (catalog) => {
      await catalog.destroy();
      return catalog;
    });
    await expect(operation).rejects.toThrow(/native.*storage/i);
    expect(acquireDocument).not.toHaveBeenCalled();
  });
  it('imports through the canonical storage lease after a joining facade releases its redundant lease', async () => {
    const { vi } = await import('vitest');
    const rig = durableStorageRig(crypto.randomUUID());
    const releaseOwner = vi.fn(async () => {});
    const owner = await createLocalWorkspaceCatalog({
      storage: rig.storage,
      values: rig.values,
      releaseStorage: releaseOwner,
    });
    let retired = false;
    const redundant = {
      ...rig.storage,
      reserve: async (...args: Parameters<typeof rig.storage.reserve>) => {
        if (retired) throw Error('LOCAL_LIBRARY_HANDLE_RETIRED');
        return rig.storage.reserve(...args);
      },
    };
    const joining = await createLocalWorkspaceCatalog({
      storage: redundant,
      values: rig.values,
      releaseStorage: async () => {
        retired = true;
      },
    });
    try {
      expect(retired).toBe(true);
      await owner.destroy();
      expect(releaseOwner).not.toHaveBeenCalled();
      const namespace = getLocalWorkspaceCatalogBinding(joining)!.storage;
      const reservation = await namespace.reserve(
        crypto.randomUUID(),
        'import',
      );
      await namespace.releaseOwned(reservation);
    } finally {
      await owner.destroy();
      await joining.destroy();
    }
    expect(releaseOwner).toHaveBeenCalledOnce();
  });
  it('returns rename and trash only after disk acknowledgement, including a reopen', async () => {
    const rig = durableStorageRig('barrier');
    let catalog = await createLocalWorkspaceCatalog({
      storage: rig.storage,
      values: rig.values,
    });
    const identity = await catalog.getLocalIdentity();
    const team = await catalog.getCurrentTeam();
    if (!team) throw new Error('Missing fixture team');
    const [project] = await catalog.listProjects(team.id);
    if (!project) throw new Error('Missing fixture project');
    const [workspace] = await catalog.listWorkspaces({
      kind: 'project',
      teamId: team.id,
      projectId: project.id,
    });
    if (!workspace) throw new Error('Missing seed');
    let resume!: () => void;
    rig.beforeAppend = () =>
      new Promise((resolve) => {
        resume = resolve;
      });
    let acknowledged = false;
    const rename = catalog
      .renameWorkspace({
        id: workspace.id,
        name: 'Durable',
        actorId: identity.userId,
        at: 2,
      })
      .then(() => {
        acknowledged = true;
      });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(acknowledged).toBe(false);
    rig.beforeAppend = undefined;
    resume();
    await rename;
    await catalog.destroy();
    catalog = await createLocalWorkspaceCatalog({
      storage: rig.storage,
      values: rig.values,
    });
    expect(await catalog.getWorkspace(workspace.id)).toMatchObject({
      name: 'Durable',
    });
    await catalog.trashWorkspace(workspace.id, identity.userId, 3);
    await catalog.destroy();
    catalog = await createLocalWorkspaceCatalog({
      storage: rig.storage,
      values: rig.values,
    });
    expect(await catalog.getWorkspace(workspace.id)).toBeNull();
    await catalog.destroy();
  });
  it('never pools two libraries under the same optional resource key', async () => {
    const one = durableStorageRig('one'),
      two = durableStorageRig('two');
    const first = await createLocalWorkspaceCatalog({
      storage: one.storage,
      values: one.values,
      resourceKey: 'shared',
    });
    const second = await createLocalWorkspaceCatalog({
      storage: two.storage,
      values: two.values,
      resourceKey: 'shared',
    });
    expect(await first.getLocalIdentity()).not.toEqual(
      await second.getLocalIdentity(),
    );
    await first.destroy();
    await second.destroy();
  });
  it('binary_values_survive_reopen and CAS conflicts rerun the local callback', async () => {
    const rig = durableStorageRig('bytes');
    const values = createVersionedKeyedValueStore(rig.versionedValues);
    await values.put('asset', new Uint8Array([0, 127, 255]));
    expect(
      await createVersionedKeyedValueStore(rig.versionedValues).get('asset'),
    ).toEqual(new Uint8Array([0, 127, 255]));
    await Promise.all(
      Array.from({ length: 12 }, () =>
        values.update<number, void>('count', (current) => ({
          value: (current ?? 0) + 1,
          result: undefined,
        })),
      ),
    );
    expect(await values.get('count')).toBe(12);
    expect(createJournalWorkspaceStorage).toBeTypeOf('function');
  });
});
it('retains and drains the exact unpublished catalog owner after an initial disk failure', async () => {
  const { vi } = await import('vitest');
  const rig = durableStorageRig(crypto.randomUUID());
  let available = false;
  rig.beforeAppend = async () => {
    if (!available) throw Error('DISK_FULL');
  };
  const release = vi.fn(async () => {});
  await expect(
    createLocalWorkspaceCatalog({
      storage: rig.storage,
      values: rig.values,
      releaseStorage: release,
    }),
  ).rejects.toThrow();
  expect(release).not.toHaveBeenCalled();
  available = true;
  const catalog = await createLocalWorkspaceCatalog({
    storage: rig.storage,
    values: rig.values,
  });
  await catalog.destroy();
  expect(release).toHaveBeenCalledTimes(1);
});
