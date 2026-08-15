import type {
  CreateProjectInput,
  CreateWorkspaceInput,
  LocalIdentity,
  MoveWorkspaceInput,
  Project,
  RenameWorkspaceInput,
  SetCurrentTeamResult,
  Team,
  TeamId,
  UserId,
  Workspace,
  WorkspaceId,
  WorkspaceQuery,
  WorkspaceSummary,
} from './types';
import type { WorkspacePreviewRepository } from '../preview/types';

/**
 * Product-domain boundary for workspace metadata.
 *
 * Implementations may be local or remote; consumers do not observe storage or
 * synchronization details through this port.
 */
export interface WorkspaceCatalog {
  readonly previews: WorkspacePreviewRepository;
  getLocalIdentity(): Promise<LocalIdentity>;
  getCurrentTeam(): Promise<Team>;
  /**
   * Every Team this catalog holds, in a stable order.
   *
   * `getCurrentTeam` answers "which one am I in"; this answers "which ones
   * could I be in", which is what a Team selector needs to offer a choice.
   */
  listTeams(): Promise<readonly Team[]>;
  /**
   * Point the local identity at `teamId`, so subsequent Team-scoped reads
   * resolve against it.
   *
   * This selects a CONTEXT. It never moves content between Teams: a workspace
   * document — and therefore its Tokens — keeps the Team it was created under.
   */
  setCurrentTeam(teamId: TeamId): Promise<SetCurrentTeamResult>;
  // Failure style, so a caller knows which to expect: a method REJECTS when a
  // precondition the caller was responsible for is broken (an unknown Project,
  // a trashed Workspace), and RETURNS a result when the failure is an ordinary
  // answer the caller is expected to handle — `setCurrentTeam` is the first of
  // that second kind. New methods pick the arm that matches, rather than
  // defaulting to either.
  listProjects(teamId: TeamId): Promise<readonly Project[]>;
  listWorkspaces(query: WorkspaceQuery): Promise<readonly WorkspaceSummary[]>;
  createProject(input: CreateProjectInput): Promise<Project>;
  createWorkspace(input: CreateWorkspaceInput): Promise<Workspace>;
  renameWorkspace(input: RenameWorkspaceInput): Promise<void>;
  moveWorkspace(input: MoveWorkspaceInput): Promise<void>;
  trashWorkspace(id: WorkspaceId, actorId: UserId, at: number): Promise<void>;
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
