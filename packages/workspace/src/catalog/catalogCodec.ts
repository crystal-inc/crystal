import {
  requireExactKeys,
  requireNonEmptyString,
  requireNullableTimestamp as requireNullableTimestampWith,
  requireRecord as requireRecordWith,
  requireString as requireStringWith,
  requireTimestamp as requireTimestampWith,
} from '../codec/primitives';
import type {
  Project,
  ProjectId,
  RecentWorkspaceQuery,
  Team,
  TeamId,
  UserId,
  Workspace,
  WorkspaceId,
  WorkspaceLocation,
  WorkspaceSummary,
  WorkspaceVisit,
} from './types';

/**
 * Bumped to 2 when `thumbnail` left the workspace record: the decoder rejects
 * unknown fields, so a v1 record carrying it is refused rather than half-read.
 */
export const CATALOG_SCHEMA_VERSION = 2 as const;
const SCHEMA_VERSION = CATALOG_SCHEMA_VERSION;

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

export interface PersistedProjectWorkspaceLocation extends PersistedRecord {
  recordType: 'workspace-location';
  locationKind: 'project';
  teamId: string;
  projectId: string;
}

export interface PersistedDraftWorkspaceLocation extends PersistedRecord {
  recordType: 'workspace-location';
  locationKind: 'draft';
  userId: string;
}

export type PersistedWorkspaceLocation =
  | PersistedProjectWorkspaceLocation
  | PersistedDraftWorkspaceLocation;

interface PersistedWorkspaceBase extends PersistedRecord {
  recordType: 'workspace';
  id: string;
  name: string;
  sortKey: string;
  createdBy: string;
  updatedBy: string;
  createdAt: number;
  updatedAt: number;
  trashedAt: number | null;
}

export interface PersistedProjectWorkspace extends PersistedWorkspaceBase {
  locationKind: 'project';
  teamId: string;
  projectId: string;
}

export interface PersistedDraftWorkspace extends PersistedWorkspaceBase {
  locationKind: 'draft';
  userId: string;
}

export type PersistedWorkspace =
  | PersistedProjectWorkspace
  | PersistedDraftWorkspace;

/**
 * Identity only. `lastOpenedAt` is derived from the visit's grow-only timestamp
 * register, so storing it here as well would be a second, regressable source.
 */
export interface PersistedWorkspaceVisit extends PersistedRecord {
  recordType: 'workspace-visit';
  workspaceId: string;
  userId: string;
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
      userId: location.userId,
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
      'userId',
    ]);
    return {
      kind: 'draft',
      userId: requireId(draft.userId, 'userId') as UserId,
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
  throw new CatalogCodecError('locationKind must be project or draft');
}

export function encodeWorkspace(workspace: Workspace): PersistedWorkspace {
  const base: PersistedWorkspaceBase = {
    schemaVersion: SCHEMA_VERSION,
    recordType: 'workspace',
    id: workspace.id,
    name: workspace.name,
    sortKey: workspace.sortKey,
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
      userId: workspace.location.userId,
    };
  }
  return {
    ...base,
    locationKind: 'project',
    teamId: workspace.location.teamId,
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
    'locationKind',
    'sortKey',
    'createdBy',
    'updatedBy',
    'createdAt',
    'updatedAt',
    'trashedAt',
  ];
  let location: WorkspaceLocation;
  let workspace: Record<string, unknown>;
  if (record.locationKind === 'draft') {
    workspace = requireExactRecord(record, [...baseKeys, 'userId']);
    location = {
      kind: 'draft',
      userId: requireId(workspace.userId, 'userId') as UserId,
    };
  } else if (record.locationKind === 'project') {
    workspace = requireExactRecord(record, [
      ...baseKeys,
      'teamId',
      'projectId',
    ]);
    location = {
      kind: 'project',
      teamId: requireId(workspace.teamId, 'teamId') as TeamId,
      projectId: requireId(workspace.projectId, 'projectId') as ProjectId,
    };
  } else {
    throw new CatalogCodecError('locationKind must be project or draft');
  }
  return {
    id: requireId(workspace.id, 'id') as WorkspaceId,
    name: requireString(workspace.name, 'name'),
    location,
    sortKey: requireString(workspace.sortKey, 'sortKey'),
    createdBy: requireId(workspace.createdBy, 'createdBy') as UserId,
    updatedBy: requireId(workspace.updatedBy, 'updatedBy') as UserId,
    createdAt: requireTimestamp(workspace.createdAt, 'createdAt'),
    updatedAt: requireTimestamp(workspace.updatedAt, 'updatedAt'),
    trashedAt: requireNullableTimestamp(workspace.trashedAt, 'trashedAt'),
  };
}

export function encodeWorkspaceVisit(
  visit: Pick<WorkspaceVisit, 'workspaceId' | 'userId'>,
): PersistedWorkspaceVisit {
  return {
    schemaVersion: SCHEMA_VERSION,
    recordType: 'workspace-visit',
    workspaceId: visit.workspaceId,
    userId: visit.userId,
  };
}

export function decodeWorkspaceVisit(
  raw: unknown,
): Pick<WorkspaceVisit, 'workspaceId' | 'userId'> {
  const header = requireRecord(raw);
  requireHeader(header, 'workspace-visit');
  const record = requireExactRecord(header, [
    'schemaVersion',
    'recordType',
    'workspaceId',
    'userId',
  ]);
  return {
    workspaceId: requireId(record.workspaceId, 'workspaceId') as WorkspaceId,
    userId: requireId(record.userId, 'userId') as UserId,
  };
}

const fail = (message: string) => new CatalogCodecError(message);

const requireRecord = (raw: unknown) => requireRecordWith(raw, fail);

function requireExactRecord(
  raw: unknown,
  expectedKeys: readonly string[],
): Record<string, unknown> {
  return requireExactKeys(requireRecord(raw), expectedKeys, fail);
}

function requireHeader(
  record: Record<string, unknown>,
  recordType: string,
): void {
  if (record.schemaVersion !== SCHEMA_VERSION) {
    throw fail(`unsupported schemaVersion ${String(record.schemaVersion)}`);
  }
  if (record.recordType !== recordType) {
    throw fail(`expected recordType ${recordType}`);
  }
}

const requireString = (value: unknown, field: string) =>
  requireStringWith(value, field, fail);
const requireId = (value: unknown, field: string) =>
  requireNonEmptyString(value, field, fail);
const requireTimestamp = (value: unknown, field: string) =>
  requireTimestampWith(value, field, fail);
const requireNullableTimestamp = (value: unknown, field: string) =>
  requireNullableTimestampWith(value, field, fail);

/** True exactly when a placement can be written without violating Team ownership. */
export function isWorkspaceLocationAllowed(
  location: WorkspaceLocation,
  project: Project | undefined,
): boolean {
  if (location.kind === 'draft') return project === undefined;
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

/** When `userId` last opened each workspace, from its visits. */
export function latestVisitByWorkspace(
  visits: readonly WorkspaceVisit[],
  userId: UserId,
): Map<WorkspaceId, number> {
  const latest = new Map<WorkspaceId, number>();
  for (const visit of visits) {
    if (visit.userId !== userId) continue;
    const previous = latest.get(visit.workspaceId);
    if (previous === undefined || visit.lastOpenedAt > previous)
      latest.set(visit.workspaceId, visit.lastOpenedAt);
  }
  return latest;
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
  const lastOpened = latestVisitByWorkspace(visits, query.userId);

  const recent: WorkspaceSummary[] = [];
  for (const workspace of workspaces) {
    if (
      workspace.trashedAt !== null ||
      (query.teamId === null
        ? workspace.location.kind !== 'draft' ||
          workspace.location.userId !== query.userId
        : workspace.location.kind !== 'project' ||
          workspace.location.teamId !== query.teamId)
    ) {
      continue;
    }
    const lastOpenedAt = lastOpened.get(workspace.id);
    if (lastOpenedAt === undefined) continue;
    recent.push({ ...workspace, lastOpenedAt, thumbnail: null });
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
