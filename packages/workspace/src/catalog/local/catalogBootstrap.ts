import * as Y from 'yjs';
import { decodeTeam, encodeTeam, type PersistedTeam } from '../catalogCodec';
import { createRecordMap } from './catalogRecords';
import type { CatalogRoots } from './catalogRoots';
import { requireGeneratedId } from './catalogValidation';
import type { LocalIdentity, Team, TeamId, UserId } from '../types';

const IDENTITY_USER_ID = 'userId';
const IDENTITY_CURRENT_TEAM_ID = 'currentTeamId';

interface CatalogBootstrap {
  userId: string;
  team: PersistedTeam;
}

export function createBootstrap(
  generateId: () => string,
  at: number,
): CatalogBootstrap {
  const userId = requireGeneratedId(generateId(), 'User') as UserId;
  const teamId = requireGeneratedId(generateId(), 'Team') as TeamId;
  return {
    userId,
    team: encodeTeam({
      id: teamId,
      name: 'Default',
      createdBy: userId,
      createdAt: at,
      updatedAt: at,
    }),
  };
}

export function decodeBootstrap(raw: unknown): {
  userId: UserId;
  team: Team;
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
  return { userId, team };
}

export function applyBootstrap(
  ydoc: Y.Doc,
  roots: CatalogRoots,
  bootstrap: { userId: UserId; team: Team },
): void {
  ydoc.transact(() => {
    roots.identity.set(IDENTITY_USER_ID, bootstrap.userId);
    // SEED, never reset. Bootstrap runs on every open, and the current Team is
    // mutable state now — rewriting it here would silently undo the user's
    // choice on the next reload.
    if (typeof roots.identity.get(IDENTITY_CURRENT_TEAM_ID) !== 'string') {
      roots.identity.set(IDENTITY_CURRENT_TEAM_ID, bootstrap.team.id);
    }
    if (!roots.teams.has(bootstrap.team.id)) {
      roots.teams.set(
        bootstrap.team.id,
        createRecordMap(encodeTeam(bootstrap.team), null),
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

/** Point the local identity at `teamId`. The caller owns the transaction. */
export function writeCurrentTeamId(identity: Y.Map<unknown>, teamId: TeamId): void {
  identity.set(IDENTITY_CURRENT_TEAM_ID, teamId);
}

export function readCurrentTeamId(identity: Y.Map<unknown>): TeamId {
  const value = identity.get(IDENTITY_CURRENT_TEAM_ID);
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('Local workspace catalog current Team is missing');
  }
  return value as TeamId;
}
