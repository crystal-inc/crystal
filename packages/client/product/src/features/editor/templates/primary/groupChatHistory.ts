import type { ChatHistoryItem } from './WorkSpaceContext';

export const CHAT_HISTORY_PAGE_SIZE = 9;

/** The session list is newest first. Filter before paging so every title is searchable. */
export function groupChatHistory(
  sessions: readonly ChatHistoryItem[],
  query: string,
  limit: number,
  activeId: string | null,
  now = new Date(),
) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // Local calendar days, including the weeks when the clocks change.
  const weekStart = new Date(today);
  weekStart.setDate(today.getDate() - 7);
  const groups = [
    { label: 'Today', sessions: [] as ChatHistoryItem[] },
    { label: 'Previous 7 days', sessions: [] as ChatHistoryItem[] },
    { label: 'Earlier', sessions: [] as ChatHistoryItem[] },
  ] as const;
  const search = query.trim().toLowerCase();
  let matched = 0;
  let hasMore = false;
  for (const session of sessions) {
    if (search && !session.title.toLowerCase().includes(search)) continue;
    matched++;
    // A selected conversation or work in progress stays reachable on the first page.
    if (matched > limit && session.id !== activeId && !session.running) {
      hasMore = true;
      continue;
    }
    const created = Date.parse(session.createdAt);
    const group =
      created >= today.getTime()
        ? groups[0]
        : created >= weekStart.getTime()
          ? groups[1]
          : groups[2];
    group.sessions.push(session);
  }
  return {
    groups: groups.filter((group) => group.sessions.length > 0),
    hasMore,
  };
}
