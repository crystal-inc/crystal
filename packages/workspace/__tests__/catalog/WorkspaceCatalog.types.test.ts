import { describe, expectTypeOf, it } from 'vitest';
import type { WorkspaceCatalog as CatalogSubpathPort } from '@repo/workspace/catalog';
// @ts-expect-error Persisted wire records are intentionally not root exports.
import type { PersistedTeam } from '@repo/workspace';
import type {
  DraftWorkspaceLocation,
  DraftWorkspaceQuery,
  SharedWorkspaceQuery,
  FavoriteWorkspaceQuery,
  Team,
  TeamSummary,
  CreateProjectInput,
  CreateWorkspaceInput,
  LocalIdentity,
  MoveWorkspaceInput,
  ProjectId,
  ProjectWorkspaceLocation,
  ProjectWorkspaceQuery,
  RecentWorkspaceQuery,
  RenameWorkspaceInput,
  TeamId,
  UserId,
  Workspace,
  WorkspaceCatalog,
  WorkspaceId,
  WorkspaceLocation,
  WorkspacePreviewRepository,
  WorkspaceQuery,
  WorkspaceSummary,
  WorkspaceVisit,
} from '../../src/catalog';

type HasKey<T, Key extends PropertyKey> = Key extends keyof T ? true : false;
void (undefined as unknown as PersistedTeam);

describe('WorkspaceCatalog domain types', () => {
  it('exposes the port from the deliberate catalog subpath', () => {
    expectTypeOf<CatalogSubpathPort>().toEqualTypeOf<WorkspaceCatalog>();
  });

  it('keeps each canonical identifier at a distinct branded boundary', () => {
    expectTypeOf<UserId>().toMatchTypeOf<string>();
    expectTypeOf<TeamId>().toMatchTypeOf<string>();
    expectTypeOf<ProjectId>().toMatchTypeOf<string>();
    expectTypeOf<WorkspaceId>().toMatchTypeOf<string>();

    const raw = 'raw' as string;
    const user = 'user' as UserId;
    const team = 'team' as TeamId;
    const project = 'project' as ProjectId;
    // @ts-expect-error Plain strings are not canonical User IDs.
    const invalidUser: UserId = raw;
    // @ts-expect-error User IDs cannot cross the Team boundary.
    const invalidTeam: TeamId = user;
    // @ts-expect-error Team IDs cannot cross the Project boundary.
    const invalidProject: ProjectId = team;
    // @ts-expect-error Project IDs cannot cross the Workspace boundary.
    const invalidWorkspace: WorkspaceId = project;
    void [invalidUser, invalidTeam, invalidProject, invalidWorkspace];
  });

  it('places workspaces in a project or personal Drafts without a fake team', () => {
    expectTypeOf<WorkspaceLocation>().toEqualTypeOf<
      DraftWorkspaceLocation | ProjectWorkspaceLocation
    >();
    expectTypeOf<
      HasKey<DraftWorkspaceLocation, 'teamId'>
    >().toEqualTypeOf<false>();
    expectTypeOf<DraftWorkspaceLocation['userId']>().toEqualTypeOf<UserId>();
    expectTypeOf<
      ReturnType<WorkspaceCatalog['getCurrentTeam']>
    >().toEqualTypeOf<Promise<Team | TeamSummary | null>>();
    expectTypeOf<ReturnType<WorkspaceCatalog['listTeams']>>().toEqualTypeOf<
      Promise<readonly TeamSummary[]>
    >();
    expectTypeOf<
      Parameters<WorkspaceCatalog['setCurrentTeam']>
    >().toEqualTypeOf<[id: TeamId | null]>();
    expectTypeOf<ReturnType<WorkspaceCatalog['getWorkspace']>>().toEqualTypeOf<
      Promise<WorkspaceSummary | null>
    >();
  });

  it('defines explicit Recent and Project query variants', () => {
    expectTypeOf<WorkspaceQuery>().toEqualTypeOf<
      | RecentWorkspaceQuery
      | ProjectWorkspaceQuery
      | DraftWorkspaceQuery
      | SharedWorkspaceQuery
      | FavoriteWorkspaceQuery
    >();

    const readQuery = (query: WorkspaceQuery) => {
      switch (query.kind) {
        case 'recent':
          expectTypeOf(query.userId).toEqualTypeOf<UserId>();
          expectTypeOf<
            HasKey<typeof query, 'projectId'>
          >().toEqualTypeOf<false>();
          break;
        case 'project':
          expectTypeOf(query.projectId).toEqualTypeOf<ProjectId>();
          expectTypeOf<HasKey<typeof query, 'userId'>>().toEqualTypeOf<false>();
          break;
      }
    };

    expectTypeOf(readQuery).parameter(0).toEqualTypeOf<WorkspaceQuery>();
  });

  it('keeps visits composite-keyed and content outside the catalog', () => {
    expectTypeOf<WorkspaceVisit>().toEqualTypeOf<{
      workspaceId: WorkspaceId;
      userId: UserId;
      lastOpenedAt: number;
    }>();
    expectTypeOf<HasKey<WorkspaceVisit, 'id'>>().toEqualTypeOf<false>();
    expectTypeOf<HasKey<Workspace, 'pages'>>().toEqualTypeOf<false>();
    expectTypeOf<HasKey<Workspace, 'content'>>().toEqualTypeOf<false>();
  });

  it('exposes summaries with visit projection metadata', () => {
    expectTypeOf<WorkspaceSummary>().toMatchTypeOf<Workspace>();
    expectTypeOf<WorkspaceSummary['lastOpenedAt']>().toEqualTypeOf<
      number | null
    >();
    expectTypeOf<LocalIdentity>().toEqualTypeOf<{ userId: UserId }>();
  });

  it('requires canonical IDs and actor metadata in create inputs', () => {
    expectTypeOf<CreateProjectInput>().toEqualTypeOf<{
      id: ProjectId;
      teamId: TeamId;
      name: string;
      actorId: UserId;
      at: number;
    }>();
    expectTypeOf<CreateWorkspaceInput>()
      .toHaveProperty('id')
      .toEqualTypeOf<WorkspaceId>();
    expectTypeOf<CreateWorkspaceInput>()
      .toHaveProperty('actorId')
      .toEqualTypeOf<UserId>();
    expectTypeOf<CreateWorkspaceInput>()
      .toHaveProperty('at')
      .toEqualTypeOf<number>();
    expectTypeOf<
      HasKey<CreateWorkspaceInput, 'thumbnail'>
    >().toEqualTypeOf<false>();
  });

  it('requires deterministic actor and timestamp metadata for rename and move', () => {
    expectTypeOf<RenameWorkspaceInput>().toEqualTypeOf<{
      id: WorkspaceId;
      name: string;
      actorId: UserId;
      at: number;
    }>();
    expectTypeOf<MoveWorkspaceInput>().toEqualTypeOf<{
      id: WorkspaceId;
      location: WorkspaceLocation;
      actorId: UserId;
      at: number;
    }>();
  });

  it('defines the complete async port', () => {
    expectTypeOf<
      WorkspaceCatalog['previews']
    >().toEqualTypeOf<WorkspacePreviewRepository>();
    expectTypeOf<
      ReturnType<WorkspaceCatalog['getLocalIdentity']>
    >().toEqualTypeOf<Promise<LocalIdentity>>();
    expectTypeOf<
      ReturnType<WorkspaceCatalog['createWorkspace']>
    >().toEqualTypeOf<Promise<Workspace>>();
    expectTypeOf<
      Parameters<WorkspaceCatalog['renameWorkspace']>
    >().toEqualTypeOf<[input: RenameWorkspaceInput]>();
    expectTypeOf<Parameters<WorkspaceCatalog['moveWorkspace']>>().toEqualTypeOf<
      [input: MoveWorkspaceInput]
    >();
  });

  it('does not allow a project location to carry per-user ownership', () => {
    expectTypeOf<
      HasKey<ProjectWorkspaceLocation, 'ownerId'>
    >().toEqualTypeOf<false>();
  });
});
