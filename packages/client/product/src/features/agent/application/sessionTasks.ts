import { useSyncExternalStore } from 'react';

/**
 * The agent sessions this run of the app has worked with — started, opened or
 * seen running — which the editor lists as its active Tasks. The whole history
 * stays in the AI panel; this is the short list for the current sitting.
 *
 * Kept in `sessionStorage`, so it survives a reload and is gone once the app
 * (or the browser tab) closes. Owner: this module; capacity: the most recent
 * `SESSION_TASKS_LIMIT` ids, across documents.
 */
export const SESSION_TASKS_LIMIT = 5;

const STORAGE_KEY = 'crystal.agent.sessionTasks';
// Across documents, so a few more than one document lists.
const STORED_LIMIT = 50;

let ids: readonly string[] = read();
const listeners = new Set<() => void>();

function read(): readonly string[] {
  try {
    const raw = globalThis.sessionStorage?.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string')
      : [];
  } catch {
    return [];
  }
}

/** Marks a session as worked with in this sitting, most recent first. */
export function noteSessionTask(sessionId: string): void {
  if (ids[0] === sessionId) return;
  ids = [sessionId, ...ids.filter((id) => id !== sessionId)].slice(
    0,
    STORED_LIMIT,
  );
  try {
    globalThis.sessionStorage?.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Storage refused: the list still holds for this page's lifetime.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Session ids worked with in this sitting, most recent first. */
export function useSessionTaskIds(): readonly string[] {
  return useSyncExternalStore(
    subscribe,
    () => ids,
    () => ids,
  );
}
