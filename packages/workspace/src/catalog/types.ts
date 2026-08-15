type BrandedString<Name extends string> = string & {
  readonly __brand: Name;
};

/** Canonical public identifiers retain strings as their persisted representation. */
export type UserId = BrandedString<'UserId'>;
export type TeamId = BrandedString<'TeamId'>;
export type ProjectId = BrandedString<'ProjectId'>;
export type WorkspaceId = BrandedString<'WorkspaceId'>;

/**
 * Durable reference understood by the thumbnail loader.
 *
 * The existing local index stores the same representation as a string, but the
 * catalog owns this type so its domain does not depend on that legacy adapter.
 */
export type ThumbnailReference = string;

export interface LocalIdentity {
  userId: UserId;
}

export interface Team {
  id: TeamId;
  name: string;
  createdBy: UserId;
  createdAt: number;
  updatedAt: number;
}

/**
 * Outcome of switching the current Team.
 *
 * Structured rather than thrown: an unknown Team is an ordinary answer for a
 * caller holding a stale id (a Team removed by another client, a restored
 * link), not an exceptional condition. The union is total — `MissingTeam` is
 * the only way the write can be refused, because the id is the only input.
 *
 * A row an implementation cannot DECODE is `MissingTeam` too, deliberately
 * rather than a reason of its own: listing already omits such a row, so it is
 * absent from every Team a caller could offer, and no consumer could act on
 * the distinction — the choice simply is not available either way.
 */
export type SetCurrentTeamResult =
  | { readonly ok: true; readonly team: Team }
  | {
      readonly ok: false;
      readonly reason: 'MissingTeam';
      readonly teamId: TeamId;
    };

export interface Project {
  id: ProjectId;
  teamId: TeamId;
  name: string;
  sortKey: string;
  createdBy: UserId;
  updatedBy: UserId;
  createdAt: number;
  updatedAt: number;
  trashedAt: number | null;
}

export interface DraftWorkspaceLocation {
  kind: 'draft';
  teamId: TeamId;
  ownerId: UserId;
}

export interface ProjectWorkspaceLocation {
  kind: 'project';
  teamId: TeamId;
  projectId: ProjectId;
}

export type WorkspaceLocation =
  | DraftWorkspaceLocation
  | ProjectWorkspaceLocation;

export interface Workspace {
  id: WorkspaceId;
  name: string;
  location: WorkspaceLocation;
  sortKey: string;
  createdBy: UserId;
  updatedBy: UserId;
  createdAt: number;
  updatedAt: number;
  trashedAt: number | null;
}

export interface WorkspaceVisit {
  workspaceId: WorkspaceId;
  userId: UserId;
  lastOpenedAt: number;
}

/** Catalog projection used by collection screens; document Pages stay elsewhere. */
export interface WorkspaceSummary extends Workspace {
  lastOpenedAt: number | null;
  /**
   * Resolved from the preview manifest when the collection is read. The
   * manifest is the authority for what a workspace's preview points at, so this
   * is never stored on the workspace record itself.
   */
  thumbnail: ThumbnailReference | null;
}

export interface RecentWorkspaceQuery {
  kind: 'recent';
  teamId: TeamId;
  userId: UserId;
}

export interface DraftWorkspaceQuery {
  kind: 'drafts';
  teamId: TeamId;
  userId: UserId;
}

export interface ProjectWorkspaceQuery {
  kind: 'project';
  teamId: TeamId;
  projectId: ProjectId;
}

export type WorkspaceQuery =
  | RecentWorkspaceQuery
  | DraftWorkspaceQuery
  | ProjectWorkspaceQuery;

export interface CreateProjectInput {
  id: ProjectId;
  teamId: TeamId;
  name: string;
  actorId: UserId;
  at: number;
}

export interface CreateWorkspaceInput {
  id: WorkspaceId;
  name: string;
  location: WorkspaceLocation;
  actorId: UserId;
  at: number;
}

export interface RenameWorkspaceInput {
  id: WorkspaceId;
  name: string;
  actorId: UserId;
  at: number;
}

export interface MoveWorkspaceInput {
  id: WorkspaceId;
  location: WorkspaceLocation;
  actorId: UserId;
  at: number;
}
