import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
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

const draftLocationArbitrary: fc.Arbitrary<WorkspaceLocation> = fc.record({
  kind: fc.constant('draft' as const),
  teamId: teamIdArbitrary,
  ownerId: userIdArbitrary,
});

const projectLocationArbitrary: fc.Arbitrary<WorkspaceLocation> = fc.record({
  kind: fc.constant('project' as const),
  teamId: teamIdArbitrary,
  projectId: projectIdArbitrary,
});

const locationArbitrary = fc.oneof(
  draftLocationArbitrary,
  projectLocationArbitrary,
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

const draftLocationFixture: WorkspaceLocation = {
  kind: 'draft',
  teamId: asTeamId('standalone-draft-team'),
  ownerId: asUserId('standalone-draft-owner'),
};
const persistedDraftLocationFixture = {
  schemaVersion: CATALOG_SCHEMA_VERSION,
  recordType: 'workspace-location',
  locationKind: 'draft',
  teamId: 'standalone-draft-team',
  ownerId: 'standalone-draft-owner',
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

const draftWorkspaceFixture: Workspace = {
  id: asWorkspaceId('draft-fixture'),
  name: 'Fixture draft',
  location: {
    kind: 'draft',
    teamId: asTeamId('team-fixture'),
    ownerId: asUserId('draft-owner'),
  },
  sortKey: 'draft-sort',
  createdBy: asUserId('draft-creator'),
  updatedBy: asUserId('draft-editor'),
  createdAt: 30,
  updatedAt: 31,
  trashedAt: null,
};
const persistedDraftWorkspaceFixture = {
  schemaVersion: CATALOG_SCHEMA_VERSION,
  recordType: 'workspace',
  id: 'draft-fixture',
  name: 'Fixture draft',
  teamId: 'team-fixture',
  locationKind: 'draft',
  ownerId: 'draft-owner',
  sortKey: 'draft-sort',
  createdBy: 'draft-creator',
  updatedBy: 'draft-editor',
  createdAt: 30,
  updatedAt: 31,
  trashedAt: null,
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
  workspaceId: asWorkspaceId('draft-fixture'),
  userId: asUserId('visitor-fixture'),
};
const persistedVisitFixture = {
  schemaVersion: CATALOG_SCHEMA_VERSION,
  recordType: 'workspace-visit',
  workspaceId: 'draft-fixture',
  userId: 'visitor-fixture',
} as const;

describe('WorkspaceCatalog codec roundtrip invariants', () => {
  it('encodes standalone location variants to independent wire fixtures field-for-field', () => {
    expect(encodeWorkspaceLocation(draftLocationFixture)).toEqual(
      persistedDraftLocationFixture,
    );
    expect(encodeWorkspaceLocation(projectLocationFixture)).toEqual(
      persistedProjectLocationFixture,
    );
  });

  it('decodes independent standalone location fixtures field-for-field', () => {
    expect(decodeWorkspaceLocation(persistedDraftLocationFixture)).toEqual(
      draftLocationFixture,
    );
    expect(decodeWorkspaceLocation(persistedProjectLocationFixture)).toEqual(
      projectLocationFixture,
    );
  });

  it('encodes fixed domain fixtures to independent wire fixtures field-for-field', () => {
    expect(encodeTeam(teamFixture)).toEqual(persistedTeamFixture);
    expect(encodeProject(projectFixture)).toEqual(persistedProjectFixture);
    expect(encodeWorkspace(draftWorkspaceFixture)).toEqual(
      persistedDraftWorkspaceFixture,
    );
    expect(encodeWorkspace(projectWorkspaceFixture)).toEqual(
      persistedProjectWorkspaceFixture,
    );
    expect(encodeWorkspaceVisit(visitFixture)).toEqual(persistedVisitFixture);
  });

  it('decodes independent wire fixtures to domain records field-for-field', () => {
    expect(decodeTeam(persistedTeamFixture)).toEqual(teamFixture);
    expect(decodeProject(persistedProjectFixture)).toEqual(projectFixture);
    expect(decodeWorkspace(persistedDraftWorkspaceFixture)).toEqual(
      draftWorkspaceFixture,
    );
    expect(decodeWorkspace(persistedProjectWorkspaceFixture)).toEqual(
      projectWorkspaceFixture,
    );
    expect(decodeWorkspaceVisit(persistedVisitFixture)).toEqual(visitFixture);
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

  it('roundtrips WorkspaceLocation independently for Draft and Project values', () => {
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

  it('encodes a plain persisted shape distinct from the nested domain object', () => {
    const workspace: Workspace = {
      id: asWorkspaceId('workspace'),
      name: 'Shape',
      location: {
        kind: 'draft',
        teamId: asTeamId('team'),
        ownerId: asUserId('owner'),
      },
      sortKey: 'a0',
      createdBy: asUserId('owner'),
      updatedBy: asUserId('owner'),
      createdAt: 1,
      updatedAt: 1,
      trashedAt: null,
    };
    const encoded = encodeWorkspace(workspace);

    expect(encoded).toMatchObject({
      schemaVersion: CATALOG_SCHEMA_VERSION,
      recordType: 'workspace',
    });
    expect(encoded).not.toHaveProperty('location');
    expect(encoded).toHaveProperty('locationKind', workspace.location.kind);
  });

  it('rejects non-records, extra fields, and wrong record types', () => {
    expect(() => decodeTeam(null)).toThrow(CatalogCodecError);
    expect(() => decodeTeam({ ...persistedTeamFixture, extra: true })).toThrow(
      'unexpected fields',
    );
    expect(() =>
      decodeProject({
        ...persistedProjectFixture,
        recordType: 'team',
      }),
    ).toThrow('expected recordType project');
    expect(() =>
      decodeWorkspaceVisit({
        ...persistedVisitFixture,
        recordType: 'workspace',
      }),
    ).toThrow('expected recordType workspace-visit');
  });

  it('validates record headers before exact fields and discriminants', () => {
    expect(() =>
      decodeTeam({
        ...persistedTeamFixture,
        schemaVersion: CATALOG_SCHEMA_VERSION + 1,
        extra: true,
      }),
    ).toThrow(`unsupported schemaVersion ${CATALOG_SCHEMA_VERSION + 1}`);
    expect(() =>
      decodeProject({
        ...persistedProjectFixture,
        recordType: 'team',
        extra: true,
      }),
    ).toThrow('expected recordType project');
    expect(() =>
      decodeWorkspaceLocation({
        schemaVersion: CATALOG_SCHEMA_VERSION + 1,
        recordType: 'workspace-location',
        locationKind: 'invalid',
        extra: true,
      }),
    ).toThrow(`unsupported schemaVersion ${CATALOG_SCHEMA_VERSION + 1}`);
    expect(() =>
      decodeWorkspace({
        ...persistedDraftWorkspaceFixture,
        recordType: 'project',
        locationKind: 'invalid',
        extra: true,
      }),
    ).toThrow('expected recordType workspace');
  });

  it('rejects empty canonical IDs in every record family', () => {
    expect(() => decodeTeam({ ...persistedTeamFixture, id: '' })).toThrow(
      'id must not be empty',
    );
    expect(() =>
      decodeProject({ ...persistedProjectFixture, teamId: '' }),
    ).toThrow('teamId must not be empty');
    expect(() =>
      decodeWorkspace({ ...persistedDraftWorkspaceFixture, ownerId: '' }),
    ).toThrow('ownerId must not be empty');
    expect(() =>
      decodeWorkspace({
        ...persistedProjectWorkspaceFixture,
        projectId: '',
      }),
    ).toThrow('projectId must not be empty');
    expect(() =>
      decodeWorkspaceVisit({ ...persistedVisitFixture, userId: '' }),
    ).toThrow('userId must not be empty');
  });

  it('rejects negative and non-finite timestamps', () => {
    expect(() =>
      decodeTeam({ ...persistedTeamFixture, createdAt: -1 }),
    ).toThrow('createdAt must be a finite non-negative number');
    expect(() =>
      decodeProject({ ...persistedProjectFixture, updatedAt: Number.NaN }),
    ).toThrow('updatedAt must be a finite non-negative number');
    expect(() =>
      decodeWorkspace({
        ...persistedDraftWorkspaceFixture,
        trashedAt: Number.POSITIVE_INFINITY,
      }),
    ).toThrow('trashedAt must be a finite non-negative number');
    expect(() =>
      decodeWorkspaceVisit({ ...persistedVisitFixture, userId: '' }),
    ).toThrow('userId must not be empty');
  });

  it('rejects invalid location discriminants', () => {
    expect(() =>
      decodeWorkspaceLocation({
        schemaVersion: CATALOG_SCHEMA_VERSION,
        recordType: 'workspace-location',
        locationKind: 'folder',
        teamId: 'team',
      }),
    ).toThrow('locationKind must be draft or project');
    expect(() =>
      decodeWorkspace({
        ...persistedDraftWorkspaceFixture,
        locationKind: 'folder',
      }),
    ).toThrow('locationKind must be draft or project');
  });
});
