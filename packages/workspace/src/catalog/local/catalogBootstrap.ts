import * as Y from 'yjs';
import {
  decodeTeam,
  encodeProject,
  encodeTeam,
  encodeWorkspace,
  type PersistedTeam,
} from '../catalogCodec';
import { DEFAULT_WORKSPACE_NAME } from '../defaults';
import { createRecordMap, nextSortKey } from './catalogRecords';
import type { CatalogRoots } from './catalogRoots';
import { requireGeneratedId } from './catalogValidation';
import type {
  LocalIdentity,
  ProjectId,
  Team,
  TeamId,
  UserId,
  WorkspaceId,
} from '../types';

const IDENTITY_USER_ID = 'userId';
const IDENTITY_CURRENT_TEAM_ID = 'currentTeamId';

/**
 * Stands in for the signed-in person's name until there are accounts.
 *
 * It is the USER's name, not the team's: a fresh catalog names both its team
 * and its first project after whoever opened it, and both are ordinary records
 * the user can rename afterwards. When accounts arrive this is the one value
 * that starts coming from the session.
 */
const DEFAULT_USER_NAME = 'Default';

const defaultProjectName = (userName: string) => `${userName}'s project`;

interface CatalogBootstrap {
  userId: string;
  team: PersistedTeam;
  /**
   * Absent in catalogs bootstrapped before the first project and workspace were
   * seeded. Their payload is already persisted and is never rewritten, so they
   * keep opening without them rather than failing to decode.
   */
  projectId?: string;
  workspaceId?: string;
}

export function createBootstrap(
  generateId: () => string,
  at: number,
  ids?: {
    userId: string;
    teamId: string;
    projectId: string;
    workspaceId: string;
  },
  initial?: { userId?: string; seedWorkspace?: boolean },
): CatalogBootstrap {
  const userId = requireGeneratedId(
    ids?.userId ?? initial?.userId ?? generateId(),
    'User',
  ) as UserId;
  const teamId = requireGeneratedId(
    ids?.teamId ?? generateId(),
    'Team',
  ) as TeamId;
  const projectId = requireGeneratedId(
    ids?.projectId ?? generateId(),
    'Project',
  ) as ProjectId;
  const workspaceId = requireGeneratedId(
    ids?.workspaceId ?? generateId(),
    'Workspace',
  ) as WorkspaceId;
  return {
    userId,
    team: encodeTeam({
      id: teamId,
      name: DEFAULT_USER_NAME,
      createdBy: userId,
      createdAt: at,
      updatedAt: at,
    }),
    projectId,
    ...(initial?.seedWorkspace === false ? {} : { workspaceId }),
  };
}

export function decodeBootstrap(raw: unknown): {
  userId: UserId;
  team: Team;
  projectId: ProjectId | undefined;
  workspaceId: WorkspaceId | undefined;
} {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('Invalid local workspace catalog bootstrap');
  }
  const bootstrap = raw as Partial<CatalogBootstrap>;
  const userId = requireGeneratedId(bootstrap.userId ?? '', 'User') as UserId;
  const team = decodeTeam(bootstrap.team);
  if (team.createdBy !== userId) {
    throw new Error('Invalid local workspace catalog bootstrap ownership');
  }
  const projectId =
    bootstrap.projectId === undefined
      ? undefined
      : (requireGeneratedId(bootstrap.projectId, 'Project') as ProjectId);
  const workspaceId =
    bootstrap.workspaceId === undefined
      ? undefined
      : (requireGeneratedId(bootstrap.workspaceId, 'Workspace') as WorkspaceId);
  return { userId, team, projectId, workspaceId };
}

export function applyBootstrap(
  ydoc: Y.Doc,
  roots: CatalogRoots,
  bootstrap: {
    userId: UserId;
    team: Team;
    projectId?: ProjectId;
    workspaceId?: WorkspaceId;
  },
): void {
  ydoc.transact(() => {
    roots.identity.set(IDENTITY_USER_ID, bootstrap.userId);
    if (!roots.identity.has(IDENTITY_CURRENT_TEAM_ID))
      roots.identity.set(IDENTITY_CURRENT_TEAM_ID, bootstrap.team.id);
    if (!roots.teams.has(bootstrap.team.id)) {
      roots.teams.set(
        bootstrap.team.id,
        createRecordMap(encodeTeam(bootstrap.team), null),
      );
    }

    // This runs on every open, so the seeded project is recognised by its id
    // rather than created again. Trashing it leaves the record in place, which
    // is what stops a discarded first project from coming back.
    const { projectId } = bootstrap;
    if (projectId !== undefined && !roots.projects.has(projectId)) {
      const sortKey = nextSortKey(roots.projects);
      roots.projects.set(
        projectId,
        createRecordMap(
          encodeProject({
            id: projectId,
            teamId: bootstrap.team.id,
            name: defaultProjectName(DEFAULT_USER_NAME),
            sortKey,
            createdBy: bootstrap.userId,
            updatedBy: bootstrap.userId,
            createdAt: bootstrap.team.createdAt,
            updatedAt: bootstrap.team.createdAt,
            trashedAt: null,
          }),
          sortKey,
        ),
      );
    }

    // The project a fresh catalog opens on is not an empty shelf. Only the
    // catalog record is written — the document itself is created on first open,
    // exactly as it is for a workspace made from the add button.
    const { workspaceId } = bootstrap;
    if (
      workspaceId !== undefined &&
      projectId !== undefined &&
      !roots.workspaces.has(workspaceId)
    ) {
      const sortKey = nextSortKey(roots.workspaces);
      roots.workspaces.set(
        workspaceId,
        createRecordMap(
          encodeWorkspace({
            id: workspaceId,
            name: DEFAULT_WORKSPACE_NAME,
            location: {
              kind: 'project',
              teamId: bootstrap.team.id,
              projectId,
            },
            sortKey,
            createdBy: bootstrap.userId,
            updatedBy: bootstrap.userId,
            createdAt: bootstrap.team.createdAt,
            updatedAt: bootstrap.team.createdAt,
            trashedAt: null,
          }),
          sortKey,
        ),
      );
    }
  }, 'workspace-catalog-bootstrap');
}

export function readIdentity(identity: Y.Map<unknown>): LocalIdentity {
  const value = identity.get(IDENTITY_USER_ID);
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('Local workspace catalog identity is missing');
  }
  return { userId: value as UserId };
}

export function readCurrentTeamId(identity: Y.Map<unknown>): TeamId | null {
  const value = identity.get(IDENTITY_CURRENT_TEAM_ID);
  if (value === null) return null;
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('Local workspace catalog current Team is missing');
  }
  return value as TeamId;
}
