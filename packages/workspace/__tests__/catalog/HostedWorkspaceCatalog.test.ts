import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createLocalWorkspaceCatalog, type ProjectId, type WorkspaceId } from '../../src/catalog';

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => vi.unstubAllGlobals());

describe('hosted workspace catalog', () => {
  it('restores project metadata on a second device after the first acknowledges a write', async () => {
    const server = new Y.Doc();
    const remote = {
      async pull() { return Y.encodeStateAsUpdate(server); },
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
      dbName: 'hosted-device-1', bootstrapIds, remote,
    });
    const identity = await first.getLocalIdentity();
    const team = await first.getCurrentTeam();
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
      dbName: 'hosted-device-2', bootstrapIds, remote,
    });
    try {
      expect(await second.getLocalIdentity()).toEqual(identity);
      expect(await second.listProjects(team.id)).toContainEqual(
        expect.objectContaining({ id: 'second-project', name: 'Server project' }),
      );
      expect(await second.listWorkspaces({
        kind: 'project', teamId: team.id, projectId: project.id,
      })).toContainEqual(
        expect.objectContaining({ id: 'second-workspace', name: 'Server document' }),
      );
    } finally {
      await second.destroy();
      server.destroy();
    }
  });

  it('does not open a hosted catalog when its authority cannot be read', async () => {
    await expect(createLocalWorkspaceCatalog({
      dbName: 'hosted-unavailable',
      remote: {
        pull: async () => { throw new Error('offline'); },
        push: async () => new Uint8Array(),
      },
    })).rejects.toThrow('offline');
  });
});
