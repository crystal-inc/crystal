import * as Y from 'yjs';
import {
  decodeTeam,
  decodeProject,
  decodeWorkspace,
  decodeWorkspaceVisit,
} from '../catalogCodec';
import { getCatalogRoots } from './catalogRoots';
import { readIdentity, readCurrentTeamId } from './catalogBootstrap';
import { readRecord } from './catalogRecords';
import type { WorkspaceId } from '../types';
/** Recovery is explicit and infrequent, so validate the complete merged candidate
 * before admitting any update to the live catalog. */
export function validateCatalogRecovery(
  current: Y.Doc,
  update: Uint8Array,
): readonly WorkspaceId[] {
  const candidate = new Y.Doc();
  try {
    Y.applyUpdate(candidate, Y.encodeStateAsUpdate(current));
    Y.applyUpdate(candidate, update);
    if (candidate.store.pendingStructs || candidate.store.pendingDs)
      throw Error('Incomplete catalog recovery');
    const roots = getCatalogRoots(candidate);
    if (
      readIdentity(roots.identity).userId !==
      readIdentity(getCatalogRoots(current).identity).userId
    )
      throw Error('Catalog recovery changes its audit identity');
    readCurrentTeamId(roots.identity);
    for (const [id, record] of roots.teams) {
      if (
        !(record instanceof Y.Map) ||
        decodeTeam(readRecord(record)).id !== id
      )
        throw Error('Invalid recovered team');
    }
    for (const [id, record] of roots.projects) {
      if (
        !(record instanceof Y.Map) ||
        decodeProject(readRecord(record)).id !== id
      )
        throw Error('Invalid recovered project');
    }
    const ids: WorkspaceId[] = [];
    for (const [id, record] of roots.workspaces) {
      if (
        !(record instanceof Y.Map) ||
        decodeWorkspace(readRecord(record)).id !== id
      )
        throw Error('Invalid recovered file');
      ids.push(id as WorkspaceId);
    }
    for (const record of roots.visits.values()) {
      if (!(record instanceof Y.Map)) throw Error('Invalid recovered visit');
      decodeWorkspaceVisit(readRecord(record));
    }
    return ids;
  } finally {
    candidate.destroy();
  }
}
