import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { it as propertyTest } from '@fast-check/vitest';
import { CATALOG_SCHEMA_VERSION } from '../../../src/catalog';
import {
  CatalogCodecError,
  decodeProject,
  decodeTeam,
  decodeWorkspace,
  decodeWorkspaceLocation,
  decodeWorkspaceVisit,
  encodeProject,
  encodeTeam,
  encodeWorkspace,
  encodeWorkspaceLocation,
  encodeWorkspaceVisit,
  type Project,
  type ProjectId,
  type Team,
  type TeamId,
  type UserId,
  type Workspace,
  type WorkspaceId,
  type WorkspaceLocation,
  type WorkspaceVisit,
} from '../../../src/catalog';

const asUserId = (value: string) => value as UserId;
const asTeamId = (value: string) => value as TeamId;
const asProjectId = (value: string) => value as ProjectId;
const asWorkspaceId = (value: string) => value as WorkspaceId;

const text = fc.string({ maxLength: 40 });
const idText = fc.string({ minLength: 1, maxLength: 40 });
const timestamp = fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER });
const nullableTimestamp = fc.option(timestamp, { nil: null });

const userIdArbitrary = idText.map(asUserId);
const teamIdArbitrary = idText.map(asTeamId);
const projectIdArbitrary = idText.map(asProjectId);
const workspaceIdArbitrary = idText.map(asWorkspaceId);

const locationArbitrary: fc.Arbitrary<WorkspaceLocation> = fc.oneof(
  fc.record({
    kind: fc.constant('project' as const),
    teamId: teamIdArbitrary,
    projectId: projectIdArbitrary,
  }),
  fc.record({ kind: fc.constant('draft' as const), userId: userIdArbitrary }),
);

const teamArbitrary: fc.Arbitrary<Team> = fc.record({
  id: teamIdArbitrary,
  name: text,
  createdBy: userIdArbitrary,
  createdAt: timestamp,
  updatedAt: timestamp,
});

const projectArbitrary: fc.Arbitrary<Project> = fc.record({
  id: projectIdArbitrary,
  teamId: teamIdArbitrary,
  name: text,
  sortKey: text,
  createdBy: userIdArbitrary,
  updatedBy: userIdArbitrary,
  createdAt: timestamp,
  updatedAt: timestamp,
  trashedAt: nullableTimestamp,
});

const workspaceArbitrary: fc.Arbitrary<Workspace> = fc.record({
  id: workspaceIdArbitrary,
  name: text,
  location: locationArbitrary,
  sortKey: text,
  createdBy: userIdArbitrary,
  updatedBy: userIdArbitrary,
  createdAt: timestamp,
  updatedAt: timestamp,
  trashedAt: nullableTimestamp,
});

// A persisted visit carries identity only; its timestamp lives in the
// grow-only register the catalog derives `lastOpenedAt` from.
const visitArbitrary: fc.Arbitrary<
  Pick<WorkspaceVisit, 'workspaceId' | 'userId'>
> = fc.record({
  workspaceId: workspaceIdArbitrary,
  userId: userIdArbitrary,
});

const teamFixture: Team = {
  id: asTeamId('team-fixture'),
  name: 'Fixture team',
  createdBy: asUserId('team-owner'),
  createdAt: 10,
  updatedAt: 11,
};
const persistedTeamFixture = {
  schemaVersion: CATALOG_SCHEMA_VERSION,
  recordType: 'team',
  id: 'team-fixture',
  name: 'Fixture team',
  createdBy: 'team-owner',
  createdAt: 10,
  updatedAt: 11,
} as const;

const projectFixture: Project = {
  id: asProjectId('project-fixture'),
  teamId: asTeamId('team-fixture'),
  name: 'Fixture project',
  sortKey: 'project-sort',
  createdBy: asUserId('project-creator'),
  updatedBy: asUserId('project-editor'),
  createdAt: 20,
  updatedAt: 21,
  trashedAt: 22,
};
const persistedProjectFixture = {
  schemaVersion: CATALOG_SCHEMA_VERSION,
  recordType: 'project',
  id: 'project-fixture',
  teamId: 'team-fixture',
  name: 'Fixture project',
  sortKey: 'project-sort',
  createdBy: 'project-creator',
  updatedBy: 'project-editor',
  createdAt: 20,
  updatedAt: 21,
  trashedAt: 22,
} as const;

const projectLocationFixture: WorkspaceLocation = {
  kind: 'project',
  teamId: asTeamId('standalone-project-team'),
  projectId: asProjectId('standalone-project'),
};
const persistedProjectLocationFixture = {
  schemaVersion: CATALOG_SCHEMA_VERSION,
  recordType: 'workspace-location',
  locationKind: 'project',
  teamId: 'standalone-project-team',
  projectId: 'standalone-project',
} as const;

const projectWorkspaceFixture: Workspace = {
  id: asWorkspaceId('project-workspace-fixture'),
  name: 'Fixture project workspace',
  location: {
    kind: 'project',
    teamId: asTeamId('team-fixture'),
    projectId: asProjectId('project-fixture'),
  },
  sortKey: 'workspace-sort',
  createdBy: asUserId('workspace-creator'),
  updatedBy: asUserId('workspace-editor'),
  createdAt: 40,
  updatedAt: 41,
  trashedAt: 42,
};
const persistedProjectWorkspaceFixture = {
  schemaVersion: CATALOG_SCHEMA_VERSION,
  recordType: 'workspace',
  id: 'project-workspace-fixture',
  name: 'Fixture project workspace',
  teamId: 'team-fixture',
  locationKind: 'project',
  projectId: 'project-fixture',
  sortKey: 'workspace-sort',
  createdBy: 'workspace-creator',
  updatedBy: 'workspace-editor',
  createdAt: 40,
  updatedAt: 41,
  trashedAt: 42,
} as const;

const visitFixture: Pick<WorkspaceVisit, 'workspaceId' | 'userId'> = {
  workspaceId: asWorkspaceId('visited-fixture'),
  userId: asUserId('visitor-fixture'),
};
const persistedVisitFixture = {
  schemaVersion: CATALOG_SCHEMA_VERSION,
  recordType: 'workspace-visit',
  workspaceId: 'visited-fixture',
  userId: 'visitor-fixture',
} as const;

describe('WorkspaceCatalog codec roundtrip invariants', () => {
  it('matches independently authored domain and wire fixtures in both directions', () => {
    expect
      .soft(encodeWorkspaceLocation(projectLocationFixture))
      .toEqual(persistedProjectLocationFixture);
    expect
      .soft(decodeWorkspaceLocation(persistedProjectLocationFixture))
      .toEqual(projectLocationFixture);
    expect.soft(encodeTeam(teamFixture)).toEqual(persistedTeamFixture);
    expect.soft(decodeTeam(persistedTeamFixture)).toEqual(teamFixture);
    expect.soft(encodeProject(projectFixture)).toEqual(persistedProjectFixture);
    expect.soft(decodeProject(persistedProjectFixture)).toEqual(projectFixture);
    expect
      .soft(encodeWorkspace(projectWorkspaceFixture))
      .toStrictEqual(persistedProjectWorkspaceFixture);
    expect
      .soft(decodeWorkspace(persistedProjectWorkspaceFixture))
      .toEqual(projectWorkspaceFixture);
    expect
      .soft(encodeWorkspaceVisit(visitFixture))
      .toEqual(persistedVisitFixture);
    expect
      .soft(decodeWorkspaceVisit(persistedVisitFixture))
      .toEqual(visitFixture);
  });

  it('roundtrips every valid Team through a versioned persisted record', () => {
    fc.assert(
      fc.property(teamArbitrary, (team) => {
        expect(decodeTeam(encodeTeam(team))).toEqual(team);
      }),
      { numRuns: 300 },
    );
  });

  it('roundtrips every valid Project without losing audit, trash, or ordering fields', () => {
    fc.assert(
      fc.property(projectArbitrary, (project) => {
        expect(decodeProject(encodeProject(project))).toEqual(project);
      }),
      { numRuns: 300 },
    );
  });

  it('roundtrips every valid Workspace and both location discriminants', () => {
    fc.assert(
      fc.property(workspaceArbitrary, (workspace) => {
        expect(decodeWorkspace(encodeWorkspace(workspace))).toEqual(workspace);
      }),
      { numRuns: 400 },
    );
  });

  it('roundtrips WorkspaceLocation for Project values', () => {
    fc.assert(
      fc.property(locationArbitrary, (location) => {
        expect(
          decodeWorkspaceLocation(encodeWorkspaceLocation(location)),
        ).toEqual(location);
      }),
      { numRuns: 300 },
    );
  });

  it('roundtrips composite-keyed Workspace visits without generating an ID', () => {
    fc.assert(
      fc.property(visitArbitrary, (visit) => {
        const decoded = decodeWorkspaceVisit(encodeWorkspaceVisit(visit));
        expect(decoded).toEqual(visit);
        expect(decoded).not.toHaveProperty('id');
      }),
      { numRuns: 300 },
    );
  });

  it('edge: preserves empty/unicode values, zero/tied timestamps, and nullable fields', () => {
    const workspace: Workspace = {
      id: asWorkspaceId('工作区-🌈'),
      name: '',
      location: {
        kind: 'project',
        teamId: asTeamId('团队'),
        projectId: asProjectId('项目'),
      },
      sortKey: '',
      createdBy: asUserId('用户'),
      updatedBy: asUserId('用户'),
      createdAt: 0,
      updatedAt: 0,
      trashedAt: null,
    };

    expect(decodeWorkspace(encodeWorkspace(workspace))).toEqual(workspace);
    expect(
      decodeProject(
        encodeProject({
          id: asProjectId('p'),
          teamId: asTeamId('t'),
          name: '',
          sortKey: '',
          createdBy: asUserId('u'),
          updatedBy: asUserId('u'),
          createdAt: 7,
          updatedAt: 7,
          trashedAt: 7,
        }),
      ),
    ).toMatchObject({ createdAt: 7, updatedAt: 7, trashedAt: 7 });
  });

  it('rejects malformed wire records and validates headers before payloads', () => {
    expect.soft(() => decodeTeam(null)).toThrow(CatalogCodecError);
    expect
      .soft(() => decodeTeam({ ...persistedTeamFixture, extra: true }))
      .toThrow('unexpected fields');
    expect
      .soft(() =>
        decodeProject({
          ...persistedProjectFixture,
          recordType: 'team',
        }),
      )
      .toThrow('expected recordType project');
    expect
      .soft(() =>
        decodeWorkspaceVisit({
          ...persistedVisitFixture,
          recordType: 'workspace',
        }),
      )
      .toThrow('expected recordType workspace-visit');

    expect
      .soft(() =>
        decodeTeam({
          ...persistedTeamFixture,
          schemaVersion: CATALOG_SCHEMA_VERSION + 1,
          extra: true,
        }),
      )
      .toThrow(`unsupported schemaVersion ${CATALOG_SCHEMA_VERSION + 1}`);
    expect
      .soft(() =>
        decodeProject({
          ...persistedProjectFixture,
          recordType: 'team',
          extra: true,
        }),
      )
      .toThrow('expected recordType project');
    expect
      .soft(() =>
        decodeWorkspaceLocation({
          schemaVersion: CATALOG_SCHEMA_VERSION + 1,
          recordType: 'workspace-location',
          locationKind: 'invalid',
          extra: true,
        }),
      )
      .toThrow(`unsupported schemaVersion ${CATALOG_SCHEMA_VERSION + 1}`);
    expect
      .soft(() =>
        decodeWorkspace({
          ...persistedProjectWorkspaceFixture,
          recordType: 'project',
          locationKind: 'invalid',
          extra: true,
        }),
      )
      .toThrow('expected recordType workspace');

    expect
      .soft(() => decodeTeam({ ...persistedTeamFixture, id: '' }))
      .toThrow('id must not be empty');
    expect
      .soft(() => decodeProject({ ...persistedProjectFixture, teamId: '' }))
      .toThrow('teamId must not be empty');
    expect
      .soft(() =>
        decodeWorkspace({
          ...persistedProjectWorkspaceFixture,
          projectId: '',
        }),
      )
      .toThrow('projectId must not be empty');
    expect
      .soft(() =>
        decodeWorkspaceVisit({ ...persistedVisitFixture, userId: '' }),
      )
      .toThrow('userId must not be empty');

    expect
      .soft(() => decodeTeam({ ...persistedTeamFixture, createdAt: -1 }))
      .toThrow('createdAt must be a finite non-negative number');
    expect
      .soft(() =>
        decodeProject({ ...persistedProjectFixture, updatedAt: Number.NaN }),
      )
      .toThrow('updatedAt must be a finite non-negative number');
    expect
      .soft(() =>
        decodeWorkspace({
          ...persistedProjectWorkspaceFixture,
          trashedAt: Number.POSITIVE_INFINITY,
        }),
      )
      .toThrow('trashedAt must be a finite non-negative number');

    expect
      .soft(() =>
        decodeWorkspaceLocation({
          schemaVersion: CATALOG_SCHEMA_VERSION,
          recordType: 'workspace-location',
          locationKind: 'folder',
          teamId: 'team',
        }),
      )
      .toThrow('locationKind must be project');
    expect
      .soft(() =>
        decodeWorkspace({
          ...persistedProjectWorkspaceFixture,
          locationKind: 'folder',
        }),
      )
      .toThrow('locationKind must be project');
  });
});

propertyTest.prop([fc.string({ minLength: 1, maxLength: 40 })])(
  'draft location round-trips and cannot claim a team',
  (userId) => {
    const draft = { kind: 'draft' as const, userId: asUserId(userId) };
    const persisted = encodeWorkspaceLocation(draft);
    expect(decodeWorkspaceLocation(persisted)).toEqual(draft);
    expect(persisted).not.toHaveProperty('teamId');
    expect(() =>
      decodeWorkspaceLocation({ ...persisted, teamId: 'foreign' }),
    ).toThrow(CatalogCodecError);
  },
);
