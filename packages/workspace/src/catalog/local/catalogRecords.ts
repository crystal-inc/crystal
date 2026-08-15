import {
  SYS_INDEX,
  indexAfter,
  sortedEntriesBySysIndex,
} from '@repo/engine/scene';
import * as Y from 'yjs';
import type { WorkspacePreviewRepository } from '../../preview/types';
import {
  decodeTeam,
  decodeWorkspace,
  encodeWorkspace,
  selectRecentWorkspaces,
  type PersistedProject,
  type PersistedTeam,
  type PersistedWorkspace,
  type PersistedWorkspaceVisit,
} from '../catalogCodec';
import type { CatalogRoots } from './catalogRoots';
import type {
  Team,
  TeamId,
  Workspace,
  WorkspaceId,
  WorkspaceQuery,
  WorkspaceSummary,
  WorkspaceVisit,
} from '../types';

export const RECORD = 'record';

export type CatalogRecord =
  | PersistedTeam
  | PersistedProject
  | PersistedWorkspace
  | PersistedWorkspaceVisit;

export function createRecordMap(
  record: CatalogRecord,
  sortKey: string | null,
): Y.Map<unknown> {
  const yMap = new Y.Map<unknown>();
  yMap.set(RECORD, record);
  if (sortKey !== null) yMap.set(SYS_INDEX, sortKey);
  return yMap;
}

export function readRecord(yMap: Y.Map<unknown>): unknown {
  return yMap.get(RECORD);
}

/**
 * Decode `entries`, skipping any row this build cannot read.
 *
 * A row written by a newer build is data we do not understand yet, not a
 * corrupt catalog — dropping it with a warning keeps the rest readable.
 */
function decodeEntries<T>(
  entries: Iterable<readonly [string, Y.Map<unknown>]>,
  decode: (raw: unknown) => T,
  kind: string,
): T[] {
  const decoded: T[] = [];
  for (const [key, yMap] of entries) {
    try {
      decoded.push(decode(readRecord(yMap)));
    } catch (error) {
      console.warn(
        `[LocalWorkspaceCatalog] skipping unreadable ${kind} "${key}"`,
        error,
      );
    }
  }
  return decoded;
}

export function sortedRecords<T>(
  records: Y.Map<Y.Map<unknown>>,
  decode: (raw: unknown) => T,
  kind: string,
): T[] {
  return decodeEntries(sortedEntriesBySysIndex(records), decode, kind);
}

export function nextSortKey(records: Y.Map<Y.Map<unknown>>): string {
  const sorted = sortedEntriesBySysIndex(records);
  const last = sorted.at(-1);
  const previous = last
    ? ((last[1].get(SYS_INDEX) as string | undefined) ?? null)
    : null;
  return indexAfter(previous);
}

/**
 * Every decodable Team, oldest first and ties broken by id.
 *
 * Team rows carry no `sys:index` (bootstrap writes them without one), so the
 * generic `sortedRecords` order would be arbitrary. Creation order is the one
 * a reader can predict, and the id keeps it total.
 */
export function sortedTeams(teams: Y.Map<Y.Map<unknown>>): Team[] {
  return decodeEntries(teams.entries(), decodeTeam, 'team').sort(
    (a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/**
 * The Team `id` names, or `null` when nothing READABLE is stored under it.
 *
 * The non-throwing twin of `readRequiredTeam`, for the one caller that treats
 * an unknown Team as an answer rather than a fault. Both ways of being
 * unreadable answer `null` — an absent key, and a row this build cannot decode
 * — because `sortedTeams` already omits an undecodable row from the listing,
 * so a Team that cannot be OFFERED must not be one that can be CHOSEN. It
 * shares `decodeEntries` with that listing so the two cannot drift apart.
 */
export function tryReadTeam(
  teams: Y.Map<Y.Map<unknown>>,
  id: TeamId,
): Team | null {
  const yTeam = teams.get(id);
  if (!yTeam) return null;
  return decodeEntries([[id, yTeam]], decodeTeam, 'team')[0] ?? null;
}

export function requireTeam(teams: Y.Map<Y.Map<unknown>>, id: TeamId): void {
  readRequiredTeam(teams, id);
}

export function readRequiredTeam(
  teams: Y.Map<Y.Map<unknown>>,
  id: TeamId,
): Team {
  const yTeam = teams.get(id);
  if (!yTeam) throw new Error(`Team "${id}" does not exist`);
  return decodeTeam(readRecord(yTeam));
}

export function readMutableWorkspace(
  workspaces: Y.Map<Y.Map<unknown>>,
  id: WorkspaceId,
): Workspace {
  const yWorkspace = workspaces.get(id);
  if (!yWorkspace) throw new Error(`Workspace "${id}" does not exist`);
  const workspace = decodeWorkspace(readRecord(yWorkspace));
  if (workspace.trashedAt !== null) {
    throw new Error(`Workspace "${id}" is trashed`);
  }
  return workspace;
}

export function writeWorkspace(
  ydoc: Y.Doc,
  origin: unknown,
  workspaces: Y.Map<Y.Map<unknown>>,
  workspace: Workspace,
): void {
  const persisted = encodeWorkspace(workspace);
  decodeWorkspace(persisted);
  const replacement = createRecordMap(persisted, workspace.sortKey);
  ydoc.transact(() => {
    workspaces.set(workspace.id, replacement);
  }, origin);
}

export async function listWorkspaces(
  roots: CatalogRoots,
  query: WorkspaceQuery,
  previews: WorkspacePreviewRepository,
  readVisit: (visit: Y.Map<unknown>) => WorkspaceVisit,
): Promise<WorkspaceSummary[]> {
  const workspaces = sortedRecords(roots.workspaces, decodeWorkspace, 'workspace');
  let summaries: WorkspaceSummary[];
  if (query.kind === 'recent') {
    const visits = [...roots.visits.values()].map(readVisit);
    summaries = selectRecentWorkspaces(workspaces, visits, query);
  } else {
    summaries = workspaces
      .filter((workspace) => {
        if (
          workspace.trashedAt !== null ||
          workspace.location.teamId !== query.teamId
        ) {
          return false;
        }
        if (query.kind === 'drafts') {
          return (
            workspace.location.kind === 'draft' &&
            workspace.location.ownerId === query.userId
          );
        }
        return (
          workspace.location.kind === 'project' &&
          workspace.location.projectId === query.projectId
        );
      })
      .map((workspace) => ({ ...workspace, lastOpenedAt: null, thumbnail: null }));
  }

  const manifests = await previews.getManifests(
    summaries.map((workspace) => workspace.id),
    Date.now(),
  );
  return summaries.map((workspace, index) => ({
    ...workspace,
    thumbnail: manifests[index]?.reference ?? null,
  }));
}
