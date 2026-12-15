import type {
  CreateProjectInput,
  CreateWorkspaceInput,
  LocalIdentity,
  MoveWorkspaceInput,
  Project,
  RenameWorkspaceInput,
  Team,
  TeamId,
  TeamSummary,
  UserId,
  Workspace,
  WorkspaceId,
  WorkspaceQuery,
  WorkspaceSummary,
} from './types';
import type { WorkspacePreviewRepository } from '../preview/types';
import type { PagePreviewRepository } from '../preview/pagePreviewTypes';

/**
 * Product-domain boundary for workspace metadata.
 *
 * Implementations may be local or remote; consumers do not observe storage or
 * synchronization details through this port.
 */
export interface WorkspaceCatalog {
  readonly previews: WorkspacePreviewRepository;
  /** Per-page pictures for the page picker; a catalog that renders its pages also writes them. */
  readonly pagePreviews: PagePreviewRepository;
  getLocalIdentity(): Promise<LocalIdentity>;
  listTeams(): Promise<readonly TeamSummary[]>;
  /** Local records retain their persisted shape; hosted projections may have unknown attribution. */
  getCurrentTeam(): Promise<Team | TeamSummary | null>;
  setCurrentTeam(id: TeamId | null): Promise<void>;
  getWorkspace(id: WorkspaceId): Promise<WorkspaceSummary | null>;
  listProjects(teamId: TeamId): Promise<readonly Project[]>;
  listWorkspaces(query: WorkspaceQuery): Promise<readonly WorkspaceSummary[]>;
  createProject(input: CreateProjectInput): Promise<Project>;
  createWorkspace(input: CreateWorkspaceInput): Promise<Workspace>;
  renameWorkspace(input: RenameWorkspaceInput): Promise<void>;
  moveWorkspace(input: MoveWorkspaceInput): Promise<void>;
  trashWorkspace(id: WorkspaceId, actorId: UserId, at: number): Promise<void>;
  /**
   * Record that a file's content changed at `at` (its `updatedAt` moves forward, never back).
   * Present where the catalog's records do not learn of content edits by themselves (the local
   * library); a hosted catalog's server keeps that time itself.
   */
  markEdited?(id: WorkspaceId, actorId: UserId, at: number): Promise<void>;
  /**
   * Record the current user's last-opened timestamp.
   *
   * Implementations must observe `signal` at their persistence commit boundary,
   * so aborting an in-flight call cannot leave a visit behind.
   */
  recordVisit(
    workspaceId: WorkspaceId,
    userId: UserId,
    at: number,
    options?: { signal?: AbortSignal },
  ): Promise<void>;
  subscribe(listener: () => void): () => void;
  destroy(): Promise<void>;
}
