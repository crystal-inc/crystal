import { describe, expectTypeOf, it } from 'vitest';
import type { WorkspaceCatalog as CatalogSubpathPort } from '@repo/workspace/catalog';
// @ts-expect-error Persisted wire records are intentionally not root exports.
import type { PersistedTeam } from '@repo/workspace';
import type {
  CreateProjectInput,
  CreateWorkspaceInput,
  DraftWorkspaceQuery,
  LocalIdentity,
  MoveWorkspaceInput,
  ProjectId,
  ProjectWorkspaceLocation,
  ProjectWorkspaceQuery,
  RecentWorkspaceQuery,
  RenameWorkspaceInput,
  SetCurrentTeamResult,
  Team,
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

  it('narrows workspace placement by its discriminant', () => {
    const readLocation = (location: WorkspaceLocation) => {
      if (location.kind === 'draft') {
        expectTypeOf(location.ownerId).toEqualTypeOf<UserId>();
        expectTypeOf<
          HasKey<typeof location, 'projectId'>
        >().toEqualTypeOf<false>();
        return;
      }

      expectTypeOf(location.projectId).toEqualTypeOf<ProjectId>();
      expectTypeOf<HasKey<typeof location, 'ownerId'>>().toEqualTypeOf<false>();
    };

    expectTypeOf(readLocation).parameter(0).toEqualTypeOf<WorkspaceLocation>();
  });

  it('defines explicit Recent, current-user Draft, and Project query variants', () => {
    expectTypeOf<WorkspaceQuery>().toEqualTypeOf<
      RecentWorkspaceQuery | DraftWorkspaceQuery | ProjectWorkspaceQuery
    >();

    const readQuery = (query: WorkspaceQuery) => {
      switch (query.kind) {
        case 'recent':
          expectTypeOf(query.userId).toEqualTypeOf<UserId>();
          expectTypeOf<
            HasKey<typeof query, 'projectId'>
          >().toEqualTypeOf<false>();
          break;
        case 'drafts':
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
    expectTypeOf<HasKey<CreateWorkspaceInput, 'thumbnail'>>().toEqualTypeOf<
      false
    >();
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
    expectTypeOf<WorkspaceCatalog['previews']>().toEqualTypeOf<
      WorkspacePreviewRepository
    >();
    expectTypeOf<
      ReturnType<WorkspaceCatalog['getLocalIdentity']>
    >().toEqualTypeOf<Promise<LocalIdentity>>();
    expectTypeOf<
      ReturnType<WorkspaceCatalog['createWorkspace']>
    >().toEqualTypeOf<Promise<Workspace>>();
    expectTypeOf<Parameters<WorkspaceCatalog['renameWorkspace']>>().toEqualTypeOf<
      [input: RenameWorkspaceInput]
    >();
    expectTypeOf<Parameters<WorkspaceCatalog['moveWorkspace']>>().toEqualTypeOf<
      [input: MoveWorkspaceInput]
    >();
  });

  it('lists Teams and switches the current one through a total contract', () => {
    expectTypeOf<Parameters<WorkspaceCatalog['listTeams']>>().toEqualTypeOf<[]>();
    expectTypeOf<ReturnType<WorkspaceCatalog['listTeams']>>().toEqualTypeOf<
      Promise<readonly Team[]>
    >();

    expectTypeOf<Parameters<WorkspaceCatalog['setCurrentTeam']>>().toEqualTypeOf<
      [teamId: TeamId]
    >();
    expectTypeOf<
      ReturnType<WorkspaceCatalog['setCurrentTeam']>
    >().toEqualTypeOf<Promise<SetCurrentTeamResult>>();

    // Exhaustive over BOTH arms: a caller cannot read `team` without first
    // narrowing on `ok`, and the only failure carries the id it rejected.
    expectTypeOf<SetCurrentTeamResult>().toEqualTypeOf<
      | { readonly ok: true; readonly team: Team }
      | {
          readonly ok: false;
          readonly reason: 'MissingTeam';
          readonly teamId: TeamId;
        }
    >();

    const readResult = (result: SetCurrentTeamResult) => {
      if (result.ok) {
        expectTypeOf(result.team).toEqualTypeOf<Team>();
        expectTypeOf<HasKey<typeof result, 'reason'>>().toEqualTypeOf<false>();
        return;
      }
      expectTypeOf(result.reason).toEqualTypeOf<'MissingTeam'>();
      expectTypeOf(result.teamId).toEqualTypeOf<TeamId>();
      expectTypeOf<HasKey<typeof result, 'team'>>().toEqualTypeOf<false>();
    };
    expectTypeOf(readResult).parameter(0).toEqualTypeOf<SetCurrentTeamResult>();
  });

  it('does not allow a project location to carry Draft ownership', () => {
    expectTypeOf<
      HasKey<ProjectWorkspaceLocation, 'ownerId'>
    >().toEqualTypeOf<false>();
  });
});
