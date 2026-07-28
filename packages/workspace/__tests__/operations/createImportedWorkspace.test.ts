import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BaseNode } from '@repo/engine/nodes';
import { WorkspaceDoc } from '../../src/doc/WorkspaceDoc';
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
