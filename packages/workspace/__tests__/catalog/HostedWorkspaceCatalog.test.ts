import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  createLocalWorkspaceCatalog,
  seedWorkspaceCatalog,
  type ProjectId,
  type TeamId,
  type WorkspaceId,
} from '../../src/catalog';

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => vi.unstubAllGlobals());

describe('hosted workspace catalog', () => {
  it('restores project metadata on a second device after the first acknowledges a write', async () => {
    const server = new Y.Doc();
    const remote = {
      async pull() {
        return Y.encodeStateAsUpdate(server);
      },
      async push(update: Uint8Array) {
        Y.applyUpdate(server, update);
        return Y.encodeStateAsUpdate(server);
      },
    };
    const bootstrapIds = {
      userId: 'account-1',
      teamId: 'account-1-team',
      projectId: 'account-1-first-project',
      workspaceId: 'account-1-first-workspace',
    };
    const first = await createLocalWorkspaceCatalog({
      dbName: 'hosted-device-1',
      bootstrapIds,
      remote,
    });
    const identity = await first.getLocalIdentity();
    const team = await first.getCurrentTeam();
    if (!team) throw new Error('Fixture requires a bootstrapped team');
    const project = await first.createProject({
      id: 'second-project' as ProjectId,
      teamId: team.id,
      actorId: identity.userId,
      name: 'Server project',
      at: 1,
    });
    await first.createWorkspace({
      id: 'second-workspace' as WorkspaceId,
      name: 'Server document',
      location: { kind: 'project', teamId: team.id, projectId: project.id },
      actorId: identity.userId,
      at: 2,
    });
    await first.destroy();

    const second = await createLocalWorkspaceCatalog({
      dbName: 'hosted-device-2',
      bootstrapIds,
      remote,
    });
    try {
      expect(await second.getLocalIdentity()).toEqual(identity);
      expect(await second.listProjects(team.id)).toContainEqual(
        expect.objectContaining({
          id: 'second-project',
          name: 'Server project',
        }),
      );
      expect(
        await second.listWorkspaces({
          kind: 'project',
          teamId: team.id,
          projectId: project.id,
        }),
      ).toContainEqual(
        expect.objectContaining({
          id: 'second-workspace',
          name: 'Server document',
        }),
      );
    } finally {
      await second.destroy();
      server.destroy();
    }
  });

  it('reopens an existing device on the migrated team without recreating the old team or losing workspaces', async () => {
    const server = new Y.Doc();
    const remote = {
      async pull() {
        return Y.encodeStateAsUpdate(server);
      },
      async push(update: Uint8Array) {
        Y.applyUpdate(server, update);
        return Y.encodeStateAsUpdate(server);
      },
    };
    const previous = {
      userId: 'account-1',
      teamId: 'team_account-1',
      projectId: 'project-stable',
      workspaceId: 'document-stable',
    };
    const first = await createLocalWorkspaceCatalog({
      dbName: 'migrated-device',
      bootstrapIds: previous,
      remote,
    });
    const team = await first.getCurrentTeam();
    if (!team) throw new Error('Fixture requires a bootstrapped team');
    const projects = await first.listProjects(team.id);
    await first.destroy();
    const options = {
      dbName: 'migrated-device',
      bootstrapIds: { ...previous, teamId: 'independent-team' },
      remote,
      teamAliases: [{ from: previous.teamId, to: 'independent-team' }],
    };
    const second = await createLocalWorkspaceCatalog(options);
    try {
      expect((await second.getCurrentTeam())?.id).toBe('independent-team');
      expect(
        (await second.listProjects('independent-team' as TeamId)).map(
          (project) => project.id,
        ),
      ).toEqual(projects.map((project) => project.id));
      expect(
        await second.listWorkspaces({
          kind: 'project',
          teamId: 'independent-team' as TeamId,
          projectId: previous.projectId as ProjectId,
        }),
      ).toMatchObject([{ id: 'document-stable' }]);
      expect([...server.getMap('teams').keys()]).toEqual(['independent-team']);
    } finally {
      await second.destroy();
      server.destroy();
    }
  });

  it('normalizes a stale tab update before exposing its team or project', async () => {
    const ids = {
      userId: 'account-tabs',
      teamId: 'canonical-team',
      projectId: 'canonical-project',
      workspaceId: 'canonical-workspace',
    };
    const catalog = await createLocalWorkspaceCatalog({
      dbName: 'migrated-tabs',
      bootstrapIds: ids,
      teamAliases: [{ from: 'team_account-tabs', to: ids.teamId }],
    });
    const channel = new BroadcastChannel('workspace-catalog:migrated-tabs');
    const stale = new Y.Doc();
    seedWorkspaceCatalog(
      stale,
      {
        ...ids,
        teamId: 'team_account-tabs',
        projectId: 'stale-project',
        workspaceId: 'stale-workspace',
      },
      1,
    );
    const observed = new Promise<void>((resolve) => {
      catalog.subscribe(resolve);
    });
    try {
      channel.postMessage({
        tabId: 'older-app',
        update: Y.encodeStateAsUpdate(stale),
      });
      await observed;
      expect(await catalog.listProjects(ids.teamId as TeamId)).toContainEqual(
        expect.objectContaining({ id: 'stale-project', teamId: ids.teamId }),
      );
      expect(await catalog.listProjects('team_account-tabs' as TeamId)).toEqual(
        [],
      );
    } finally {
      channel.close();
      stale.destroy();
      await catalog.destroy();
    }
  });

  it('does not open a hosted catalog when its authority cannot be read', async () => {
    await expect(
      createLocalWorkspaceCatalog({
        dbName: 'hosted-unavailable',
        remote: {
          pull: async () => {
            throw new Error('offline');
          },
          push: async () => new Uint8Array(),
        },
      }),
    ).rejects.toThrow('offline');
  });
});
