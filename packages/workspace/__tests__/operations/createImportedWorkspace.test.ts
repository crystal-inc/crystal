import * as Y from 'yjs';
import {
  installLocalMutationGuard,
  LocalMutationDeniedError,
} from '@repo/engine/scene';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BaseNode } from '@repo/engine/nodes';
import { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';
import {
  claimImportHandoff,
  createImportedWorkspace,
} from '../../src/operations/createImportedWorkspace';
import { insertNodeForest } from '../../src/operations/insertNodeForest';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import { workspaceDbName } from '../../src/persistence/types';

const workspaceIds = new Set<string>();

function makeRect(id: string, parentId: string | null = null): BaseNode {
  return {
    id,
    type: 'rect',
    name: 'Rect',
    parentId,
    components: {
      transform: {
        x: 10,
        y: 10,
        width: 100,
        height: 50,
        rotation: 0,
      },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    },
  };
}

function options(
  workspaceId: string,
  register: () => Promise<void> = async () => undefined,
) {
  workspaceIds.add(workspaceId);
  return {
    workspaceId,
    workspaceName: 'example.com',
    register,
  };
}

async function deleteDatabase(name: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () =>
      reject(request.error ?? new Error(`Failed to delete ${name}`));
  });
}

async function databaseExists(name: string): Promise<boolean> {
  const databases = await indexedDB.databases();
  return databases.some((database) => database.name === name);
}

afterEach(async () => {
  await Promise.all(
    [...workspaceIds].map((workspaceId) =>
      deleteDatabase(workspaceDbName(workspaceId)),
    ),
  );
  workspaceIds.clear();
});

describe('createImportedWorkspace', () => {
  it('refuses a native document factory without its native namespace before any browser reservation', async () => {
    const register = vi.fn(async () => {}),
      populate = vi.fn(async () => {});
    const acquireDocument = vi.fn(async () => {
      throw Error('Must not acquire');
    });
    const id = 'native-factory-without-storage';
    const operation = createImportedWorkspace(
      { ...options(id, register), acquireDocument },
      populate,
    ).then((result) => {
      result.dispose();
      return result;
    });
    await expect(operation).rejects.toThrow(/native.*namespace/i);
    expect(register).not.toHaveBeenCalled();
    expect(populate).not.toHaveBeenCalled();
    expect(acquireDocument).not.toHaveBeenCalled();
    expect(await databaseExists(workspaceDbName(id))).toBe(false);
  });
  it('uses the supplied canonical workspace id', async () => {
    const { workspaceId, dispose } = await createImportedWorkspace(
      options('canonical-import-id'),
      async () => undefined,
    );

    expect(workspaceId).toBe('canonical-import-id');
    dispose();
  });

  it('registers only after successful document population', async () => {
    const order: string[] = [];

    const result = await createImportedWorkspace(
      options('registered-after-populate', async () => {
        order.push('register');
      }),
      async () => {
        order.push('populate');
      },
    );

    expect(order).toEqual(['populate', 'register']);
    result.dispose();
  });

  it('does not register when population fails', async () => {
    const register = vi.fn(async () => undefined);

    await expect(
      createImportedWorkspace(
        options('failed-population', register),
        async () => {
          throw new Error('populate boom');
        },
      ),
    ).rejects.toThrow('populate boom');

    expect(register).not.toHaveBeenCalled();
  });

  it('deletes populated document data when registration fails', async () => {
    await expect(
      createImportedWorkspace(
        options('failed-registration', async () => {
          throw new Error('register boom');
        }),
        async (doc) => {
          const page = doc.getPages()[0]!;
          await new WorkspaceActionRunner(doc).run('Import', (mutation) => {
            insertNodeForest(mutation.scene(page.id), [makeRect('orphan')]);
          });
        },
      ),
    ).rejects.toThrow('register boom');

    await expect(
      databaseExists(workspaceDbName('failed-registration')),
    ).resolves.toBe(false);
    const reopened = await WorkspaceDoc.open({
      workspaceId: 'failed-registration',
    });
    try {
      expect(
        reopened.getPages()[0]!.sceneGraph.getNode('orphan'),
      ).toBeUndefined();
    } finally {
      await reopened.destroy();
    }
  });

  it('rejects an id collision without modifying or deleting existing content', async () => {
    const workspaceId = 'existing-content-collision';
    workspaceIds.add(workspaceId);
    const existing = await WorkspaceDoc.open({ workspaceId });
    const existingPage = existing.getPages()[0]!;
    await new WorkspaceActionRunner(existing).run(
      'Existing marker',
      (mutation) => {
        insertNodeForest(mutation.scene(existingPage.id), [
          makeRect('existing-marker'),
        ]);
      },
    );
    await existing.destroy();
    const register = vi.fn(async () => {
      throw new Error('catalog duplicate');
    });
    const populate = vi.fn(async (doc: WorkspaceDoc) => {
      const page = doc.getPages()[0]!;
      await new WorkspaceActionRunner(doc).run(
        'Intruding import',
        (mutation) => {
          insertNodeForest(mutation.scene(page.id), [makeRect('intruder')]);
        },
      );
    });

    await expect(
      createImportedWorkspace(options(workspaceId, register), populate),
    ).rejects.toThrow('already exists');

    expect(populate).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
    await expect(databaseExists(workspaceDbName(workspaceId))).resolves.toBe(
      true,
    );
    const reopened = await WorkspaceDoc.open({ workspaceId });
    try {
      const scene = reopened.getPages()[0]!.sceneGraph;
      expect(scene.getNode('existing-marker')).toBeDefined();
      expect(scene.getNode('intruder')).toBeUndefined();
    } finally {
      await reopened.destroy();
    }
  });

  it('grants only one concurrent import ownership of a canonical id', async () => {
    let allowFirstPopulate!: () => void;
    let markFirstStarted!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      markFirstStarted = resolve;
    });
    const populateGate = new Promise<void>((resolve) => {
      allowFirstPopulate = resolve;
    });
    const firstAttempt = createImportedWorkspace(
      options('concurrent-import-owner'),
      async () => {
        markFirstStarted();
        await populateGate;
      },
    );
    await firstStarted;
    const secondPopulate = vi.fn(async () => undefined);

    try {
      await expect(
        createImportedWorkspace(
          options('concurrent-import-owner'),
          secondPopulate,
        ),
      ).rejects.toThrow('already exists');
    } finally {
      allowFirstPopulate();
    }

    const firstResult = await firstAttempt;
    expect(secondPopulate).not.toHaveBeenCalled();
    firstResult.dispose();
  });

  it('holds the doc warm until the editor claims the handoff', async () => {
    const { workspaceId } = await createImportedWorkspace(
      options('warm-handoff'),
      async (doc) => {
        const page = doc.getPages()[0]!;
        await new WorkspaceActionRunner(doc).run('Import', (mutation) => {
          insertNodeForest(mutation.scene(page.id), [makeRect('r1')]);
        });
      },
    );

    const reopened = await WorkspaceDoc.open({
      workspaceId,
      workspaceName: 'example.com',
    });
    claimImportHandoff(workspaceId);
    try {
      const page = reopened.getPages()[0]!;
      expect(page.sceneGraph.getNode('r1')).toBeDefined();
      expect(page.sceneGraph.getAllNodes().size).toBe(1);
    } finally {
      await reopened.destroy();
    }
  });
});

it('separates imports and handoff cleanup for identical resource IDs in different hosted cache identities', async () => {
  const id = 'same-hosted-id';
  const retiredA = vi.fn(),
    retiredB = vi.fn();
  const first = await createImportedWorkspace(
    { ...options(id), cacheKey: 'account-A', prepare: async () => retiredA },
    async () => undefined,
  );
  const second = await createImportedWorkspace(
    { ...options(id), cacheKey: 'account-B', prepare: async () => retiredB },
    async () => undefined,
  );
  try {
    expect(await databaseExists(workspaceDbName(id, 'account-A'))).toBe(true);
    expect(await databaseExists(workspaceDbName(id, 'account-B'))).toBe(true);
    expect(await databaseExists(workspaceDbName(id))).toBe(false);
    claimImportHandoff(id, 'account-A');
    expect(retiredA).toHaveBeenCalledOnce();
    expect(retiredB).not.toHaveBeenCalled();
    first.dispose();
    expect(retiredA).toHaveBeenCalledOnce();
    claimImportHandoff(id, 'account-B');
    expect(retiredB).toHaveBeenCalledOnce();
  } finally {
    first.dispose();
    second.dispose();
    await deleteDatabase(workspaceDbName(id, 'account-A'));
    await deleteDatabase(workspaceDbName(id, 'account-B'));
  }
});
it('failed hosted population retires its guard and deletes only its own cache', async () => {
  const id = 'failed-hosted-id';
  const retire = vi.fn();
  const kept = await createImportedWorkspace(
    { ...options(id), cacheKey: 'kept' },
    async () => undefined,
  );
  try {
    await expect(
      createImportedWorkspace(
        { ...options(id), cacheKey: 'failed', prepare: async () => retire },
        async () => {
          throw new Error('refused');
        },
      ),
    ).rejects.toThrow('refused');
    expect(retire).toHaveBeenCalledOnce();
    expect(await databaseExists(workspaceDbName(id, 'kept'))).toBe(true);
    expect(await databaseExists(workspaceDbName(id, 'failed'))).toBe(false);
  } finally {
    kept.dispose();
    await deleteDatabase(workspaceDbName(id, 'kept'));
  }
});

it('temporary import cleanup cannot remove a newer editor guard and retired import handles still accept genuine remote updates', async () => {
  const id = 'owned-guard-import';
  workspaceIds.add(id);
  const result = await createImportedWorkspace(
    {
      workspaceId: id,
      workspaceName: 'Guarded',
      register: async () => {},
      prepare: async (doc) => {
        let retired = false;
        installLocalMutationGuard(doc.ydoc, () => {
          if (retired) throw new LocalMutationDeniedError('retired');
        });
        return () => {
          retired = true;
        };
      },
    },
    async () => {},
  );
  const doc = await WorkspaceDoc.open({ workspaceId: id });
  let allow = true;
  const releaseEditor = installLocalMutationGuard(doc.ydoc, () => {
    if (!allow) throw new LocalMutationDeniedError('editor denied');
  });
  result.dispose();
  expect(() => doc.renamePage(doc.getPages()[0]!.id, 'Editor')).not.toThrow();
  allow = false;
  expect(() => doc.renamePage(doc.getPages()[0]!.id, 'Denied')).toThrow(
    'editor denied',
  );
  const remote = new Y.Doc();
  remote.getMap('remote-proof').set('value', 'canonical');
  Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(remote), 'server');
  expect(doc.ydoc.getMap('remote-proof').get('value')).toBe('canonical');
  remote.destroy();
  releaseEditor();
  await doc.destroy();
});
