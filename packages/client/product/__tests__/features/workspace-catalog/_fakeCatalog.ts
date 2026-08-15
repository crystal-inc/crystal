import { vi } from 'vitest';
import type {
  LocalIdentity,
  Project,
  SetCurrentTeamResult,
  Team,
  TeamId,
  UserId,
  Workspace,
  WorkspaceCatalog,
  WorkspaceSummary,
} from '@repo/workspace';

export const fakeUserId = 'test-user' as UserId;
export const fakeTeamId = 'test-team' as TeamId;

interface FakeCatalogOptions {
  /** Extra Teams beside the Default one, in listing order. */
  extraTeams?: readonly { id: string; name: string }[];
}

export function createFakeWorkspaceCatalog(options: FakeCatalogOptions = {}) {
  const identity: LocalIdentity = { userId: fakeUserId };
  const team: Team = {
    id: fakeTeamId,
    name: 'Default',
    createdBy: fakeUserId,
    createdAt: 1,
    updatedAt: 1,
  };
  // A real switching contract: the fake holds the same current-Team pointer the
  // local adapter persists, so a test that switches observes the switch.
  const teams: Team[] = [
    team,
    ...(options.extraTeams ?? []).map(({ id, name }, index) => ({
      id: id as TeamId,
      name,
      createdBy: fakeUserId,
      createdAt: 2 + index,
      updatedAt: 2 + index,
    })),
  ];
  let currentTeamId: TeamId = team.id;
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
    getLocalIdentity: vi.fn(async () => identity),
    getCurrentTeam: vi.fn(
      async () => teams.find(({ id }) => id === currentTeamId) ?? team,
    ),
    listTeams: vi.fn(async (): Promise<readonly Team[]> => teams),
    setCurrentTeam: vi.fn(async (teamId): Promise<SetCurrentTeamResult> => {
      const found = teams.find(({ id }) => id === teamId);
      if (!found) return { ok: false, reason: 'MissingTeam', teamId };
      currentTeamId = found.id;
      return { ok: true, team: found };
    }),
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
  return { catalog, workspaces, identity, team, teams };
}
