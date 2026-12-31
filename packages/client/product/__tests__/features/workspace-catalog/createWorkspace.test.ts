import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ProjectId,
  Workspace,
  WorkspaceId,
  WorkspaceLocation,
} from '@repo/workspace';
import { WorkspaceDoc, workspaceDbName } from '@repo/workspace';
import { claimImportHandoff } from '@repo/workspace/operations';
import {
  createWorkspace,
  registerImportedWorkspace,
} from '@/features/workspace-catalog';
import {
  createFakeWorkspaceCatalog,
  fakeTeamId,
  fakeUserId,
} from './_fakeCatalog';

const createdEvents = vi.hoisted(() => [] as unknown[]);
vi.mock(
  '@/features/product-analytics/core/productAnalytics',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    bindProductTracker: () => (data: unknown) => createdEvents.push(data),
  }),
);

const userId = fakeUserId;
const teamId = fakeTeamId;
const projectId = 'website-project' as ProjectId;
const createdWorkspaceIds = new Set<string>();

/**
 * The shared fake, plus the one thing only this suite needs: a record of the
 * workspaces it created, so `afterEach` can delete their IndexedDB databases.
 */
function makeCatalog() {
  const fake = createFakeWorkspaceCatalog();
  const create = fake.catalog.createWorkspace;
  fake.catalog.createWorkspace = vi.fn(async (input): Promise<Workspace> => {
    const workspace = await create(input);
    createdWorkspaceIds.add(workspace.id);
    return workspace;
  });
  return fake;
}

async function deleteDatabase(name: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () =>
      reject(request.error ?? new Error(`Failed to delete ${name}`));
  });
}

afterEach(async () => {
  // Release each warm creation handle; deletion then completes once its
  // pooled document closes the connection.
  for (const workspaceId of createdWorkspaceIds)
    claimImportHandoff(workspaceId);
  await Promise.all(
    [...createdWorkspaceIds].map((workspaceId) =>
      deleteDatabase(workspaceDbName(workspaceId)),
    ),
  );
  createdWorkspaceIds.clear();
  createdEvents.length = 0;
});

describe('workspace catalog application creation', () => {
  it('creates an Untitled workspace with exactly the injected canonical id', async () => {
    const fake = makeCatalog();
    const generateId = vi.fn(() => 'canonical-workspace-id');

    const workspace = await createWorkspace({
      catalog: fake.catalog,
      location: { kind: 'project', teamId, projectId },
      generateId,
      now: () => 42,
    });

    expect(workspace.id).toBe('canonical-workspace-id');
    expect(generateId).toHaveBeenCalledOnce();
    expect(createdEvents).toEqual([
      { type: 'document.created', origin: 'blank' },
    ]);
    expect(fake.catalog.createWorkspace).toHaveBeenCalledWith({
      id: 'canonical-workspace-id',
      name: 'Untitled',
      location: { kind: 'project', teamId, projectId },
      actorId: userId,
      at: 42,
    });
  });

  it('materializes a seeded local document before registering it', async () => {
    const fake = makeCatalog();
    const workspaceId = `created-${crypto.randomUUID()}`;
    const awaitAuthority = async () => 'await-authority' as const;
    let registeredPages: number | undefined;
    const create = fake.catalog.createWorkspace;
    fake.catalog.createWorkspace = vi.fn(async (input) => {
      const probe = await WorkspaceDoc.open({
        workspaceId: input.id,
        onFreshDocument: awaitAuthority,
      });
      registeredPages = probe.isAwaitingAuthority()
        ? 0
        : probe.getPages().length;
      await probe.destroy();
      return create(input);
    });

    await createWorkspace({
      catalog: fake.catalog,
      location: { kind: 'project', teamId, projectId },
      generateId: () => workspaceId,
    });

    const doc = await WorkspaceDoc.open({
      workspaceId,
      onFreshDocument: awaitAuthority,
    });
    claimImportHandoff(workspaceId);
    expect(registeredPages).toBe(1);
    expect(doc.isAwaitingAuthority()).toBe(false);
    expect(doc.getPages()).toHaveLength(1);
    await doc.destroy();
  });

  it.each([
    {
      label: 'seeded project',
      location: { kind: 'project', teamId, projectId },
    },
    {
      label: 'another project',
      location: {
        kind: 'project',
        teamId,
        projectId: 'other-project' as ProjectId,
      },
    },
  ] satisfies Array<{ label: string; location: WorkspaceLocation }>)(
    'registers a populated $label import at its requested location',
    async ({ location }) => {
      const fake = makeCatalog();
      const workspaceId = `${location.kind}-import-id` as WorkspaceId;
      let populatedId: string | undefined;

      const result = await registerImportedWorkspace({
        catalog: fake.catalog,
        workspaceName: 'Imported',
        location,
        generateId: () => workspaceId,
        now: () => 84,
        populate: async (doc) => {
          populatedId = doc.ydoc.getMap('meta').get('workspaceId') as string;
        },
      });

      expect(result.workspaceId).toBe(workspaceId);
      expect(populatedId).toBe(workspaceId);
      expect(fake.catalog.createWorkspace).toHaveBeenCalledWith({
        id: workspaceId,
        name: 'Imported',
        location,
        actorId: userId,
        at: 84,
      });
      result.dispose();
    },
  );

  it('does not create catalog metadata when import population fails', async () => {
    const fake = makeCatalog();

    await expect(
      registerImportedWorkspace({
        catalog: fake.catalog,
        location: { kind: 'project', teamId, projectId },
        workspaceName: 'Broken',
        generateId: () => 'failed-import-id' as WorkspaceId,
        populate: async () => {
          throw new Error('population failed');
        },
      }),
    ).rejects.toThrow('population failed');

    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  });
});

it.each(['prepare', 'populate'] as const)(
  'I2 local materialization retires after %s without registering and preserves owned cleanup',
  async (stage) => {
    const { materializeWorkspace } =
      await import('@/features/workspace-catalog/application/materializeWorkspace');
    const fake = makeCatalog();
    const id = `retired-local-${stage}`;
    createdWorkspaceIds.add(id);
    const retired = new Error('Original attempt retired');
    const cleanup = vi.fn();
    let current = true;
    let release!: () => void;
    const pause = () =>
      new Promise<void>((resolve) => {
        release = resolve;
      });
    const options = {
      catalog: fake.catalog,
      workspaceName: 'Retired',
      location: { kind: 'draft' as const, userId },
      generateId: () => id,
      assertCurrent: () => {
        if (!current) throw retired;
      },
      prepare: async () => {
        if (stage === 'prepare') await pause();
        return cleanup;
      },
      populate: async () => {
        if (stage === 'populate') await pause();
      },
    };
    const materializing = materializeWorkspace(options).catch(
      (error: unknown) => error,
    );
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    current = false;
    release();
    const result = await materializing;
    if (result && typeof result === 'object' && 'handoff' in result) {
      const handoff = result.handoff;
      if (
        handoff &&
        typeof handoff === 'object' &&
        'dispose' in handoff &&
        typeof handoff.dispose === 'function'
      )
        handoff.dispose();
    }
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
    expect(result).toBe(retired);
    expect(cleanup).toHaveBeenCalledOnce();
    expect(
      (await indexedDB.databases()).some(
        (db) => db.name === workspaceDbName(id),
      ),
    ).toBe(false);
  },
);
