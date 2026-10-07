import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  createLocalWorkspaceCatalog,
  type ProjectId,
  type TeamId,
  type UserId,
  type WorkspaceId,
} from '../../src';
import { WORKSPACE_CATALOG_ROOT_KEYS } from '../../src/catalog/catalogKeys';
import { Persistence } from '../../src/persistence/Persistence';
import { defineWorkspacePreviewRepositoryContract } from './_WorkspacePreviewRepository.contract';

const workspaceId = (value: string) => value as WorkspaceId;


/**
 * Every workspace lives in a project, so a placement needs one. A case gets its
 * OWN project rather than the bootstrap-seeded one, whose listing already holds
 * the seeded workspace and would report it beside the case's own.
 */
async function ownProject(
  catalog: Awaited<ReturnType<typeof createLocalWorkspaceCatalog>>,
  teamId: TeamId,
  actorId: UserId,
  key: string,
): Promise<ProjectId> {
  const project = await catalog.createProject({
    id: `${key}-project` as ProjectId,
    teamId,
    name: key,
    actorId,
    at: 0,
  });
  return project.id;
}

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => vi.unstubAllGlobals());

defineWorkspacePreviewRepositoryContract((scope) => {
  const dbName = `designer-workspace-preview:test:${scope}`;
  return {
    open: () =>
      createLocalWorkspaceCatalog({
        dbName,
        generateId: vi.fn<() => string>(() => crypto.randomUUID()),
      }),
    cleanup: () => deleteDatabase(dbName),
  };
});

describe('LocalWorkspacePreviewRepository', () => {
  it('uses crypto UUID namespaces when no deterministic namespace is injected', async () => {
    const dbName = 'designer-workspace-preview:test:crypto-namespace';
    const randomUUID = vi
      .spyOn(globalThis.crypto, 'randomUUID')
      .mockReturnValue('00000000-0000-4000-8000-000000000001');
    const catalog = await createLocalWorkspaceCatalog({
      dbName,
      generateId: vi.fn(() => 'collision'),
    });
    try {
      const identity = await catalog.getLocalIdentity();
      const team = await catalog.getCurrentTeam();
      if (!team) throw new Error('Fixture requires a bootstrapped team');
      const id = workspaceId('crypto-namespace-workspace');
      await catalog.createWorkspace({
        id,
        name: 'Crypto namespace',
        location: {
          kind: 'project',
          teamId: team.id,
          projectId: await ownProject(catalog, team.id, identity.userId, id),
        },
        actorId: identity.userId,
        at: 0,
      });
      await catalog.previews.markStale({
        workspaceId: id,
        sourceRevision: 'revision',
        firstPageId: null,
        rendererVersion: '1',
        preset: 'workspace-card-v1',
        width: 960,
        height: 600,
        at: 0,
      });
      const lease = await catalog.previews.beginGeneration({
        workspaceId: id,
        sourceRevision: 'revision',
        firstPageId: null,
        at: 1,
        leaseMs: 10,
      });

      expect(lease?.id).toBe(
        '00000000-0000-4000-8000-000000000001:collision',
      );
      expect(randomUUID).toHaveBeenCalledOnce();
    } finally {
      await catalog.destroy();
      await deleteDatabase(dbName);
      randomUUID.mockRestore();
    }
  });

  it('ignores a delayed preview marker and overlays the authority reference on reopen', async () => {
    const dbName = 'designer-workspace-preview:test:delayed-marker';
    const catalog = await createLocalWorkspaceCatalog({
      dbName,
      generateId: vi
        .fn<() => string>()
        .mockReturnValueOnce('user')
        .mockReturnValueOnce('team')
        .mockReturnValueOnce('project')
        .mockReturnValueOnce('seed-workspace')
        .mockReturnValueOnce('lease'),
      generatePreviewLeaseNamespace: () => 'namespace',
    });
    let reference: string | undefined;
    try {
      const identity = await catalog.getLocalIdentity();
      const team = await catalog.getCurrentTeam();
      if (!team) throw new Error('Fixture requires a bootstrapped team');
      const id = workspaceId('delayed-marker-workspace');
      await catalog.createWorkspace({
        id,
        name: 'Delayed marker',
        location: {
          kind: 'project',
          teamId: team.id,
          projectId: await ownProject(catalog, team.id, identity.userId, id),
        },
        actorId: identity.userId,
        at: 0,
      });
      await catalog.previews.markStale({
        workspaceId: id,
        sourceRevision: 'revision',
        firstPageId: null,
        rendererVersion: '1',
        preset: 'workspace-card-v1',
        width: 960,
        height: 600,
        at: 0,
      });
      const lease = await catalog.previews.beginGeneration({
        workspaceId: id,
        sourceRevision: 'revision',
        firstPageId: null,
        at: 1,
        leaseMs: 10,
      });
      if (!lease) throw new Error('Expected a lease');
      const manifest = await catalog.previews.commitGeneration({
        lease,
        asset: { bytes: new Uint8Array([7]), mimeType: 'image/jpeg' },
        at: 2,
      });
      reference = manifest?.reference ?? undefined;
      if (!reference) throw new Error('Expected a preview reference');
      await catalog.destroy();

      const delayedDoc = new Y.Doc();
      const delayedPersistence = new Persistence(dbName, delayedDoc);
      try {
        await delayedPersistence.whenSynced();
        delayedDoc
          .getMap(WORKSPACE_CATALOG_ROOT_KEYS.previews)
          .set(id, 'delayed-marker');
      } finally {
        await delayedPersistence.destroy();
        delayedDoc.destroy();
      }

      const reopened = await createLocalWorkspaceCatalog({ dbName });
      try {
        await expect(
          reopened.listWorkspaces({
            kind: 'project',
            teamId: team.id,
            projectId: `${id}-project` as ProjectId,
          }),
        ).resolves.toEqual([
          expect.objectContaining({ id, thumbnail: reference }),
        ]);
      } finally {
        await reopened.destroy();
      }
    } finally {
      await catalog.destroy();
      await deleteDatabase(dbName);
    }
  });

  it('serializes isolated repository leases and retains the winning colliding-id asset', async () => {
    const dbName = 'designer-workspace-preview:test:cross-tab-authority';
    const first = await createLocalWorkspaceCatalog({
      dbName,
      generateId: vi.fn(() => 'collision'),
      generatePreviewLeaseNamespace: () => 'first-repository',
    });
    vi.resetModules();
    const isolatedModule =
      await import('../../src/catalog/local/createLocalWorkspaceCatalog');
    const second = await isolatedModule.createLocalWorkspaceCatalog({
      dbName,
      generateId: vi.fn(() => 'collision'),
      generatePreviewLeaseNamespace: () => 'second-repository',
    });

    try {
      const identity = await first.getLocalIdentity();
      const team = await first.getCurrentTeam();
      if (!team) throw new Error('Fixture requires a bootstrapped team');
      const id = workspaceId('cross-tab-authority-workspace');
      const workspaceSynced = new Promise<void>((resolve) => {
        const unsubscribe = second.subscribe(() => {
          unsubscribe();
          resolve();
        });
      });
      await first.createWorkspace({
        id,
        name: 'Cross-tab authority',
        location: {
          kind: 'project',
          teamId: team.id,
          projectId: await ownProject(first, team.id, identity.userId, id),
        },
        actorId: identity.userId,
        at: 0,
      });
      await workspaceSynced;
      await first.previews.markStale({
        workspaceId: id,
        sourceRevision: 'revision',
        firstPageId: null,
        rendererVersion: '1',
        preset: 'workspace-card-v1',
        width: 960,
        height: 600,
        at: 0,
      });

      const [firstLease, secondLease] = await Promise.all([
        first.previews.beginGeneration({
          workspaceId: id,
          sourceRevision: 'revision',
          firstPageId: null,
          at: 1,
          leaseMs: 1,
        }),
        second.previews.beginGeneration({
          workspaceId: id,
          sourceRevision: 'revision',
          firstPageId: null,
          at: 1,
          leaseMs: 1,
        }),
      ]);
      expect([firstLease, secondLease].filter(Boolean)).toHaveLength(1);

      const initial = firstLease
        ? { repository: first.previews, lease: firstLease }
        : { repository: second.previews, lease: secondLease! };
      const replacementRepository = firstLease
        ? second.previews
        : first.previews;
      const replacementLease = await replacementRepository.beginGeneration({
        workspaceId: id,
        sourceRevision: 'revision',
        firstPageId: null,
        at: 2,
        leaseMs: 10,
      });
      if (!replacementLease) throw new Error('Expected expired lease replacement');
      expect(replacementLease.id).not.toBe(initial.lease.id);

      const fresh = await replacementRepository.commitGeneration({
        lease: replacementLease,
        asset: { bytes: new Uint8Array([2]), mimeType: 'image/jpeg' },
        at: 3,
      });
      if (!fresh?.reference) throw new Error('Expected winning preview reference');
      await expect(
        initial.repository.commitGeneration({
          lease: initial.lease,
          asset: { bytes: new Uint8Array([1]), mimeType: 'image/jpeg' },
          at: 3,
        }),
      ).resolves.toBeNull();
      await expect(initial.repository.readAsset(fresh.reference)).resolves.toEqual({
        bytes: new Uint8Array([2]),
        mimeType: 'image/jpeg',
      });
    } finally {
      await Promise.all([first.destroy(), second.destroy()]);
      await deleteDatabase(dbName);
    }
  });

  it('returns defensive asset copies after a fresh catalog instance opens', async () => {
    const dbName = 'designer-workspace-preview:test:asset-copies';
    const generateId = vi
      .fn<() => string>()
      .mockReturnValueOnce('user')
      .mockReturnValueOnce('team')
      .mockReturnValueOnce('project')
      .mockReturnValueOnce('seed-workspace')
      .mockReturnValueOnce('lease');
    const first = await createLocalWorkspaceCatalog({ dbName, generateId });
    try {
      const identity = await first.getLocalIdentity();
      const team = await first.getCurrentTeam();
      if (!team) throw new Error('Fixture requires a bootstrapped team');
      const id = workspaceId('asset-copy-workspace');
      await first.createWorkspace({
        id,
        name: 'Asset copy',
        location: {
          kind: 'project',
          teamId: team.id,
          projectId: await ownProject(first, team.id, identity.userId, id),
        },
        actorId: identity.userId,
        at: 0,
      });
      await first.previews.markStale({
        workspaceId: id, sourceRevision: 'revision', firstPageId: null,
        rendererVersion: '1', preset: 'workspace-card-v1', width: 960, height: 600, at: 1,
      });
      const lease = await first.previews.beginGeneration({
        workspaceId: id, sourceRevision: 'revision', firstPageId: null, at: 2, leaseMs: 10,
      });
      if (!lease) throw new Error('Expected a lease');
      const input = new Uint8Array([1, 2, 3]);
      const manifest = await first.previews.commitGeneration({
        lease, asset: { bytes: input, mimeType: 'image/jpeg' }, at: 3,
      });
      if (!manifest?.reference) throw new Error('Expected a preview reference');
      input[0] = 9;
      const firstRead = await first.previews.readAsset(manifest.reference);
      if (!firstRead) throw new Error('Expected preview asset');
      firstRead.bytes[1] = 9;
      await first.destroy();

      const reopened = await createLocalWorkspaceCatalog({ dbName, generateId });
      try {
        await expect(reopened.previews.readAsset(manifest.reference)).resolves.toEqual({
          bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/jpeg',
        });
      } finally {
        await reopened.destroy();
      }
    } finally {
      await first.destroy();
      await deleteDatabase(dbName);
    }
  });
});
