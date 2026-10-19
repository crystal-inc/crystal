import type {
  AccessLevel,
  AvatarReference,
  ResourceCapabilities,
  TeamRole,
} from '@repo/api-contracts';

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
  /** Attribution only; hosted ownership comes from authoritative membership. */
  createdBy: UserId;
  createdAt: number;
  updatedAt: number;
}

export type TeamSummary = Omit<Team, 'createdBy'> & {
  description: string | null;
  avatar: AvatarReference | null;
} & (
    | {
        authority: 'local';
        createdBy: UserId;
        role: null;
        contentAccess: null;
        capabilities: null;
      }
    | {
        authority: 'hosted';
        createdBy: UserId | null;
        role: TeamRole;
        contentAccess: AccessLevel;
        capabilities: ResourceCapabilities;
        revision: number;
      }
  );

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

export interface ProjectWorkspaceLocation {
  kind: 'project';
  teamId: TeamId;
  projectId: ProjectId;
}

export interface DraftWorkspaceLocation {
  kind: 'draft';
  userId: UserId;
}

/** Drafts are personal resources outside the team hierarchy. */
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
  teamId: TeamId | null;
  userId: UserId;
}

export interface ProjectWorkspaceQuery {
  kind: 'project';
  teamId: TeamId;
  projectId: ProjectId;
}

export interface DraftWorkspaceQuery {
  kind: 'drafts';
  userId: UserId;
}

export interface SharedWorkspaceQuery {
  kind: 'shared-with-me';
  userId: UserId;
}

export interface FavoriteWorkspaceQuery {
  kind: 'favorites';
  userId: UserId;
}

export type WorkspaceQuery =
  | RecentWorkspaceQuery
  | ProjectWorkspaceQuery
  | DraftWorkspaceQuery
  | SharedWorkspaceQuery
  | FavoriteWorkspaceQuery;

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
