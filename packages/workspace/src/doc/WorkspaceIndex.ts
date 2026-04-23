/**
 * Workspace list singleton. A tiny dedicated Y.Doc persisted via y-indexeddb,
 * holding one entry per known workspace. Cross-tab updates sync via the
 * y-indexeddb BroadcastChannel automatically.
 *
 * NOT attached to any network provider — workspace index is per-device.
 * Future network sync is a one-line addition (attach y-websocket to this
 * doc).
 */

import * as Y from 'yjs';
import { Persistence } from '../persistence/Persistence';
import { indexAfter, sortedEntriesBySysIndex } from '../fractional/FractionalIndex';
import { SYS_ID, SYS_INDEX, SYS_NAME } from '../scene/keys';
import { transact } from '../transact/transact';

const WORKSPACES = 'workspaces';
const LAST_OPENED = 'lastOpened';
const THUMBNAIL = 'thumbnail';
const WORKSPACE_INDEX_DB = 'workspace-index';

export interface WorkspaceIndexEntry {
  id: string;
  name: string;
  lastOpened: number;
  thumbnail?: string;
}

export interface WorkspaceIndex {
  listWorkspaces(): readonly WorkspaceIndexEntry[];
  addWorkspace(entry: Omit<WorkspaceIndexEntry, 'lastOpened'>): void;
  updateWorkspace(id: string, partial: Partial<Omit<WorkspaceIndexEntry, 'id'>>): void;
  removeWorkspace(id: string): void;
  subscribe(cb: () => void): () => void;
  destroy(): Promise<void>;
}

let _indexSingleton: Promise<WorkspaceIndex> | null = null;

export function createWorkspaceIndex(): Promise<WorkspaceIndex> {
  if (_indexSingleton) return _indexSingleton;
  _indexSingleton = buildWorkspaceIndex();
  return _indexSingleton;
}

async function buildWorkspaceIndex(): Promise<WorkspaceIndex> {
  const ydoc = new Y.Doc();
  const persistence = new Persistence(WORKSPACE_INDEX_DB, ydoc);
  await persistence.whenSynced();

  const yWorkspaces = ydoc.getMap<Y.Map<unknown>>(WORKSPACES);
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((cb) => cb());

  yWorkspaces.observeDeep(notify);

  const index: WorkspaceIndex = {
    listWorkspaces(): readonly WorkspaceIndexEntry[] {
      return sortedEntriesBySysIndex(yWorkspaces).map(([, yMap]) => readEntry(yMap));
    },
    addWorkspace(entry) {
      transact(ydoc, index, () => {
        if (yWorkspaces.has(entry.id)) return;
        const yMap = new Y.Map<unknown>();
        yMap.set(SYS_ID, entry.id);
        yMap.set(SYS_NAME, entry.name);
        yMap.set(SYS_INDEX, indexAfter(lastIndex(yWorkspaces)));
        yMap.set(LAST_OPENED, Date.now());
        if (entry.thumbnail) yMap.set(THUMBNAIL, entry.thumbnail);
        yWorkspaces.set(entry.id, yMap);
      });
    },
    updateWorkspace(id, partial) {
      transact(ydoc, index, () => {
        const yMap = yWorkspaces.get(id);
        if (!yMap) return;
        if (partial.name !== undefined) yMap.set(SYS_NAME, partial.name);
        if (partial.lastOpened !== undefined) yMap.set(LAST_OPENED, partial.lastOpened);
        if (partial.thumbnail !== undefined) yMap.set(THUMBNAIL, partial.thumbnail);
      });
    },
    removeWorkspace(id) {
      transact(ydoc, index, () => {
        yWorkspaces.delete(id);
      });
    },
    subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    async destroy() {
      yWorkspaces.unobserveDeep(notify);
      await persistence.destroy();
      ydoc.destroy();
      _indexSingleton = null;
    },
  };
  return index;
}

function readEntry(yMap: Y.Map<unknown>): WorkspaceIndexEntry {
  return {
    id: yMap.get(SYS_ID) as string,
    name: (yMap.get(SYS_NAME) as string | undefined) ?? '',
    lastOpened: (yMap.get(LAST_OPENED) as number | undefined) ?? 0,
    thumbnail: yMap.get(THUMBNAIL) as string | undefined,
  };
}

function lastIndex(yMap: Y.Map<Y.Map<unknown>>): string | null {
  const entries = sortedEntriesBySysIndex(yMap);
  const last = entries[entries.length - 1];
  return last ? (last[1].get(SYS_INDEX) as string | undefined) ?? null : null;
}
