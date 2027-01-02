/**
 * Chat history lives in the helper's journal, so reading it needs no copy of the file. A request
 * that wants it before the copy is there says so with this header, and a helper that can answer
 * puts the same header on its answer. An answer without it is an older helper's, which calls a
 * file it holds no copy of unknown: ask again once the copy is ready.
 */
export const AGENT_HISTORY_HEADER = 'x-crystal-agent-history';
const BEFORE_COPY = 'before-copy';

/** The procedures that only read what a chat already said. */
export const AGENT_HISTORY_READS: ReadonlySet<string> = new Set([
  'listSessions',
  'events',
  'eventsMany',
  'readAttachment',
  'readLookImage',
]);

export const historyBeforeCopyHeaders: Readonly<Record<string, string>> = {
  [AGENT_HISTORY_HEADER]: BEFORE_COPY,
};

export function isHistoryBeforeCopy(headers: Pick<Headers, 'get'>): boolean {
  return headers.get(AGENT_HISTORY_HEADER) === BEFORE_COPY;
}
