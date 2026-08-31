export interface AiHistoryChat {
  id: string;
  workspaceId: string;
  title: string;
}

export interface AiHistoryProjectGroup {
  id: string;
  name: string;
  chats: readonly AiHistoryChat[];
}
