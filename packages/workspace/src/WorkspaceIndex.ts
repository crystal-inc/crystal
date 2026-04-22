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
import { Persistence } from './Persistence';
import { compareBySysIndex } from './variableShadow';
import { indexAfter } from './FractionalIndex';

const WORKSPACES = 'workspaces';
const SYS_ID = 'sys:id';
const SYS_NAME = 'sys:name';
const SYS_INDEX = 'sys:index';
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

  return {
    listWorkspaces(): readonly WorkspaceIndexEntry[] {
      const entries = [...yWorkspaces].map(([id, yMap]) => ({ id, yMap }));
      entries.sort(compareBySysIndex);
      return entries.map(({ yMap }) => readEntry(yMap));
    },
    addWorkspace(entry) {
      ydoc.transact(() => {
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
      ydoc.transact(() => {
        const yMap = yWorkspaces.get(id);
        if (!yMap) return;
        if (partial.name !== undefined) yMap.set(SYS_NAME, partial.name);
        if (partial.lastOpened !== undefined) yMap.set(LAST_OPENED, partial.lastOpened);
        if (partial.thumbnail !== undefined) yMap.set(THUMBNAIL, partial.thumbnail);
      });
    },
    removeWorkspace(id) {
      ydoc.transact(() => {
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
  const entries = [...yMap].map(([id, m]) => ({ id, yMap: m }));
  entries.sort(compareBySysIndex);
  const last = entries[entries.length - 1];
  return last ? (last.yMap.get(SYS_INDEX) as string | undefined) ?? null : null;
}
