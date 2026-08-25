import type { Conversation } from '../domain/conversation';

export interface ConversationRepository {
  create(conversation: Conversation): Promise<void>;
  read(conversationId: string): Promise<Conversation | null>;
  list(): Promise<Conversation[]>;
  replace(conversation: Conversation): Promise<void>;
  delete(conversationId: string): Promise<void>;
}
