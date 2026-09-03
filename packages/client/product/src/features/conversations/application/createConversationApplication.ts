import {
  CompleteConversationTurnInputSchema,
  type AgentRunEvent,
  type DeleteConversationSessionResult,
} from '@repo/api-contracts';
import {
  canSubmitConversationTurn,
  CONVERSATION_RECORD_VERSION,
  conversationHasNonterminalTurn,
  type Conversation,
} from '../domain/conversation';
import type { ConversationRepository } from '../repository/ConversationRepository';
import type {
  CompleteConversationTurnInput,
  ConversationRuntime,
} from '../runtime/ConversationRuntime';

const TITLE_LIMIT = 72;
const ConversationPromptInputSchema = CompleteConversationTurnInputSchema.omit({
  conversationId: true,
  conversationTitle: true,
  canvasTargetId: true,
  turnId: true,
});

export interface FirstPromptInput {
  conversationId: string;
  workspaceId: string;
  canvasTargetId: string;
  selectedModel: string;
  text: string;
}

function validatedPromptInput(
  input: FirstPromptInput,
  continuationReference: string | null,
): FirstPromptInput {
  const parsed = ConversationPromptInputSchema.parse({
    workspaceId: input.workspaceId,
    selectedModel: input.selectedModel,
    continuationReference,
    text: acceptedPromptText(input.text),
  });
  return {
    conversationId: singleLineText(input.conversationId, 'Identifier'),
    workspaceId: parsed.workspaceId,
    canvasTargetId: singleLineText(input.canvasTargetId, 'Identifier'),
    selectedModel: parsed.selectedModel,
    text: parsed.text,
  };
}

export interface SubmitPromptOptions {
  readonly signal?: AbortSignal;
  readonly clientMessageId?: string;
  readonly onAccepted?: (conversation: Conversation) => void;
  readonly onAgentRunEvent?: (event: AgentRunEvent) => void;
  readonly onSpecializedWorkScopeOpened?: CompleteConversationTurnInput['onSpecializedWorkScopeOpened'];
}

export interface DeleteConversationOptions {
  readonly onDeleted?: () => void;
}

export interface ConversationApplication {
  acceptFirstPrompt(input: FirstPromptInput): Promise<Conversation>;
  sendMessage(
    input: FirstPromptInput,
    options?: SubmitPromptOptions,
  ): Promise<Conversation>;
  read(conversationId: string): Promise<Conversation | null>;
  list(): Promise<Conversation[]>;
  rename(conversationId: string, title: string): Promise<Conversation>;
  delete(
    conversationId: string,
    options?: DeleteConversationOptions,
  ): Promise<DeleteConversationSessionResult>;
}

interface ConversationApplicationDependencies {
  now(): number;
  generateId(): string;
  runtime?: ConversationRuntime;
}

interface ActiveSubmission {
  readonly acceptance: Promise<void>;
  readonly completion: Promise<void>;
  readonly abortController: AbortController;
  continuationReference: string | null;
  directInputTarget: Readonly<{
    runId: string;
    nodeId: string;
    supported: boolean;
  }> | null;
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

function notifyAccepted(
  observer: SubmitPromptOptions['onAccepted'],
  conversation: Conversation,
): void {
  try {
    observer?.(conversation);
  } catch {
    // A UI/cache observer cannot own the already-persisted provider lifecycle.
  }
}

function notifyDeleted(observer: DeleteConversationOptions['onDeleted']): void {
  try {
    observer?.();
  } catch {
    // UI/cache projection cannot restore a conversation already deleted locally.
  }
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
  const activeSubmissions = new Map<string, ActiveSubmission>();
  const deletingConversationIds = new Set<string>();

  async function persistAcceptedPrompt(
    input: FirstPromptInput,
  ): Promise<Conversation> {
    const existing = await repository.read(input.conversationId);
    if (!existing) {
      return application.acceptFirstPrompt(input);
    }
    const validated = validatedPromptInput(
      input,
      existing.continuationReference,
    );
    if (
      existing.workspaceId !== validated.workspaceId ||
      existing.selectedModel !== validated.selectedModel
    ) {
      throw new Error('Conversation workspace and model cannot be changed');
    }
    if (conversationHasNonterminalTurn(existing)) {
      throw new Error('Conversation already has a nonterminal turn');
    }
    if (!canSubmitConversationTurn(existing)) {
      throw new Error('Conversation continuation is unavailable');
    }
    const text = acceptedPromptText(validated.text);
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

  async function sendActiveMessage(
    input: FirstPromptInput,
    active: ActiveSubmission,
    clientMessageId?: string,
  ): Promise<Conversation> {
    if (!runtime?.sendMessage) {
      throw new Error('Active conversation input is unsupported');
    }
    const conversation = await repository.read(input.conversationId);
    if (!conversation) {
      throw new Error(`Conversation not found: ${input.conversationId}`);
    }
    const validated = validatedPromptInput(input, active.continuationReference);
    if (
      conversation.workspaceId !== validated.workspaceId ||
      conversation.selectedModel !== validated.selectedModel
    ) {
      throw new Error('Conversation workspace and model cannot be changed');
    }
    const target = active.directInputTarget;
    if (!target?.supported) {
      throw new Error('Active conversation input is unsupported');
    }
    const result = await runtime.sendMessage({
      runId: target.runId,
      nodeId: target.nodeId,
      clientMessageId: clientMessageId ?? generateId(),
      text: validated.text,
    });
    if (result.kind === 'accepted') {
      const latest = await repository.read(input.conversationId);
      if (!latest) {
        throw new Error(`Conversation not found: ${input.conversationId}`);
      }
      return latest;
    }
    if (result.kind === 'not-active') {
      // A future release may dispatch this same message as a normal new turn.
      throw new Error('Active conversation input is no longer available');
    }
    if (result.kind === 'unsupported') {
      throw new Error('Active conversation input is unsupported');
    }
    throw new Error('Crystal could not confirm whether the message was sent');
  }

  function projectTerminalResult(
    conversation: Conversation,
    turnId: string,
    result:
      | Awaited<ReturnType<ConversationRuntime['completeTurn']>>
      | { readonly kind: 'uncertain' },
  ): Conversation {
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
    let terminalTurn: Conversation['turns'][number];
    if (result.kind === 'completed' && !referenceChanged) {
      terminalTurn = {
        ...turn,
        status: 'completed',
        entries: [
          ...turn.entries,
          {
            kind: 'assistant-message',
            id: generateId(),
            createdAt: terminalAt,
            parts: [...result.parts],
          },
        ],
      };
    } else {
      const failure = (() => {
        switch (result.kind) {
          case 'failed':
            return {
              status: 'failed' as const,
              error: 'The agent could not complete this turn',
            };
          case 'interrupted':
            return {
              status: 'interrupted' as const,
              error: 'The agent turn was interrupted',
            };
          case 'unavailable':
            return {
              status: 'failed' as const,
              error: 'The agent is currently unavailable',
            };
          case 'continuation-unavailable':
            return {
              status: 'failed' as const,
              error: 'The native conversation is unavailable',
            };
          case 'completed':
          case 'uncertain':
            return {
              status: 'unknown' as const,
              error: 'Crystal could not confirm how this turn ended',
            };
        }
      })();
      terminalTurn = { ...turn, ...failure };
    }
    const continuationUnavailable =
      result.kind === 'continuation-unavailable' ||
      (result.kind === 'unavailable' && retainedReference === null);
    const terminal: Conversation = {
      ...conversation,
      lifecycle: continuationUnavailable
        ? 'unavailable'
        : conversation.lifecycle,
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
    return terminal;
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
    const terminal = projectTerminalResult(conversation, turnId, result);
    await repository.replace(terminal);
    return terminal;
  }

  const application: ConversationApplication = {
    async acceptFirstPrompt(input) {
      const validated = validatedPromptInput(input, null);
      const text = acceptedPromptText(validated.text);
      const acceptedAt = now();
      const conversation: Conversation = {
        version: CONVERSATION_RECORD_VERSION,
        id: validated.conversationId,
        workspaceId: validated.workspaceId,
        title: deriveInitialTitle(singleLineText(text, 'Title')),
        selectedModel: validated.selectedModel,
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

    async sendMessage(input, options) {
      if (!runtime) throw new Error('Conversation runtime is unavailable');
      const active = activeSubmissions.get(input.conversationId);
      if (active)
        return sendActiveMessage(input, active, options?.clientMessageId);
      const validated = validatedPromptInput(input, null);
      if (deletingConversationIds.has(validated.conversationId)) {
        throw new Error('Conversation is being deleted');
      }
      if (submittingConversationIds.has(validated.conversationId)) {
        throw new Error('Conversation already has a nonterminal turn');
      }
      submittingConversationIds.add(validated.conversationId);
      const abortController = new AbortController();
      const abortFromCaller = () =>
        abortController.abort(options?.signal?.reason);
      if (options?.signal?.aborted) abortFromCaller();
      else
        options?.signal?.addEventListener('abort', abortFromCaller, {
          once: true,
        });
      let resolveSubmission!: () => void;
      let resolveAcceptance!: () => void;
      const submissionAcceptance = new Promise<void>((resolve) => {
        resolveAcceptance = resolve;
      });
      const submissionCompletion = new Promise<void>((resolve) => {
        resolveSubmission = resolve;
      });
      const activeSubmission: ActiveSubmission = {
        acceptance: submissionAcceptance,
        completion: submissionCompletion,
        abortController,
        continuationReference: null,
        directInputTarget: null,
      };
      activeSubmissions.set(validated.conversationId, activeSubmission);
      try {
        const accepted = await persistAcceptedPrompt(validated);
        activeSubmission.continuationReference = accepted.continuationReference;
        resolveAcceptance();
        notifyAccepted(options?.onAccepted, accepted);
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
            conversationId: accepted.id,
            conversationTitle: accepted.title,
            workspaceId: accepted.workspaceId,
            canvasTargetId: validated.canvasTargetId,
            turnId: turn.id,
            selectedModel: accepted.selectedModel,
            continuationReference: accepted.continuationReference,
            text: userEntry.text,
            signal: abortController.signal,
            onAgentRunEvent: (event) => {
              if (event.kind === 'run.opened') {
                activeSubmission.directInputTarget = {
                  runId: event.runId,
                  nodeId: event.rootNodeId,
                  supported: false,
                };
              } else if (
                event.kind === 'agent.discovered' &&
                event.node.parentId === null &&
                activeSubmission.directInputTarget?.runId === event.runId &&
                activeSubmission.directInputTarget.nodeId === event.node.id
              ) {
                activeSubmission.directInputTarget = {
                  runId: event.runId,
                  nodeId: event.node.id,
                  supported: event.node.capabilities.directInput,
                };
              }
              try {
                options?.onAgentRunEvent?.(event);
              } catch {
                // A live projection observer cannot own provider input admission.
              }
            },
            ...(options?.onSpecializedWorkScopeOpened
              ? {
                  onSpecializedWorkScopeOpened:
                    options.onSpecializedWorkScopeOpened,
                }
              : {}),
          });
        } catch {
          result = abortController.signal.aborted
            ? {
                kind: 'interrupted',
                continuationReference: activeSubmission.continuationReference,
              }
            : { kind: 'uncertain' };
        }
        if (result.kind !== 'uncertain') {
          activeSubmission.continuationReference = result.continuationReference;
        }
        if (deletingConversationIds.has(accepted.id)) {
          return projectTerminalResult(accepted, turn.id, result);
        }
        return await recordTerminalResult(accepted.id, turn.id, result);
      } finally {
        resolveAcceptance();
        options?.signal?.removeEventListener('abort', abortFromCaller);
        submittingConversationIds.delete(validated.conversationId);
        activeSubmissions.delete(validated.conversationId);
        resolveSubmission();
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

    async delete(conversationId, options) {
      if (deletingConversationIds.has(conversationId)) {
        throw new Error('Conversation is already being deleted');
      }
      deletingConversationIds.add(conversationId);
      try {
        const activeSubmission = activeSubmissions.get(conversationId);
        await activeSubmission?.acceptance;
        const conversation = await repository.read(conversationId);
        if (!conversation) {
          throw new Error(`Conversation not found: ${conversationId}`);
        }
        await repository.delete(conversation.id);
        notifyDeleted(options?.onDeleted);
        activeSubmission?.abortController.abort();
        await activeSubmission?.completion;
        const continuationReference =
          activeSubmission?.continuationReference ??
          conversation.continuationReference;
        if (continuationReference === null) {
          return { kind: 'deleted' };
        }
        if (!runtime?.deleteSession) return { kind: 'temporarily-unavailable' };
        try {
          return await runtime.deleteSession({
            workspaceId: conversation.workspaceId,
            selectedModel: conversation.selectedModel,
            continuationReference,
          });
        } catch {
          return { kind: 'temporarily-unavailable' };
        }
      } finally {
        deletingConversationIds.delete(conversationId);
      }
    },
  };
  return application;
}
