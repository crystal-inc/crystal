import { vi } from 'vitest';
import type {
  LocalIdentity,
  Project,
  Team,
  TeamId,
  UserId,
  Workspace,
  WorkspaceCatalog,
  WorkspaceSummary,
} from '@repo/workspace';

export const fakeUserId = 'test-user' as UserId;
export const fakeTeamId = 'test-team' as TeamId;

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
      subscribe: vi.fn(() => () => undefined),
    } as WorkspaceCatalog['previews'],
    getLocalIdentity: vi.fn(async () => identity),
    getCurrentTeam: vi.fn(async () => team),
    listProjects: vi.fn(async (): Promise<readonly Project[]> => []),
    listWorkspaces: vi.fn(async (): Promise<readonly WorkspaceSummary[]> => []),
    createProject: vi.fn(),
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
    renameWorkspace: vi.fn(),
    moveWorkspace: vi.fn(),
    trashWorkspace: vi.fn(),
    recordVisit: vi.fn(),
    subscribe: vi.fn(() => () => undefined),
    destroy: vi.fn(),
  };
  return { catalog, workspaces, identity, team };
}
