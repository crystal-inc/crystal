import type {
  Project,
  ProjectId,
  RecentWorkspaceQuery,
  Team,
  TeamId,
  ThumbnailReference,
  UserId,
  Workspace,
  WorkspaceId,
  WorkspaceLocation,
  WorkspaceSummary,
  WorkspaceVisit,
} from './types';

const SCHEMA_VERSION = 1 as const;

interface PersistedRecord {
  schemaVersion: typeof SCHEMA_VERSION;
  recordType: string;
}

export interface PersistedTeam extends PersistedRecord {
  recordType: 'team';
  id: string;
  name: string;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

export interface PersistedProject extends PersistedRecord {
  recordType: 'project';
  id: string;
  teamId: string;
  name: string;
  sortKey: string;
  createdBy: string;
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
  trashedAt: number | null;
}

export interface PersistedDraftWorkspaceLocation extends PersistedRecord {
  recordType: 'workspace-location';
  locationKind: 'draft';
  teamId: string;
  ownerId: string;
}

export interface PersistedProjectWorkspaceLocation extends PersistedRecord {
  recordType: 'workspace-location';
  locationKind: 'project';
  teamId: string;
  projectId: string;
}

export type PersistedWorkspaceLocation =
  | PersistedDraftWorkspaceLocation
  | PersistedProjectWorkspaceLocation;

interface PersistedWorkspaceBase extends PersistedRecord {
  recordType: 'workspace';
  id: string;
  name: string;
  teamId: string;
  sortKey: string;
  thumbnail: string | null;
  createdBy: string;
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
  trashedAt: number | null;
}

export interface PersistedDraftWorkspace extends PersistedWorkspaceBase {
  locationKind: 'draft';
  ownerId: string;
}

export interface PersistedProjectWorkspace extends PersistedWorkspaceBase {
  locationKind: 'project';
  projectId: string;
}

export type PersistedWorkspace =
  | PersistedDraftWorkspace
  | PersistedProjectWorkspace;

export interface PersistedWorkspaceVisit extends PersistedRecord {
  recordType: 'workspace-visit';
  workspaceId: string;
  userId: string;
  lastOpenedAt: number;
}

export class CatalogCodecError extends TypeError {
  constructor(message: string) {
    super(`Invalid workspace catalog record: ${message}`);
    this.name = 'CatalogCodecError';
  }
}

export function encodeTeam(team: Team): PersistedTeam {
  return {
    schemaVersion: SCHEMA_VERSION,
    recordType: 'team',
    id: team.id,
    name: team.name,
    createdBy: team.createdBy,
    createdAt: team.createdAt,
    updatedAt: team.updatedAt,
  };
}

export function decodeTeam(raw: unknown): Team {
  const header = requireRecord(raw);
  requireHeader(header, 'team');
  const record = requireExactRecord(header, [
    'schemaVersion',
    'recordType',
    'id',
    'name',
    'createdBy',
    'createdAt',
    'updatedAt',
  ]);
  return {
    id: requireId(record.id, 'id') as TeamId,
    name: requireString(record.name, 'name'),
    createdBy: requireId(record.createdBy, 'createdBy') as UserId,
    createdAt: requireTimestamp(record.createdAt, 'createdAt'),
    updatedAt: requireTimestamp(record.updatedAt, 'updatedAt'),
  };
}

export function encodeProject(project: Project): PersistedProject {
  return {
    schemaVersion: SCHEMA_VERSION,
    recordType: 'project',
    id: project.id,
    teamId: project.teamId,
    name: project.name,
    sortKey: project.sortKey,
    createdBy: project.createdBy,
    updatedBy: project.updatedBy,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    trashedAt: project.trashedAt,
  };
}

export function decodeProject(raw: unknown): Project {
  const header = requireRecord(raw);
  requireHeader(header, 'project');
  const record = requireExactRecord(header, [
    'schemaVersion',
    'recordType',
    'id',
    'teamId',
    'name',
    'sortKey',
    'createdBy',
    'updatedBy',
    'createdAt',
    'updatedAt',
    'trashedAt',
  ]);
  return {
    id: requireId(record.id, 'id') as ProjectId,
    teamId: requireId(record.teamId, 'teamId') as TeamId,
    name: requireString(record.name, 'name'),
    sortKey: requireString(record.sortKey, 'sortKey'),
    createdBy: requireId(record.createdBy, 'createdBy') as UserId,
    updatedBy: requireId(record.updatedBy, 'updatedBy') as UserId,
    createdAt: requireTimestamp(record.createdAt, 'createdAt'),
    updatedAt: requireTimestamp(record.updatedAt, 'updatedAt'),
    trashedAt: requireNullableTimestamp(record.trashedAt, 'trashedAt'),
  };
}

export function encodeWorkspaceLocation(
  location: WorkspaceLocation,
): PersistedWorkspaceLocation {
  if (location.kind === 'draft') {
    return {
      schemaVersion: SCHEMA_VERSION,
      recordType: 'workspace-location',
      locationKind: 'draft',
      teamId: location.teamId,
      ownerId: location.ownerId,
    };
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    recordType: 'workspace-location',
    locationKind: 'project',
    teamId: location.teamId,
    projectId: location.projectId,
  };
}

export function decodeWorkspaceLocation(raw: unknown): WorkspaceLocation {
  const record = requireRecord(raw);
  requireHeader(record, 'workspace-location');
  if (record.locationKind === 'draft') {
    const draft = requireExactRecord(record, [
      'schemaVersion',
      'recordType',
      'locationKind',
      'teamId',
      'ownerId',
    ]);
    return {
      kind: 'draft',
      teamId: requireId(draft.teamId, 'teamId') as TeamId,
      ownerId: requireId(draft.ownerId, 'ownerId') as UserId,
    };
  }
  if (record.locationKind === 'project') {
    const project = requireExactRecord(record, [
      'schemaVersion',
      'recordType',
      'locationKind',
      'teamId',
      'projectId',
    ]);
    return {
      kind: 'project',
      teamId: requireId(project.teamId, 'teamId') as TeamId,
      projectId: requireId(project.projectId, 'projectId') as ProjectId,
    };
  }
  throw new CatalogCodecError('locationKind must be draft or project');
}

export function encodeWorkspace(workspace: Workspace): PersistedWorkspace {
  const base: PersistedWorkspaceBase = {
    schemaVersion: SCHEMA_VERSION,
    recordType: 'workspace',
    id: workspace.id,
    name: workspace.name,
    teamId: workspace.location.teamId,
    sortKey: workspace.sortKey,
    thumbnail: workspace.thumbnail,
    createdBy: workspace.createdBy,
    updatedBy: workspace.updatedBy,
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
    trashedAt: workspace.trashedAt,
  };
  if (workspace.location.kind === 'draft') {
    return {
      ...base,
      locationKind: 'draft',
      ownerId: workspace.location.ownerId,
    };
  }
  return {
    ...base,
    locationKind: 'project',
    projectId: workspace.location.projectId,
  };
}

export function decodeWorkspace(raw: unknown): Workspace {
  const record = requireRecord(raw);
  requireHeader(record, 'workspace');
  const baseKeys = [
    'schemaVersion',
    'recordType',
    'id',
    'name',
    'teamId',
    'locationKind',
    'sortKey',
    'thumbnail',
    'createdBy',
    'updatedBy',
    'createdAt',
    'updatedAt',
    'trashedAt',
  ];
  const specificKey =
    record.locationKind === 'draft'
      ? 'ownerId'
      : record.locationKind === 'project'
        ? 'projectId'
        : null;
  if (specificKey === null) {
    throw new CatalogCodecError('locationKind must be draft or project');
  }
  const workspace = requireExactRecord(record, [...baseKeys, specificKey]);
  const teamId = requireId(workspace.teamId, 'teamId') as TeamId;
  const location: WorkspaceLocation =
    workspace.locationKind === 'draft'
      ? {
          kind: 'draft',
          teamId,
          ownerId: requireId(workspace.ownerId, 'ownerId') as UserId,
        }
      : {
          kind: 'project',
          teamId,
          projectId: requireId(workspace.projectId, 'projectId') as ProjectId,
        };
  return {
    id: requireId(workspace.id, 'id') as WorkspaceId,
    name: requireString(workspace.name, 'name'),
    location,
    sortKey: requireString(workspace.sortKey, 'sortKey'),
    thumbnail: requireNullableString(
      workspace.thumbnail,
      'thumbnail',
    ) as ThumbnailReference | null,
    createdBy: requireId(workspace.createdBy, 'createdBy') as UserId,
    updatedBy: requireId(workspace.updatedBy, 'updatedBy') as UserId,
    createdAt: requireTimestamp(workspace.createdAt, 'createdAt'),
    updatedAt: requireTimestamp(workspace.updatedAt, 'updatedAt'),
    trashedAt: requireNullableTimestamp(workspace.trashedAt, 'trashedAt'),
  };
}

export function encodeWorkspaceVisit(
  visit: WorkspaceVisit,
): PersistedWorkspaceVisit {
  return {
    schemaVersion: SCHEMA_VERSION,
    recordType: 'workspace-visit',
    workspaceId: visit.workspaceId,
    userId: visit.userId,
    lastOpenedAt: visit.lastOpenedAt,
  };
}

export function decodeWorkspaceVisit(raw: unknown): WorkspaceVisit {
  const header = requireRecord(raw);
  requireHeader(header, 'workspace-visit');
  const record = requireExactRecord(header, [
    'schemaVersion',
    'recordType',
    'workspaceId',
    'userId',
    'lastOpenedAt',
  ]);
  return {
    workspaceId: requireId(record.workspaceId, 'workspaceId') as WorkspaceId,
    userId: requireId(record.userId, 'userId') as UserId,
    lastOpenedAt: requireTimestamp(record.lastOpenedAt, 'lastOpenedAt'),
  };
}

function requireRecord(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new CatalogCodecError('expected a plain record');
  }
  return raw as Record<string, unknown>;
}

function requireExactRecord(
  raw: unknown,
  expectedKeys: readonly string[],
): Record<string, unknown> {
  const record = requireRecord(raw);
  const actualKeys = Object.keys(record);
  if (
    actualKeys.length !== expectedKeys.length ||
    expectedKeys.some(
      (key) => !Object.prototype.hasOwnProperty.call(record, key),
    )
  ) {
    throw new CatalogCodecError(`unexpected fields: ${actualKeys.join(', ')}`);
  }
  return record;
}

function requireHeader(
  record: Record<string, unknown>,
  recordType: string,
): void {
  if (record.schemaVersion !== SCHEMA_VERSION) {
    throw new CatalogCodecError(
      `unsupported schemaVersion ${String(record.schemaVersion)}`,
    );
  }
  if (record.recordType !== recordType) {
    throw new CatalogCodecError(`expected recordType ${recordType}`);
  }
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new CatalogCodecError(`${field} must be a string`);
  }
  return value;
}

function requireId(value: unknown, field: string): string {
  const id = requireString(value, field);
  if (id.length === 0) {
    throw new CatalogCodecError(`${field} must not be empty`);
  }
  return id;
}

function requireNullableString(value: unknown, field: string): string | null {
  if (value === null) return null;
  return requireString(value, field);
}

function requireTimestamp(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new CatalogCodecError(
      `${field} must be a finite non-negative number`,
    );
  }
  return value;
}

function requireNullableTimestamp(
  value: unknown,
  field: string,
): number | null {
  if (value === null) return null;
  return requireTimestamp(value, field);
}

/** True exactly when a placement can be written without violating Team ownership. */
export function isWorkspaceLocationAllowed(
  location: WorkspaceLocation,
  project: Project | undefined,
): boolean {
  if (location.kind === 'draft') return true;
  return (
    project !== undefined &&
    project.trashedAt === null &&
    project.id === location.projectId &&
    project.teamId === location.teamId
  );
}

/**
 * Returns a deterministic copy ordered for Recent collections.
 * Unvisited summaries sort last so the helper remains total for projections.
 */
export function sortRecentWorkspaces(
  workspaces: readonly WorkspaceSummary[],
): WorkspaceSummary[] {
  return [...workspaces].sort(compareRecentWorkspaces);
}

/**
 * Derives the per-user Recent projection from catalog records.
 *
 * Duplicate visit records are resolved defensively to the latest timestamp;
 * persisted adapters normally enforce one record per composite visit key.
 */
export function selectRecentWorkspaces(
  workspaces: readonly Workspace[],
  visits: readonly WorkspaceVisit[],
  query: RecentWorkspaceQuery,
): WorkspaceSummary[] {
  const latestVisitByWorkspace = new Map<WorkspaceId, number>();
  for (const visit of visits) {
    if (visit.userId !== query.userId) continue;
    const previous = latestVisitByWorkspace.get(visit.workspaceId);
    if (previous === undefined || visit.lastOpenedAt > previous) {
      latestVisitByWorkspace.set(visit.workspaceId, visit.lastOpenedAt);
    }
  }

  const recent: WorkspaceSummary[] = [];
  for (const workspace of workspaces) {
    if (
      workspace.trashedAt !== null ||
      workspace.location.teamId !== query.teamId
    ) {
      continue;
    }
    const lastOpenedAt = latestVisitByWorkspace.get(workspace.id);
    if (lastOpenedAt === undefined) continue;
    recent.push({ ...workspace, lastOpenedAt });
  }
  return sortRecentWorkspaces(recent);
}

function compareRecentWorkspaces(
  left: WorkspaceSummary,
  right: WorkspaceSummary,
): number {
  const leftVisit = left.lastOpenedAt ?? Number.NEGATIVE_INFINITY;
  const rightVisit = right.lastOpenedAt ?? Number.NEGATIVE_INFINITY;
  if (leftVisit !== rightVisit) return rightVisit - leftVisit;
  if (left.sortKey !== right.sortKey)
    return left.sortKey < right.sortKey ? -1 : 1;
  if (left.id === right.id) return 0;
  return left.id < right.id ? -1 : 1;
}
