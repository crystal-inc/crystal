import {
  CONVERSATION_RECORD_VERSION,
  type Conversation,
} from '../domain/conversation';
import type { ConversationRepository } from '../repository/ConversationRepository';
import type { ConversationRuntime } from '../runtime/ConversationRuntime';

const TITLE_LIMIT = 72;

export interface FirstPromptInput {
  conversationId: string;
  workspaceId: string;
  selectedModel: string;
  text: string;
}

export interface ConversationApplication {
  acceptFirstPrompt(input: FirstPromptInput): Promise<Conversation>;
  submitPrompt(
    input: FirstPromptInput,
    signal?: AbortSignal,
  ): Promise<Conversation>;
  read(conversationId: string): Promise<Conversation | null>;
  list(): Promise<Conversation[]>;
  rename(conversationId: string, title: string): Promise<Conversation>;
}

interface ConversationApplicationDependencies {
  now(): number;
  generateId(): string;
  runtime?: ConversationRuntime;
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
  const { now, generateId, runtime } = {
    ...defaultDependencies,
    ...dependencies,
  };
  const submittingConversationIds = new Set<string>();

  function nonterminalTurn(conversation: Conversation) {
    return conversation.turns.find(
      (turn) => turn.status === 'pending' || turn.status === 'unknown',
    );
  }

  async function persistAcceptedPrompt(
    input: FirstPromptInput,
  ): Promise<Conversation> {
    const existing = await repository.read(input.conversationId);
    if (!existing) {
      return application.acceptFirstPrompt(input);
    }
    if (
      existing.workspaceId !== singleLineText(input.workspaceId, 'Identifier') ||
      existing.selectedModel !== singleLineText(input.selectedModel, 'Identifier')
    ) {
      throw new Error('Conversation workspace and model cannot be changed');
    }
    if (nonterminalTurn(existing)) {
      throw new Error('Conversation already has a nonterminal turn');
    }
    if (existing.continuationReference === null) {
      throw new Error('Conversation continuation is unavailable');
    }
    const text = acceptedPromptText(input.text);
    const acceptedAt = now();
    const accepted: Conversation = {
      ...existing,
      lastActivityAt: acceptedAt,
      turns: [
        ...existing.turns,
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
    await repository.replace(accepted);
    return accepted;
  }

  async function recordTerminalResult(
    conversationId: string,
    turnId: string,
    result:
      | Awaited<ReturnType<ConversationRuntime['completeTurn']>>
      | { readonly kind: 'uncertain' },
  ): Promise<Conversation> {
    const conversation = await repository.read(conversationId);
    if (!conversation) {
      throw new Error(`Conversation not found: ${conversationId}`);
    }
    const turnIndex = conversation.turns.findIndex(
      (candidate) => candidate.id === turnId,
    );
    const turn = conversation.turns[turnIndex];
    if (!turn || turn.status !== 'pending') {
      throw new Error('Conversation has no pending turn');
    }
    const retainedReference =
      result.kind === 'uncertain'
        ? conversation.continuationReference
        : result.continuationReference;
    const referenceChanged =
      conversation.continuationReference !== null &&
      retainedReference !== conversation.continuationReference;
    const terminalAt = now();
    const terminalTurn =
      result.kind === 'completed' && !referenceChanged
        ? {
            ...turn,
            status: 'completed' as const,
            entries: [
              ...turn.entries,
              {
                kind: 'assistant-message' as const,
                id: generateId(),
                createdAt: terminalAt,
                parts: [...result.parts],
              },
            ],
          }
        : {
            ...turn,
            status:
              result.kind === 'failed'
                ? ('failed' as const)
                : ('unknown' as const),
            error:
              result.kind === 'failed'
                ? 'The agent could not complete this turn'
                : 'Crystal could not confirm how this turn ended',
          };
    const terminal: Conversation = {
      ...conversation,
      continuationReference: referenceChanged
        ? conversation.continuationReference
        : retainedReference,
      lastActivityAt:
        terminalTurn.status === 'completed'
          ? terminalAt
          : conversation.lastActivityAt,
      turns: conversation.turns.map((candidate, index) =>
        index === turnIndex ? terminalTurn : candidate,
      ),
    };
    await repository.replace(terminal);
    return terminal;
  }

  const application: ConversationApplication = {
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

    async submitPrompt(input, signal) {
      if (!runtime) throw new Error('Conversation runtime is unavailable');
      if (submittingConversationIds.has(input.conversationId)) {
        throw new Error('Conversation already has a nonterminal turn');
      }
      submittingConversationIds.add(input.conversationId);
      try {
        const accepted = await persistAcceptedPrompt(input);
        const turn = accepted.turns.at(-1);
        const userEntry = turn?.entries.find(
          (entry) => entry.kind === 'user-message',
        );
        if (!turn || turn.status !== 'pending' || !userEntry) {
          throw new Error('Conversation has no pending user turn');
        }
        let result:
          | Awaited<ReturnType<ConversationRuntime['completeTurn']>>
          | { readonly kind: 'uncertain' };
        try {
          result = await runtime.completeTurn({
            workspaceId: accepted.workspaceId,
            selectedModel: accepted.selectedModel,
            continuationReference: accepted.continuationReference,
            text: userEntry.text,
            ...(signal ? { signal } : {}),
          });
        } catch {
          result = { kind: 'uncertain' };
        }
        return await recordTerminalResult(accepted.id, turn.id, result);
      } finally {
        submittingConversationIds.delete(input.conversationId);
      }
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
  return application;
}
