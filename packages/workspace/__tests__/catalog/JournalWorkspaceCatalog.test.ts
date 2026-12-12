import { describe, expect, it } from 'vitest';
import {
  createLocalWorkspaceCatalog,
  getLocalWorkspaceCatalogBinding,
} from '../../src/catalog';
import { defineWorkspaceCatalogContract } from './_WorkspaceCatalog.contract';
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
  it('durably renames and trashes a workspace while keeping the reopened library isolated', async () => {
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
    const resourceKey = 'shared';
    catalog = await createLocalWorkspaceCatalog({
      storage: rig.storage,
      values: rig.values,
      resourceKey,
    });
    const isolatedRig = durableStorageRig('two');
    const isolated = await createLocalWorkspaceCatalog({
      storage: isolatedRig.storage,
      values: isolatedRig.values,
      resourceKey,
    });
    try {
      expect(await catalog.getLocalIdentity()).toEqual(identity);
      expect(await isolated.getLocalIdentity()).not.toEqual(identity);
      expect(await catalog.getWorkspace(workspace.id)).toMatchObject({
        name: 'Durable',
      });
      expect(await isolated.getWorkspace(workspace.id)).toBeNull();
    } finally {
      await isolated.destroy();
    }
    await catalog.trashWorkspace(workspace.id, identity.userId, 3);
    await catalog.destroy();
    catalog = await createLocalWorkspaceCatalog({
      storage: rig.storage,
      values: rig.values,
    });
    expect(await catalog.getWorkspace(workspace.id)).toBeNull();
    await catalog.destroy();
  });
  it('marks a file edited durably, moving its modified time only forward', async () => {
    const rig = durableStorageRig('edited');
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
    const at = workspace.updatedAt + 1_000;
    await catalog.markEdited!(workspace.id, identity.userId, at);
    await catalog.markEdited!(workspace.id, identity.userId, at - 500);
    await catalog.destroy();
    catalog = await createLocalWorkspaceCatalog({
      storage: rig.storage,
      values: rig.values,
    });
    expect(await catalog.getWorkspace(workspace.id)).toMatchObject({
      updatedAt: at,
      updatedBy: identity.userId,
      name: workspace.name,
    });
    await catalog.destroy();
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
