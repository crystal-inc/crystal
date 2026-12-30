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
  // An open conversation, work in progress and news of it stay reachable on the first page.
  const shown = matching.filter(
    (chat, index) =>
      index < limit || chat.id === activeId || chat.running || hasNews(chat),
  );
  return { chats: shown, hasMore: shown.length < matching.length };
}

const hasNews = (chat: ChatHistoryItem) =>
  chat.id !== null && chat.status !== null && chat.status !== 'paused';
