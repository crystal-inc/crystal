import { z } from 'zod';
import { appShellStorage } from '@/shared/app-shell/storage/appShellStorage';
import {
  AGENT_FILE_STATUSES,
  type AgentFileStatus,
} from '../domain/agentFileStatus';

/** A local file an agent works on; two libraries can hold the same file id. */
export interface AgentWorkFile {
  readonly documentId: string;
  readonly libraryId: string;
}

export type AgentFileStatusReader = (
  file: AgentWorkFile,
) => AgentFileStatus | undefined;

export interface AgentFileStatuses {
  /** Another reader after every change, so that whoever holds it renders again. */
  getSnapshot(): AgentFileStatusReader;
  /** `unfinished` work is followed whether or not its status is still news. */
  set(
    file: AgentWorkFile,
    status: AgentFileStatus | null,
    unfinished: boolean,
  ): void;
  /** The unfinished work this same window followed before it reloaded. */
  followed(): readonly AgentWorkFile[];
  subscribe(listener: () => void): () => void;
}

const PREFIX = 'agent-file-status:';
const WINDOW_PREFIX = 'agent-file-status-window:';
const entrySchema = z.object({
  documentId: z.string(),
  libraryId: z.string(),
  status: z.enum(AGENT_FILE_STATUSES).nullable(),
  unfinished: z.boolean(),
});
type Entry = z.infer<typeof entrySchema>;

const fileKey = ({ libraryId, documentId }: AgentWorkFile) =>
  JSON.stringify([libraryId, documentId]);

/**
 * The agent's last known status in each local file, kept on this device: the chats of a file
 * that is not open cannot be read.
 *
 * A reload leaves the helper working, so the statuses stand and the work is `followed`. Quitting
 * Crystal stops the work until its file is opened again, so in a new window unfinished work
 * reads as paused. The window's own storage tells the two apart: it survives only the reload.
 */
export function createAgentFileStatuses(accountId: string): AgentFileStatuses {
  const key = PREFIX + accountId;
  const reloaded = markWindow(WINDOW_PREFIX + accountId);
  const entries = new Map<string, Entry>();
  for (const entry of readEntries(key))
    entries.set(
      fileKey(entry),
      reloaded || !entry.unfinished
        ? entry
        : { ...entry, status: 'paused', unfinished: false },
    );
  const save = () => appShellStorage.set(key, [...entries.values()]);
  if (!reloaded && entries.size) save();
  const listeners = new Set<() => void>();
  const reader = (): AgentFileStatusReader => (file) =>
    entries.get(fileKey(file))?.status ?? undefined;
  let read = reader();
  return {
    getSnapshot: () => read,
    set({ documentId, libraryId }, status, unfinished) {
      const id = fileKey({ documentId, libraryId });
      const known = entries.get(id);
      if (
        (known?.status ?? null) === status &&
        (known?.unfinished ?? false) === unfinished
      )
        return;
      if (status || unfinished)
        entries.set(id, { documentId, libraryId, status, unfinished });
      else entries.delete(id);
      save();
      if ((known?.status ?? null) === status) return;
      read = reader();
      for (const listener of listeners) listener();
    },
    followed: () =>
      [...entries.values()]
        .filter(({ unfinished }) => unfinished)
        .map(({ documentId, libraryId }) => ({ documentId, libraryId })),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Unreadable data, or a status a newer Crystal wrote, is no status. */
function readEntries(key: string): Entry[] {
  const stored = appShellStorage.get<unknown>(key, []);
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((value) => {
    const entry = entrySchema.safeParse(value);
    return entry.success ? [entry.data] : [];
  });
}

/** Leaves a mark in this window; true when an earlier page of the same window left one. */
function markWindow(key: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const marked = window.sessionStorage.getItem(key) !== null;
    window.sessionStorage.setItem(key, '1');
    return marked;
  } catch {
    return false;
  }
}
