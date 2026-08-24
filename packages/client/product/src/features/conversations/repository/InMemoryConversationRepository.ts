import {
  cloneConversation,
  decodeConversation,
  type Conversation,
} from '../domain/conversation';
import type { ConversationRepository } from './ConversationRepository';

export class InMemoryConversationRepository implements ConversationRepository {
  readonly #conversations = new Map<string, Conversation>();

  constructor(initialConversations: readonly Conversation[] = []) {
    for (const conversation of initialConversations) {
      const decoded = decodeConversation(conversation);
      this.#conversations.set(decoded.id, cloneConversation(decoded));
    }
  }

  async create(conversation: Conversation): Promise<void> {
    const decoded = decodeConversation(conversation);
    if (this.#conversations.has(decoded.id)) {
      throw new Error(`Conversation already exists: ${decoded.id}`);
    }
    this.#conversations.set(decoded.id, cloneConversation(decoded));
  }

  async read(conversationId: string): Promise<Conversation | null> {
    const conversation = this.#conversations.get(conversationId);
    return conversation ? cloneConversation(conversation) : null;
  }

  async list(): Promise<Conversation[]> {
    return [...this.#conversations.values()]
      .sort(
        (left, right) =>
          right.lastActivityAt - left.lastActivityAt ||
          right.createdAt - left.createdAt ||
          left.id.localeCompare(right.id),
      )
      .map(cloneConversation);
  }

  async replace(conversation: Conversation): Promise<void> {
    const decoded = decodeConversation(conversation);
    if (!this.#conversations.has(decoded.id)) {
      throw new Error(`Conversation not found: ${decoded.id}`);
    }
    this.#conversations.set(decoded.id, cloneConversation(decoded));
  }
}
