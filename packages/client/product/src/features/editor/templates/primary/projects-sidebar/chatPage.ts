import type { ChatHistoryItem } from '../WorkSpaceContext';

export const CHAT_PAGE_SIZE = 6;

/**
 * The first `limit` of a file's chats, newest first as the server lists them.
 * Filtered before paging, so every title is searchable.
 */
export function chatPage(
  chats: readonly ChatHistoryItem[],
  query: string,
  limit: number,
  activeId: string | null,
) {
  const search = query.trim().toLowerCase();
  const matching = search
    ? chats.filter((chat) => chat.title.toLowerCase().includes(search))
    : chats;
  // An open conversation or work in progress stays reachable on the first page.
  const shown = matching.filter(
    (chat, index) => index < limit || chat.id === activeId || chat.running,
  );
  return { chats: shown, hasMore: shown.length < matching.length };
}
