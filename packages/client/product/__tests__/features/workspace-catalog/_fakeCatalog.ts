import { vi } from 'vitest';
import type {
  LocalIdentity,
  Project,
  ProjectId,
  Team,
  TeamId,
  UserId,
  Workspace,
  WorkspaceCatalog,
  WorkspaceSummary,
} from '@repo/workspace';

export const fakeUserId = 'test-user' as UserId;
export const fakeTeamId = 'test-team' as TeamId;
export const fakeProjectId = 'test-project' as ProjectId;

export function createFakeWorkspaceCatalog() {
  const identity: LocalIdentity = { userId: fakeUserId };
  const team: Team = {
    id: fakeTeamId,
    name: 'Default',
    createdBy: fakeUserId,
    createdAt: 1,
    updatedAt: 1,
  };
  const workspaces: Workspace[] = [];
  const catalog: WorkspaceCatalog = {
    previews: {
      // Only subscribe is exercised here; the rest reject so an unstubbed
      // call fails loudly instead of silently returning a bogus preview.
      getManifest: async () => null,
      getManifests: async (workspaceIds) => workspaceIds.map(() => null),
      readAsset: async () => null,
      markStale: () =>
        Promise.reject(new Error('previews.markStale is not stubbed')),
      beginGeneration: async () => null,
      commitGeneration: async () => null,
      failGeneration: async () => null,
      subscribe: vi.fn(() => () => undefined),
    },
    pagePreviews: {
      list: async () => [],
      readAsset: async () => null,
      subscribe: () => () => undefined,
    },
    listTeams: vi.fn(async () => []),
    setCurrentTeam: vi.fn(async () => undefined),
    getWorkspace: vi.fn(async (id) => {
      const workspace = workspaces.find((row) => row.id === id);
      return workspace
        ? { ...workspace, lastOpenedAt: null, thumbnail: null }
        : null;
    }),
    getLocalIdentity: vi.fn(async () => identity),
    getCurrentTeam: vi.fn(async () => team),
    listProjects: vi.fn(async (): Promise<readonly Project[]> => []),
    listWorkspaces: vi.fn(async (): Promise<readonly WorkspaceSummary[]> => []),
    createProject: vi.fn(async () => undefined as never),
    createWorkspace: vi.fn(async (input): Promise<Workspace> => {
      const workspace: Workspace = {
        ...input,
        sortKey: `${workspaces.length + 1}`,
        thumbnail: null,
        createdBy: input.actorId,
        updatedBy: input.actorId,
        createdAt: input.at,
        updatedAt: input.at,
        trashedAt: null,
      };
      workspaces.push(workspace);
      return workspace;
    }),
    renameWorkspace: vi.fn(async () => undefined as never),
    moveWorkspace: vi.fn(async () => undefined as never),
    trashWorkspace: vi.fn(async () => undefined),
    // Every one of these is awaited — and `recordVisit` / `destroy` have their
    // rejection handled — so a fixture that returned `undefined` would report
    // a shape the catalog contract does not allow.
    recordVisit: vi.fn(async () => undefined),
    subscribe: vi.fn(() => () => undefined),
    destroy: vi.fn(async () => undefined),
  };
  return { catalog, workspaces, identity, team };
}
