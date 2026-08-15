import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  LocalIdentity,
  Project,
  ProjectId,
  Team,
  TeamId,
  UserId,
  Workspace,
  WorkspaceCatalog,
  WorkspaceId,
  WorkspaceLocation,
  WorkspaceSummary,
} from '@repo/workspace';
import { workspaceDbName } from '@repo/workspace';
import {
  createWorkspace,
  registerImportedWorkspace,
} from '@/features/workspace-catalog';

const userId = 'local-user' as UserId;
const teamId = 'current-team' as TeamId;
const projectId = 'website-project' as ProjectId;
const identity: LocalIdentity = { userId };
const team: Team = {
  id: teamId,
  name: 'Default',
  createdBy: userId,
  createdAt: 1,
  updatedAt: 1,
};
const createdWorkspaceIds = new Set<string>();

function makeCatalog() {
  const workspaces: Workspace[] = [];
  const catalog: WorkspaceCatalog = {
    previews: {} as WorkspaceCatalog['previews'],
    getLocalIdentity: vi.fn(async () => identity),
    getCurrentTeam: vi.fn(async () => team),
    listTeams: vi.fn(async () => [team]),
    setCurrentTeam: vi.fn(async () => ({ ok: true as const, team })),
    listProjects: vi.fn(async (): Promise<readonly Project[]> => []),
    listWorkspaces: vi.fn(async (): Promise<readonly WorkspaceSummary[]> => []),
    createProject: vi.fn(),
    createWorkspace: vi.fn(async (input): Promise<Workspace> => {
      const workspace: Workspace = {
        ...input,
        sortKey: 'a',
        thumbnail: null,
        createdBy: input.actorId,
        updatedBy: input.actorId,
        createdAt: input.at,
        updatedAt: input.at,
        trashedAt: null,
      };
      workspaces.push(workspace);
      createdWorkspaceIds.add(workspace.id);
      return workspace;
    }),
    renameWorkspace: vi.fn(),
    moveWorkspace: vi.fn(),
    trashWorkspace: vi.fn(),
    recordVisit: vi.fn(),
    subscribe: vi.fn(() => () => undefined),
    destroy: vi.fn(),
  };
  return { catalog, workspaces };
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
  await Promise.all(
    [...createdWorkspaceIds].map((workspaceId) =>
      deleteDatabase(workspaceDbName(workspaceId)),
    ),
  );
  createdWorkspaceIds.clear();
});

describe('workspace catalog application creation', () => {
  it('creates an Untitled draft with exactly the injected canonical id', async () => {
    const fake = makeCatalog();
    const generateId = vi.fn(() => 'canonical-workspace-id');

    const workspace = await createWorkspace({
      catalog: fake.catalog,
      generateId,
      now: () => 42,
    });

    expect(workspace.id).toBe('canonical-workspace-id');
    expect(generateId).toHaveBeenCalledOnce();
    expect(fake.catalog.createWorkspace).toHaveBeenCalledWith({
      id: 'canonical-workspace-id',
      name: 'Untitled',
      location: { kind: 'draft', teamId, ownerId: userId },
      actorId: userId,
      at: 42,
    });
  });

  it.each([
    {
      label: 'draft',
      location: { kind: 'draft', teamId, ownerId: userId },
    },
    {
      label: 'project',
      location: { kind: 'project', teamId, projectId },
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
