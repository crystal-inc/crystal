import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  createLocalWorkspaceCatalog,
  WORKSPACE_CATALOG_ROOT_KEYS,
  workspaceVisitKey,
  type ProjectId,
  type TeamId,
  type UserId,
  type WorkspaceId,
} from '../../src/catalog';
import { Persistence } from '../../src/persistence/Persistence';
import { defineWorkspaceCatalogContract } from './_WorkspaceCatalog.contract';

const projectId = (value: string) => value as ProjectId;
const userId = (value: string) => value as UserId;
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

/**
 * The bootstrap-seeded project, for cases that need a valid placement but never
 * list it back — creating one would be an extra mutation, and the notification
 * cases here count those.
 */
async function seededProjectId(
  catalog: Awaited<ReturnType<typeof createLocalWorkspaceCatalog>>,
  teamId: TeamId,
): Promise<ProjectId> {
  const [project] = await catalog.listProjects(teamId);
  if (!project) throw new Error('Local catalog bootstrapped without a project');
  return project.id;
}

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error(`IndexedDB deletion blocked for "${name}"`));
  });
}

async function inspectPersistedRoot(
  dbName: string,
  rootName: string,
): Promise<{ keys: string[] }> {
  const ydoc = new Y.Doc();
  const persistence = new Persistence(dbName, ydoc);
  try {
    await persistence.whenSynced();
    return { keys: [...ydoc.getMap(rootName).keys()] };
  } finally {
    await persistence.destroy();
    ydoc.destroy();
  }
}

/** Write a workspace row this build cannot decode, the way a newer build would. */
async function writeUnreadableWorkspaceRecord(
  dbName: string,
  id: string,
): Promise<void> {
  const ydoc = new Y.Doc();
  const persistence = new Persistence(dbName, ydoc);
  try {
    await persistence.whenSynced();
    const row = new Y.Map<unknown>();
    row.set('record', {
      schemaVersion: 999,
      recordType: 'workspace',
      id,
      unknownFutureField: true,
    });
    row.set('sys:index', 'zzz');
    ydoc.getMap(WORKSPACE_CATALOG_ROOT_KEYS.workspaces).set(id, row);
  } finally {
    await persistence.destroy();
    ydoc.destroy();
  }
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LocalWorkspaceCatalog', () => {
  it('keeps identical callback subscriptions owned by their individual facades', async () => {
    const dbName = 'designer-workspace-catalog-v1:test:facade-subscriptions';
    const [first, second] = await Promise.all([
      createLocalWorkspaceCatalog({
        dbName,
        generateId: vi
          .fn<() => string>()
          .mockReturnValueOnce('subscription-user')
          .mockReturnValueOnce('subscription-team')
          .mockReturnValueOnce('subscription-seed-project')
          .mockReturnValueOnce('subscription-seed-workspace'),
      }),
      createLocalWorkspaceCatalog({ dbName }),
    ]);
    const identity = await first.getLocalIdentity();
    const team = await first.getCurrentTeam();
    if (!team) throw new Error('Fixture requires a bootstrapped team');
    const sharedListener = vi.fn();
    const unsubscribeFirst = first.subscribe(sharedListener);
    second.subscribe(sharedListener);

    try {
      await first.createProject({
        id: projectId('subscription-project'),
        teamId: team.id,
        name: 'First mutation',
        actorId: identity.userId,
        at: 1,
      });
      expect(sharedListener).toHaveBeenCalledTimes(2);

      unsubscribeFirst();
      await first.createWorkspace({
        id: workspaceId('subscription-workspace'),
        name: 'Second mutation',
        location: {
          kind: 'project',
          teamId: team.id,
          projectId: await seededProjectId(first, team.id),
        },
        actorId: identity.userId,
        at: 2,
      });
      expect(sharedListener).toHaveBeenCalledTimes(3);

      first.subscribe(sharedListener);
      await first.destroy();
      await second.createProject({
        id: projectId('subscription-project-after-destroy'),
        teamId: team.id,
        name: 'After destroy',
        actorId: identity.userId,
        at: 3,
      });
      expect(sharedListener).toHaveBeenCalledTimes(4);
    } finally {
      await first.destroy();
      await second.destroy();
      await deleteDatabase(dbName);
    }
  });

  it('opens a fresh catalog on one project named after its user', async () => {
    const dbName = 'designer-workspace-catalog-v1:test:default-project';
    const generateId = vi
      .fn<() => string>()
      .mockReturnValueOnce('seed-user')
      .mockReturnValueOnce('seed-team')
      .mockReturnValueOnce('seed-project')
      .mockReturnValueOnce('seed-workspace');
    const catalog = await createLocalWorkspaceCatalog({ dbName, generateId });

    try {
      const identity = await catalog.getLocalIdentity();
      const team = await catalog.getCurrentTeam();
      if (!team) throw new Error('Fixture requires a bootstrapped team');

      await expect(catalog.listProjects(team.id)).resolves.toEqual([
        expect.objectContaining({
          id: 'seed-project',
          teamId: team.id,
          name: "Default's project",
          createdBy: identity.userId,
          trashedAt: null,
        }),
      ]);
    } finally {
      await catalog.destroy();
      await deleteDatabase(dbName);
    }
  });

  it('opens a fresh catalog on one untitled workspace inside its project', async () => {
    const dbName = 'designer-workspace-catalog-v1:test:default-workspace';
    const generateId = vi
      .fn<() => string>()
      .mockReturnValueOnce('seed-user')
      .mockReturnValueOnce('seed-team')
      .mockReturnValueOnce('seed-project')
      .mockReturnValueOnce('seed-workspace');
    const catalog = await createLocalWorkspaceCatalog({ dbName, generateId });

    try {
      const team = await catalog.getCurrentTeam();
      if (!team) throw new Error('Fixture requires a bootstrapped team');

      const [project] = await catalog.listProjects(team.id);

      await expect(
        catalog.listWorkspaces({
          kind: 'project',
          teamId: team.id,
          projectId: project!.id,
        }),
      ).resolves.toEqual([
        expect.objectContaining({
          id: 'seed-workspace',
          name: 'Untitled',
          location: {
            kind: 'project',
            teamId: team.id,
            projectId: project!.id,
          },
          trashedAt: null,
        }),
      ]);
    } finally {
      await catalog.destroy();
      await deleteDatabase(dbName);
    }
  });

  it('seeds the workspace once, however many times the catalog is opened', async () => {
    const dbName = 'designer-workspace-catalog-v1:test:default-workspace-once';
    const generated = [
      'd-user',
      'd-team',
      'd-project',
      'd-workspace',
      'unexpected',
    ];
    const generateId = vi.fn(() => generated.shift()!);
    const first = await createLocalWorkspaceCatalog({ dbName, generateId });
    const team = await first.getCurrentTeam();
    if (!team) throw new Error('Fixture requires a bootstrapped team');
    const [project] = await first.listProjects(team.id);
    await first.destroy();

    const reopened = await createLocalWorkspaceCatalog({ dbName, generateId });
    try {
      await expect(
        reopened.listWorkspaces({
          kind: 'project',
          teamId: team.id,
          projectId: project!.id,
        }),
      ).resolves.toEqual([expect.objectContaining({ id: 'd-workspace' })]);
    } finally {
      await reopened.destroy();
      await deleteDatabase(dbName);
    }
  });

  it('seeds the default project once, however many times the catalog is opened', async () => {
    const dbName = 'designer-workspace-catalog-v1:test:default-project-once';
    const generated = [
      'once-user',
      'once-team',
      'once-project',
      'once-workspace',
      'unexpected',
    ];
    const generateId = vi.fn(() => generated.shift()!);
    const first = await createLocalWorkspaceCatalog({ dbName, generateId });
    const team = await first.getCurrentTeam();
    if (!team) throw new Error('Fixture requires a bootstrapped team');
    await first.destroy();

    // `applyBootstrap` runs on every open, not just the first, so the seeded
    // project has to come back by identity rather than be created again.
    const reopened = await createLocalWorkspaceCatalog({ dbName, generateId });
    try {
      await expect(reopened.listProjects(team.id)).resolves.toEqual([
        expect.objectContaining({ id: 'once-project' }),
      ]);
    } finally {
      await reopened.destroy();
      await deleteDatabase(dbName);
    }
  });

  it('isolates thrown subscriber errors and continues notifying later subscribers', async () => {
    const dbName = 'designer-workspace-catalog-v1:test:listener-errors';
    const catalog = await createLocalWorkspaceCatalog({
      dbName,
      generateId: vi
        .fn<() => string>()
        .mockReturnValueOnce('listener-user')
        .mockReturnValueOnce('listener-team')
        .mockReturnValueOnce('listener-seed-project')
        .mockReturnValueOnce('listener-seed-workspace'),
    });
    const identity = await catalog.getLocalIdentity();
    const team = await catalog.getCurrentTeam();
    if (!team) throw new Error('Fixture requires a bootstrapped team');
    const error = new Error('listener failed');
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    catalog.subscribe(() => {
      throw error;
    });
    const laterListener = vi.fn();
    catalog.subscribe(laterListener);

    try {
      await expect(
        catalog.createProject({
          id: projectId('listener-project'),
          teamId: team.id,
          name: 'Notify safely',
          actorId: identity.userId,
          at: 1,
        }),
      ).resolves.toEqual(expect.objectContaining({ id: 'listener-project' }));
      expect(laterListener).toHaveBeenCalledTimes(1);
      expect(report).toHaveBeenCalledWith(
        '[LocalWorkspaceCatalog] subscriber failed',
        error,
      );
    } finally {
      report.mockRestore();
      await catalog.destroy();
      await deleteDatabase(dbName);
    }
  });

  it('resolves destroy when an immediate reacquire cancels deferred teardown', async () => {
    const dbName = 'designer-workspace-catalog-v1:test:rapid-reacquire';
    const localModule =
      await import('../../src/catalog/local/createLocalWorkspaceCatalog');
    const inspectResources =
      localModule.inspectLocalWorkspaceCatalogResourcesForTests;
    const generateId = vi
      .fn<() => string>()
      .mockReturnValueOnce('reacquire-user')
      .mockReturnValueOnce('reacquire-team')
      .mockReturnValueOnce('reacquire-seed-project')
      .mockReturnValueOnce('reacquire-seed-workspace');
    const first = await localModule.createLocalWorkspaceCatalog({
      dbName,
      generateId,
    });
    const identity = await first.getLocalIdentity();
    const destroyFirst = first.destroy();
    const secondOpen = localModule.createLocalWorkspaceCatalog({
      dbName,
      generateId,
    });
    const second = await secondOpen;

    try {
      let destroyResolved = false;
      void destroyFirst.then(() => {
        destroyResolved = true;
      });
      await Promise.resolve();
      expect(destroyResolved).toBe(true);
      await destroyFirst;
      expect(inspectResources(dbName)).toBe(1);
      await expect(second.getLocalIdentity()).resolves.toEqual(identity);
      await second.destroy();
      expect(inspectResources(dbName)).toBe(0);

      const reopened = await localModule.createLocalWorkspaceCatalog({
        dbName,
        generateId,
      });
      await expect(reopened.getLocalIdentity()).resolves.toEqual(identity);
      await reopened.destroy();
      expect(inspectResources(dbName)).toBe(0);
      // Four ids per bootstrap — user, team, first project, first workspace — generated once
      // however many times the catalog is reopened.
      expect(generateId).toHaveBeenCalledTimes(4);
    } finally {
      await first.destroy();
      await second.destroy();
      await deleteDatabase(dbName);
    }
  });

  it('degrades to same-realm pooling and persistence without BroadcastChannel', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const dbName = 'designer-workspace-catalog-v1:test:no-broadcast-channel';
    const generateId = vi
      .fn<() => string>()
      .mockReturnValueOnce('no-broadcast-user')
      .mockReturnValueOnce('no-broadcast-team')
      .mockReturnValueOnce('no-broadcast-seed-project')
      .mockReturnValueOnce('no-broadcast-seed-workspace');
    const [first, second] = await Promise.all([
      createLocalWorkspaceCatalog({ dbName, generateId }),
      createLocalWorkspaceCatalog({ dbName, generateId }),
    ]);
    const identity = await first.getLocalIdentity();
    const team = await first.getCurrentTeam();
    if (!team) throw new Error('Fixture requires a bootstrapped team');

    try {
      const project = await first.createProject({
        id: projectId('no-broadcast-project'),
        teamId: team.id,
        name: 'Local only',
        actorId: identity.userId,
        at: 1,
      });
      await expect(second.listProjects(team.id)).resolves.toContainEqual(
        project,
      );
      await Promise.all([first.destroy(), second.destroy()]);

      const reopened = await createLocalWorkspaceCatalog({
        dbName,
        generateId,
      });
      await expect(reopened.listProjects(team.id)).resolves.toContainEqual(
        project,
      );
      await reopened.destroy();
    } finally {
      await first.destroy();
      await second.destroy();
      await deleteDatabase(dbName);
    }
  });

  it('shares one pooled resource and tears it down only after the final facade release', async () => {
    const dbName = 'designer-workspace-catalog-v1:test:pool';
    const localModule =
      await import('../../src/catalog/local/createLocalWorkspaceCatalog');
    const inspectResources = (
      localModule as unknown as {
        inspectLocalWorkspaceCatalogResourcesForTests(name: string): number;
      }
    ).inspectLocalWorkspaceCatalogResourcesForTests;
    const generateId = vi
      .fn<() => string>()
      .mockReturnValueOnce('pool-user')
      .mockReturnValueOnce('pool-team')
      .mockReturnValueOnce('pool-seed-project')
      .mockReturnValueOnce('pool-seed-workspace');
    const [first, second] = await Promise.all([
      localModule.createLocalWorkspaceCatalog({ dbName, generateId }),
      localModule.createLocalWorkspaceCatalog({ dbName, generateId }),
    ]);

    try {
      expect(inspectResources(dbName)).toBe(1);
      const firstListener = vi.fn();
      const secondListener = vi.fn();
      first.subscribe(firstListener);
      second.subscribe(secondListener);
      await first.destroy();
      expect(inspectResources(dbName)).toBe(1);
      const team = await second.getCurrentTeam();
      if (!team) throw new Error('Fixture requires a bootstrapped team');
      await second.createProject({
        id: projectId('pool-project'),
        teamId: team.id,
        name: 'Still alive',
        actorId: (await second.getLocalIdentity()).userId,
        at: 1,
      });
      expect(firstListener).not.toHaveBeenCalled();
      expect(secondListener).toHaveBeenCalled();
      await second.destroy();
      expect(inspectResources(dbName)).toBe(0);
    } finally {
      await first.destroy();
      await second.destroy();
      await deleteDatabase(dbName);
    }
  });

  it('persists canonical generated identity and representative metadata across a real reopen', async () => {
    const dbName = 'designer-workspace-catalog-v1:test:reopen';
    const generated = [
      'local-user',
      'default-team',
      'default-project',
      'default-workspace',
      'unexpected',
    ];
    const generateId = vi.fn(() => generated.shift()!);
    const first = await createLocalWorkspaceCatalog({ dbName, generateId });

    try {
      const identity = await first.getLocalIdentity();
      const team = await first.getCurrentTeam();
      if (!team) throw new Error('Fixture requires a bootstrapped team');
      expect(identity).toEqual({ userId: userId('local-user') });
      expect(team).toMatchObject({
        id: 'default-team',
        name: 'Default',
        createdBy: identity.userId,
      });

      const project = await first.createProject({
        id: projectId('persisted-project'),
        teamId: team.id,
        name: 'Persisted project',
        actorId: identity.userId,
        at: 10,
      });
      const workspace = await first.createWorkspace({
        id: workspaceId('persisted-workspace'),
        name: 'Persisted workspace',
        location: { kind: 'project', teamId: team.id, projectId: project.id },
        actorId: identity.userId,
        at: 11,
      });
      await first.recordVisit(workspace.id, identity.userId, 12);
      await first.destroy();

      const reopened = await createLocalWorkspaceCatalog({
        dbName,
        generateId,
      });
      try {
        await expect(reopened.getLocalIdentity()).resolves.toEqual(identity);
        await expect(reopened.getCurrentTeam()).resolves.toEqual(team);
        // The bootstrap's own project is here too, seeded when the catalog
        // was first created; this pins that the explicit one survives beside it.
        await expect(reopened.listProjects(team.id)).resolves.toEqual([
          expect.objectContaining({ id: 'default-project' }),
          project,
        ]);
        await expect(
          reopened.listWorkspaces({
            kind: 'recent',
            teamId: team.id,
            userId: identity.userId,
          }),
        ).resolves.toEqual([
          expect.objectContaining({
            id: workspace.id,
            lastOpenedAt: 12,
          }),
        ]);
        expect(generateId).toHaveBeenCalledTimes(4);
        expect(generateId.mock.results.map((result) => result.value)).toEqual([
          'local-user',
          'default-team',
          'default-project',
          'default-workspace',
        ]);
      } finally {
        await reopened.destroy();
      }
    } finally {
      await first.destroy();
      await deleteDatabase(dbName);
    }
  });

  it('does not read records from the legacy workspace-index database', async () => {
    const dbName = 'designer-workspace-catalog-v1:test:no-legacy-read';
    const legacyDoc = new Y.Doc();
    const legacyPersistence = new Persistence('workspace-index', legacyDoc);
    await legacyPersistence.whenSynced();
    legacyDoc.getMap('workspaces').set('legacy-workspace', {
      id: 'legacy-workspace',
      name: 'Legacy workspace',
      thumbnail: 'legacy-thumbnail',
    });
    await legacyPersistence.destroy();
    legacyDoc.destroy();

    const catalog = await createLocalWorkspaceCatalog({
      dbName,
      generateId: vi
        .fn<() => string>()
        .mockReturnValueOnce('new-user')
        .mockReturnValueOnce('new-team')
        .mockReturnValueOnce('new-seed-project')
        .mockReturnValueOnce('new-seed-workspace'),
    });
    try {
      const identity = await catalog.getLocalIdentity();
      const team = await catalog.getCurrentTeam();
      if (!team) throw new Error('Fixture requires a bootstrapped team');
      await expect(
        catalog.listWorkspaces({
          kind: 'recent',
          teamId: team.id,
          userId: identity.userId,
        }),
      ).resolves.toEqual([]);
    } finally {
      await catalog.destroy();
      await Promise.all([
        deleteDatabase(dbName),
        deleteDatabase('workspace-index'),
      ]);
    }
  });

  it('synchronizes mutations and max visits across isolated module realms', async () => {
    const dbName = 'designer-workspace-catalog-v1:test:cross-document';
    const generateId = vi
      .fn<() => string>()
      .mockReturnValueOnce('shared-user')
      .mockReturnValueOnce('shared-team')
      .mockReturnValueOnce('shared-seed-project')
      .mockReturnValueOnce('shared-seed-workspace');
    const first = await createLocalWorkspaceCatalog({ dbName, generateId });
    vi.resetModules();
    const isolatedModule =
      await import('../../src/catalog/local/createLocalWorkspaceCatalog');
    const second = await isolatedModule.createLocalWorkspaceCatalog({
      dbName,
      generateId,
    });

    try {
      const identity = await first.getLocalIdentity();
      const team = await first.getCurrentTeam();
      if (!team) throw new Error('Fixture requires a bootstrapped team');
      const notified = new Promise<void>((resolve) => {
        const unsubscribe = second.subscribe(() => {
          unsubscribe();
          resolve();
        });
      });

      await first.createProject({
        id: projectId('cross-document-project'),
        teamId: team.id,
        name: 'Cross document',
        actorId: identity.userId,
        at: 20,
      });
      await notified;
      await expect(second.listProjects(team.id)).resolves.toContainEqual(
        expect.objectContaining({ id: 'cross-document-project' }),
      );

      const workspaceNotified = new Promise<void>((resolve) => {
        const unsubscribe = second.subscribe(() => {
          unsubscribe();
          resolve();
        });
      });
      const workspace = await first.createWorkspace({
        id: workspaceId('cross-document-workspace'),
        name: 'Concurrent visits',
        location: {
          kind: 'project',
          teamId: team.id,
          projectId: await seededProjectId(first, team.id),
        },
        actorId: identity.userId,
        at: 21,
      });
      await workspaceNotified;

      const recentQuery = {
        kind: 'recent' as const,
        teamId: team.id,
        userId: identity.userId,
      };
      const waitForMaximum = (
        catalog: Awaited<ReturnType<typeof createLocalWorkspaceCatalog>>,
      ) =>
        new Promise<void>((resolve, reject) => {
          let unsubscribe = () => {};
          const check = () => {
            void catalog
              .listWorkspaces(recentQuery)
              .then((recent) => {
                if (recent[0]?.lastOpenedAt === 40) {
                  unsubscribe();
                  resolve();
                }
              })
              .catch(reject);
          };
          unsubscribe = catalog.subscribe(check);
          check();
        });
      const firstConverged = waitForMaximum(first);
      const secondConverged = waitForMaximum(second);
      const newerWrite = first.recordVisit(workspace.id, identity.userId, 40);
      const olderWrite = second.recordVisit(workspace.id, identity.userId, 30);
      await Promise.all([
        olderWrite,
        newerWrite,
        firstConverged,
        secondConverged,
      ]);
      await expect(first.listWorkspaces(recentQuery)).resolves.toEqual([
        expect.objectContaining({ id: workspace.id, lastOpenedAt: 40 }),
      ]);
      await expect(second.listWorkspaces(recentQuery)).resolves.toEqual([
        expect.objectContaining({ id: workspace.id, lastOpenedAt: 40 }),
      ]);

      await Promise.all([first.destroy(), second.destroy()]);
      const persistedVisits = await inspectPersistedRoot(
        dbName,
        WORKSPACE_CATALOG_ROOT_KEYS.visits,
      );
      expect(persistedVisits.keys).toEqual([
        workspaceVisitKey(identity.userId, workspace.id),
      ]);
      const reopened = await createLocalWorkspaceCatalog({ dbName });
      try {
        await expect(reopened.listWorkspaces(recentQuery)).resolves.toEqual([
          expect.objectContaining({ id: workspace.id, lastOpenedAt: 40 }),
        ]);
      } finally {
        await reopened.destroy();
      }
    } finally {
      await Promise.all([first.destroy(), second.destroy()]);
      await deleteDatabase(dbName);
    }
  });

  it('converges concurrent isolated-module bootstrap without Web Locks', async () => {
    const dbName = 'designer-workspace-catalog-v1:test:concurrent-open';
    let generatedId = 0;
    const generateId = vi.fn(() => `concurrent-${++generatedId}`);
    vi.stubGlobal('navigator', {});
    vi.resetModules();
    const isolatedModule =
      await import('../../src/catalog/local/createLocalWorkspaceCatalog');
    const [first, second] = await Promise.all([
      createLocalWorkspaceCatalog({ dbName, generateId }),
      isolatedModule.createLocalWorkspaceCatalog({ dbName, generateId }),
    ]);
    const expectedIdentity = await first.getLocalIdentity();
    const expectedTeam = await first.getCurrentTeam();

    try {
      expect(expectedIdentity).toEqual(await second.getLocalIdentity());
      expect(expectedTeam).toEqual(await second.getCurrentTeam());
      expect(generateId).toHaveBeenCalledTimes(4);
    } finally {
      await Promise.all([first.destroy(), second.destroy()]);
    }

    const teams = await inspectPersistedRoot(
      dbName,
      WORKSPACE_CATALOG_ROOT_KEYS.teams,
    );
    expect(teams.keys).toHaveLength(1);

    const reopened = await createLocalWorkspaceCatalog({ dbName, generateId });
    await expect(reopened.getLocalIdentity()).resolves.toEqual(
      expectedIdentity,
    );
    await expect(reopened.getCurrentTeam()).resolves.toEqual(expectedTeam);
    await reopened.destroy();
    expect(generateId).toHaveBeenCalledTimes(4);
    await deleteDatabase(dbName);
  });

  it('persists one composite visit root entry while retaining the maximum timestamp', async () => {
    const dbName = 'designer-workspace-catalog-v1:test:visit-key';
    const catalog = await createLocalWorkspaceCatalog({
      dbName,
      generateId: vi
        .fn<() => string>()
        .mockReturnValueOnce('visit-user')
        .mockReturnValueOnce('visit-team')
        .mockReturnValueOnce('visit-seed-project')
        .mockReturnValueOnce('visit-seed-workspace'),
    });
    const identity = await catalog.getLocalIdentity();
    const team = await catalog.getCurrentTeam();
    if (!team) throw new Error('Fixture requires a bootstrapped team');
    const workspace = await catalog.createWorkspace({
      id: workspaceId('visit-workspace'),
      name: 'Visit',
      location: {
        kind: 'project',
        teamId: team.id,
        projectId: await seededProjectId(catalog, team.id),
      },
      actorId: identity.userId,
      at: 1,
    });
    await catalog.recordVisit(workspace.id, identity.userId, 30);
    await catalog.recordVisit(workspace.id, identity.userId, 40);
    await catalog.recordVisit(workspace.id, identity.userId, 35);
    await catalog.destroy();

    try {
      const visits = await inspectPersistedRoot(
        dbName,
        WORKSPACE_CATALOG_ROOT_KEYS.visits,
      );
      expect(visits.keys).toEqual([
        workspaceVisitKey(identity.userId, workspace.id),
      ]);

      const reopened = await createLocalWorkspaceCatalog({ dbName });
      try {
        await expect(
          reopened.listWorkspaces({
            kind: 'recent',
            teamId: team.id,
            userId: identity.userId,
          }),
        ).resolves.toEqual([
          expect.objectContaining({
            id: workspace.id,
            lastOpenedAt: 40,
          }),
        ]);
      } finally {
        await reopened.destroy();
      }
    } finally {
      await deleteDatabase(dbName);
    }
  });

  it('rejects invalid audit metadata before writing a record', async () => {
    const dbName = 'designer-workspace-catalog-v1:test:validation';
    const catalog = await createLocalWorkspaceCatalog({
      dbName,
      generateId: vi
        .fn<() => string>()
        .mockReturnValueOnce('validation-user')
        .mockReturnValueOnce('validation-team')
        .mockReturnValueOnce('validation-seed-project')
        .mockReturnValueOnce('validation-seed-workspace'),
    });

    try {
      const identity = await catalog.getLocalIdentity();
      const team = await catalog.getCurrentTeam();
      if (!team) throw new Error('Fixture requires a bootstrapped team');
      await expect(
        catalog.createProject({
          id: projectId('invalid-project'),
          teamId: team.id,
          name: 'Invalid',
          actorId: identity.userId,
          at: -1,
        }),
      ).rejects.toThrow();
      await expect(catalog.listProjects(team.id)).resolves.toEqual([
        expect.objectContaining({ id: 'validation-seed-project' }),
      ]);
    } finally {
      await catalog.destroy();
      await deleteDatabase(dbName);
    }
  });

  it('lists the readable records when one row cannot be decoded', async () => {
    const dbName = `catalog-unreadable-${crypto.randomUUID()}`;
    const catalog = await createLocalWorkspaceCatalog({ dbName });
    try {
      const team = await catalog.getCurrentTeam();
      if (!team) throw new Error('Fixture requires a bootstrapped team');
      const identity = await catalog.getLocalIdentity();
      const home = await ownProject(
        catalog,
        team.id,
        identity.userId,
        'unreadable',
      );
      const readable = await catalog.createWorkspace({
        id: 'readable' as WorkspaceId,
        name: 'Readable',
        location: { kind: 'project', teamId: team.id, projectId: home },
        actorId: identity.userId,
        at: 1,
      });
      await catalog.destroy();
      // A record written by a future build: the decoder rejects it outright,
      // and one such row must not make the whole collection unreadable.
      await writeUnreadableWorkspaceRecord(dbName, 'from-the-future');
      const reopened = await createLocalWorkspaceCatalog({ dbName });

      try {
        const workspaces = await reopened.listWorkspaces({
          kind: 'project',
          teamId: team.id,
          projectId: home,
        });
        expect(workspaces.map((workspace) => workspace.id)).toEqual([
          readable.id,
        ]);
      } finally {
        await reopened.destroy();
      }
    } finally {
      await deleteDatabase(dbName);
    }
  });
});

defineWorkspaceCatalogContract((scope) => {
  const dbName = `designer-workspace-catalog-v1:contract:${scope}`;
  let generatedId = 0;
  return {
    open: () =>
      createLocalWorkspaceCatalog({
        dbName,
        generateId: () => `${scope}-${++generatedId}`,
      }),
    cleanup: () => deleteDatabase(dbName),
  };
});

describe('personal catalog collections', () => {
  it('persists personal selection and retrieves drafts without inventing hosted grants', async () => {
    const dbName = 'teams-t1-personal-catalog';
    const catalog = await createLocalWorkspaceCatalog({ dbName });
    const identity = await catalog.getLocalIdentity();
    const teams = await catalog.listTeams();
    expect(teams).toHaveLength(1);
    expect(teams[0]).toMatchObject({
      authority: 'local',
      role: null,
      contentAccess: null,
      capabilities: null,
    });
    await catalog.setCurrentTeam(null);
    expect(await catalog.getCurrentTeam()).toBeNull();
    const created = await catalog.createWorkspace({
      id: workspaceId('personal-file'),
      name: 'Personal file',
      location: { kind: 'draft', userId: identity.userId },
      actorId: identity.userId,
      at: 10,
    });
    expect(await catalog.getWorkspace(created.id)).toMatchObject(created);
    expect(await catalog.getWorkspace(workspaceId('missing'))).toBeNull();
    expect(
      await catalog.listWorkspaces({ kind: 'drafts', userId: identity.userId }),
    ).toHaveLength(1);
    expect(
      await catalog.listWorkspaces({ kind: 'drafts', userId: userId('other') }),
    ).toEqual([]);
    expect(
      await catalog.listWorkspaces({
        kind: 'shared-with-me',
        userId: identity.userId,
      }),
    ).toEqual([]);
    expect(
      await catalog.listWorkspaces({
        kind: 'favorites',
        userId: identity.userId,
      }),
    ).toEqual([]);
    await catalog.recordVisit(created.id, identity.userId, 11);
    expect(await catalog.getWorkspace(created.id)).toMatchObject({
      lastOpenedAt: 11,
    });
    expect(
      await catalog.listWorkspaces({
        kind: 'recent',
        teamId: null,
        userId: identity.userId,
      }),
    ).toHaveLength(1);
    await expect(
      catalog.createWorkspace({
        ...created,
        id: workspaceId('foreign-draft'),
        location: { kind: 'draft', userId: userId('other') },
        actorId: identity.userId,
        at: 12,
      }),
    ).rejects.toThrow('local user');
    await catalog.destroy();
    const reopened = await createLocalWorkspaceCatalog({ dbName });
    try {
      expect(await reopened.getCurrentTeam()).toBeNull();
      expect(await reopened.getWorkspace(created.id)).toMatchObject(created);
      await expect(
        reopened.setCurrentTeam('missing' as TeamId),
      ).rejects.toThrow('does not exist');
      await reopened.setCurrentTeam(teams[0]!.id);
      expect(await reopened.getCurrentTeam()).toMatchObject({
        id: teams[0]!.id,
      });
    } finally {
      await reopened.destroy();
    }
  });
});
