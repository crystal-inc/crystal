import {
  CONVERSATION_RECORD_VERSION,
  type Conversation,
} from '../domain/conversation';
import type { ConversationRepository } from '../repository/ConversationRepository';

const TITLE_LIMIT = 72;

export interface FirstPromptInput {
  conversationId: string;
  workspaceId: string;
  selectedModel: string;
  text: string;
}

export interface ConversationApplication {
  acceptFirstPrompt(input: FirstPromptInput): Promise<Conversation>;
  read(conversationId: string): Promise<Conversation | null>;
  list(): Promise<Conversation[]>;
  rename(conversationId: string, title: string): Promise<Conversation>;
}

interface ConversationApplicationDependencies {
  now(): number;
  generateId(): string;
}

const defaultDependencies: ConversationApplicationDependencies = {
  now: Date.now,
  generateId: () => crypto.randomUUID(),
};

function singleLineText(text: string, label: 'Title' | 'Identifier'): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) throw new Error(`${label} must contain visible text`);
  return normalized;
}

function acceptedPromptText(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('Prompt must contain visible text');
  return trimmed;
}

function deriveInitialTitle(prompt: string): string {
  if (prompt.length <= TITLE_LIMIT) return prompt;
  const preview = prompt.slice(0, TITLE_LIMIT - 1);
  const lastWordBoundary = preview.lastIndexOf(' ');
  const boundedPreview =
    lastWordBoundary > 0 ? preview.slice(0, lastWordBoundary) : preview;
  return `${boundedPreview.trimEnd()}…`;
}

export function createConversationApplication(
  repository: ConversationRepository,
  dependencies: Partial<ConversationApplicationDependencies> = {},
): ConversationApplication {
  const { now, generateId } = { ...defaultDependencies, ...dependencies };

  return {
    async acceptFirstPrompt(input) {
      const text = acceptedPromptText(input.text);
      const acceptedAt = now();
      const conversation: Conversation = {
        version: CONVERSATION_RECORD_VERSION,
        id: singleLineText(input.conversationId, 'Identifier'),
        workspaceId: singleLineText(input.workspaceId, 'Identifier'),
        title: deriveInitialTitle(singleLineText(text, 'Title')),
        selectedModel: singleLineText(input.selectedModel, 'Identifier'),
        createdAt: acceptedAt,
        lastActivityAt: acceptedAt,
        lifecycle: 'active',
        continuationReference: null,
        turns: [
          {
            id: generateId(),
            status: 'pending',
            createdAt: acceptedAt,
            entries: [
              {
                kind: 'user-message',
                id: generateId(),
                createdAt: acceptedAt,
                text,
              },
            ],
          },
        ],
      };
      await repository.create(conversation);
      return conversation;
    },

    read: (conversationId) => repository.read(conversationId),
    list: () => repository.list(),

    async rename(conversationId, title) {
      const conversation = await repository.read(conversationId);
      if (!conversation)
        throw new Error(`Conversation not found: ${conversationId}`);
      const renamed = {
        ...conversation,
        title: singleLineText(title, 'Title'),
      };
      await repository.replace(renamed);
      return renamed;
    },
  };
}
