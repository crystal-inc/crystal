import type {
  CreateProjectInput,
  CreateWorkspaceInput,
  LocalIdentity,
  MoveWorkspaceInput,
  Project,
  RenameWorkspaceInput,
  Team,
  TeamId,
  UserId,
  Workspace,
  WorkspaceId,
  WorkspaceQuery,
  WorkspaceSummary,
} from './types';

/**
 * Product-domain boundary for workspace metadata.
 *
 * Implementations may be local or remote; consumers do not observe storage or
 * synchronization details through this port.
 */
export interface WorkspaceCatalog {
  getLocalIdentity(): Promise<LocalIdentity>;
  getCurrentTeam(): Promise<Team>;
  listProjects(teamId: TeamId): Promise<readonly Project[]>;
  listWorkspaces(query: WorkspaceQuery): Promise<readonly WorkspaceSummary[]>;
  createProject(input: CreateProjectInput): Promise<Project>;
  createWorkspace(input: CreateWorkspaceInput): Promise<Workspace>;
  renameWorkspace(input: RenameWorkspaceInput): Promise<void>;
  moveWorkspace(input: MoveWorkspaceInput): Promise<void>;
  trashWorkspace(id: WorkspaceId, actorId: UserId, at: number): Promise<void>;
  recordVisit(
    workspaceId: WorkspaceId,
    userId: UserId,
    at: number,
  ): Promise<void>;
  subscribe(listener: () => void): () => void;
  destroy(): Promise<void>;
}
