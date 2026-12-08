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
  latestVisitByWorkspace,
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
  UserId,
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

export function sortedRecords<T>(
  records: Y.Map<Y.Map<unknown>>,
  decode: (raw: unknown) => T,
  kind: string,
): T[] {
  const decoded: T[] = [];
  for (const [key, yMap] of sortedEntriesBySysIndex(records)) {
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

export function nextSortKey(records: Y.Map<Y.Map<unknown>>): string {
  const sorted = sortedEntriesBySysIndex(records);
  const last = sorted.at(-1);
  const previous = last
    ? ((last[1].get(SYS_INDEX) as string | undefined) ?? null)
    : null;
  return indexAfter(previous);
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
  userId: UserId,
): Promise<WorkspaceSummary[]> {
  const workspaces = sortedRecords(
    roots.workspaces,
    decodeWorkspace,
    'workspace',
  );
  const visits = [...roots.visits.values()].map(readVisit);
  let summaries: WorkspaceSummary[];
  if (query.kind === 'recent') {
    summaries = selectRecentWorkspaces(workspaces, visits, query);
  } else {
    // Every listing carries this user's last visit, as the hosted catalog's do.
    const lastOpened = latestVisitByWorkspace(visits, userId);
    summaries = workspaces
      .filter((workspace) => {
        if (workspace.trashedAt !== null) return false;
        switch (query.kind) {
          case 'project':
            return (
              workspace.location.kind === 'project' &&
              workspace.location.teamId === query.teamId &&
              workspace.location.projectId === query.projectId
            );
          case 'drafts':
            return (
              workspace.location.kind === 'draft' &&
              workspace.location.userId === query.userId
            );
          // Local records carry no authoritative grants or favorites.
          case 'shared-with-me':
          case 'favorites':
            return false;
        }
      })
      .map((workspace) => ({
        ...workspace,
        lastOpenedAt: lastOpened.get(workspace.id) ?? null,
        thumbnail: null,
      }));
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
