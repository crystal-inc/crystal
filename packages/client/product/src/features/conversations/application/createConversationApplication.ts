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
import { turnFailureRecord } from '@/features/ai-agent/domain/aiNotices';
import type { ConversationRepository } from '../repository/ConversationRepository';
import type {
  CompleteConversationTurnInput,
  ConversationRuntime,
} from '../runtime/ConversationRuntime';

const TITLE_LIMIT = 72;
const MAX_PENDING_INPUT_RECEIPTS = 256;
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

export type SteerCanvasWork = (
  conversationId: string,
  text: string,
) => Promise<'accepted' | 'unavailable' | 'rejected'>;

export interface SubmitPromptOptions {
  readonly onQueued?: () => void;
  readonly steerCanvasWork?: SteerCanvasWork;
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

interface AcceptedInputReceipt {
  readonly conversationId: string;
  readonly turnId: string;
  readonly clientMessageId: string;
  readonly text: string;
}

interface PendingInputReceipt {
  readonly input: FirstPromptInput;
  readonly receipt: Promise<Conversation>;
  acceptedInput?: AcceptedInputReceipt;
  persistence?: Promise<Conversation>;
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

function assertMessageNotCancelled(options?: SubmitPromptOptions): void {
  if (options?.signal?.aborted) throw new Error('Message was cancelled');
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
  const queuedTails = new Map<string, Promise<unknown>>();
  const deletedConversationIds = new Set<string>();

  const inputReceipts = new Map<string, PendingInputReceipt>();
  const writes = new Map<string, Promise<unknown>>();
  function updateConversation(
    conversationId: string,
    update: (conversation: Conversation) => Conversation,
  ): Promise<Conversation> {
    const previous = writes.get(conversationId) ?? Promise.resolve();
    const operation = previous
      .catch(() => undefined)
      .then(async () => {
        const current = await repository.read(conversationId);
        if (!current)
          throw new Error(`Conversation not found: ${conversationId}`);
        const next = update(current);
        await repository.replace(next);
        return next;
      });
    writes.set(conversationId, operation);
    void operation
      .finally(() => {
        if (writes.get(conversationId) === operation)
          writes.delete(conversationId);
      })
      .catch(() => undefined);
    return operation;
  }

  async function persistAcceptedPrompt(
    input: FirstPromptInput,
    options?: SubmitPromptOptions,
  ): Promise<Conversation> {
    const existing = await repository.read(input.conversationId);
    assertMessageNotCancelled(options);
    if (!existing) {
      return persistFirstPrompt(input, options?.clientMessageId);
    }
    return updateConversation(input.conversationId, (existing) => {
      assertMessageNotCancelled(options);
      const validated = validatedPromptInput(
        input,
        existing.continuationReference,
      );
      if (existing.workspaceId !== validated.workspaceId) {
        throw new Error('Conversation workspace cannot be changed');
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
        selectedModel: validated.selectedModel,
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
                id: options?.clientMessageId ?? generateId(),
                createdAt: acceptedAt,
                text,
              },
            ],
          },
        ],
      };
      return accepted;
    });
  }

  function queueFollowUp(
    input: FirstPromptInput,
    active: ActiveSubmission,
    options?: SubmitPromptOptions,
  ): Promise<Conversation> {
    options?.onQueued?.();
    const previous = queuedTails.get(input.conversationId) ?? active.completion;
    const operation = (async () => {
      await previous.catch(() => undefined);
      // A separate sender may have started another turn while this message waited.
      while (activeSubmissions.has(input.conversationId)) {
        await activeSubmissions.get(input.conversationId)?.completion;
      }
      if (
        deletedConversationIds.has(input.conversationId) ||
        options?.signal?.aborted
      ) {
        throw new Error('Queued message was cancelled');
      }
      if (!(await repository.read(input.conversationId))) {
        throw new Error('Conversation no longer exists');
      }
      return application.sendMessage(input, options);
    })();
    queuedTails.set(input.conversationId, operation);
    void operation
      .finally(() => {
        if (queuedTails.get(input.conversationId) === operation)
          queuedTails.delete(input.conversationId);
      })
      .catch(() => undefined);
    return operation;
  }

  function hasAcceptedInput(
    conversation: Conversation,
    text: string,
    clientMessageId?: string,
  ): boolean {
    if (!clientMessageId) return false;
    const existing = conversation.turns
      .flatMap((turn) => turn.entries)
      .find((entry) => entry.id === clientMessageId);
    if (!existing) return false;
    if (existing.kind !== 'user-message' || existing.text !== text)
      throw new Error(
        'Conversation input identity already has different content',
      );
    return true;
  }

  function writeAcceptedInput(
    conversationId: string,
    turnId: string,
    clientMessageId: string,
    text: string,
  ): Promise<Conversation> {
    return updateConversation(conversationId, (latest) => {
      const turn = latest.turns.find((candidate) => candidate.id === turnId);
      if (!turn) throw new Error('Conversation input turn no longer exists');
      if (hasAcceptedInput(latest, text, clientMessageId)) return latest;
      const acceptedAt = now();
      return {
        ...latest,
        lastActivityAt: acceptedAt,
        turns: latest.turns.map((candidate) =>
          candidate.id !== turnId
            ? candidate
            : {
                ...candidate,
                entries: [
                  ...candidate.entries,
                  {
                    kind: 'user-message',
                    id: clientMessageId,
                    createdAt: acceptedAt,
                    text,
                  },
                ],
              },
        ),
      };
    });
  }

  function retryAcceptedInput(
    key: string,
    pending: PendingInputReceipt,
  ): Promise<Conversation> {
    if (pending.persistence) return pending.persistence;
    const accepted = pending.acceptedInput;
    if (!accepted)
      throw new Error('Conversation input has no accepted receipt');
    const persistence = writeAcceptedInput(
      accepted.conversationId,
      accepted.turnId,
      accepted.clientMessageId,
      accepted.text,
    );
    pending.persistence = persistence;
    void persistence.then(
      () => {
        if (inputReceipts.get(key) === pending) inputReceipts.delete(key);
      },
      () => {
        if (pending.persistence === persistence)
          pending.persistence = undefined;
      },
    );
    return persistence;
  }

  function persistAcceptedInput(
    conversationId: string,
    turnId: string,
    clientMessageId: string,
    text: string,
  ): Promise<Conversation> {
    const key = JSON.stringify([conversationId, clientMessageId]);
    const pending = inputReceipts.get(key);
    if (!pending)
      return writeAcceptedInput(conversationId, turnId, clientMessageId, text);
    // Provider acceptance survives a failed local write. A retry may persist
    // this receipt, but must never admit the same input to another execution.
    pending.acceptedInput = { conversationId, turnId, clientMessageId, text };
    return retryAcceptedInput(key, pending);
  }

  async function steerOwnedCanvas(
    conversation: Conversation,
    text: string,
    options?: SubmitPromptOptions,
  ): Promise<Conversation | null> {
    const turnId = conversation.turns.at(-1)?.id;
    if (!turnId) return null;
    assertMessageNotCancelled(options);
    const steering = await options?.steerCanvasWork?.(conversation.id, text);
    if (steering === 'rejected')
      throw new Error('Canvas work could not accept the message. Try again.');
    if (steering === 'accepted') {
      return persistAcceptedInput(
        conversation.id,
        turnId,
        options?.clientMessageId ?? generateId(),
        text,
      );
    }
    return null;
  }

  async function sendActiveMessage(
    input: FirstPromptInput,
    active: ActiveSubmission,
    options?: SubmitPromptOptions,
  ): Promise<Conversation> {
    await active.acceptance;
    assertMessageNotCancelled(options);
    const conversation = await repository.read(input.conversationId);
    assertMessageNotCancelled(options);
    if (!conversation)
      throw new Error(`Conversation not found: ${input.conversationId}`);
    const validated = validatedPromptInput(input, active.continuationReference);
    if (
      conversation.workspaceId !== validated.workspaceId ||
      conversation.selectedModel !== validated.selectedModel
    ) {
      throw new Error('Conversation workspace and model cannot be changed');
    }
    if (
      hasAcceptedInput(conversation, validated.text, options?.clientMessageId)
    )
      return conversation;
    const steered = await steerOwnedCanvas(
      conversation,
      validated.text,
      options,
    );
    if (steered) return steered;
    assertMessageNotCancelled(options);
    const target = active.directInputTarget;
    if (!runtime?.sendMessage || !target?.supported)
      return queueFollowUp(validated, active, options);
    const turnId = conversation.turns.at(-1)?.id;
    if (!turnId) throw new Error('Conversation has no active input turn');
    const clientMessageId = options?.clientMessageId ?? generateId();
    const result = await runtime.sendMessage({
      runId: target.runId,
      nodeId: target.nodeId,
      clientMessageId,
      text: validated.text,
    });
    if (result.kind === 'accepted') {
      return persistAcceptedInput(
        input.conversationId,
        turnId,
        clientMessageId,
        validated.text,
      );
    }
    if (result.kind === 'not-active' || result.kind === 'unsupported') {
      assertMessageNotCancelled(options);
      return queueFollowUp(validated, active, options);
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
              error: result.failureCode
                ? turnFailureRecord(result.failureCode)
                : 'The agent could not complete this turn',
            };
          case 'interrupted':
            return {
              status: 'interrupted' as const,
              error: 'The agent turn was interrupted',
            };
          case 'unavailable':
            return {
              status: 'failed' as const,
              error: result.failureCode
                ? turnFailureRecord(result.failureCode)
                : 'The agent is currently unavailable',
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
    return updateConversation(conversationId, (conversation) =>
      projectTerminalResult(conversation, turnId, result),
    );
  }

  async function persistFirstPrompt(
    input: FirstPromptInput,
    clientMessageId?: string,
  ): Promise<Conversation> {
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
              id: clientMessageId ?? generateId(),
              createdAt: acceptedAt,
              text,
            },
          ],
        },
      ],
    };
    await repository.create(conversation);
    return conversation;
  }

  const application: ConversationApplication = {
    acceptFirstPrompt: (input) => persistFirstPrompt(input),

    async sendMessage(input, options) {
      assertMessageNotCancelled(options);
      if (!runtime) throw new Error('Conversation runtime is unavailable');
      const active = activeSubmissions.get(input.conversationId);
      if (active) return sendActiveMessage(input, active, options);
      const validated = validatedPromptInput(input, null);
      if (options?.signal?.aborted) throw new Error('Message was cancelled');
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
        if (options?.steerCanvasWork || options?.clientMessageId) {
          const existing = await repository.read(validated.conversationId);
          assertMessageNotCancelled(options);
          if (existing) {
            if (existing.workspaceId !== validated.workspaceId)
              throw new Error('Conversation workspace cannot be changed');
            if (
              hasAcceptedInput(
                existing,
                validated.text,
                options.clientMessageId,
              )
            )
              return existing;
            const steered = await steerOwnedCanvas(
              existing,
              validated.text,
              options,
            );
            if (steered) return steered;
          }
        }
        const accepted = await persistAcceptedPrompt(validated, options);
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
      const normalizedTitle = singleLineText(title, 'Title');
      return updateConversation(conversationId, (conversation) => ({
        ...conversation,
        title: normalizedTitle,
      }));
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
        for (const [key, pending] of inputReceipts) {
          if (pending.input.conversationId === conversation.id)
            inputReceipts.delete(key);
        }
        deletedConversationIds.add(conversation.id);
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
  return {
    ...application,
    async sendMessage(input, options) {
      assertMessageNotCancelled(options);
      const clientMessageId = options?.clientMessageId;
      if (clientMessageId === undefined)
        return application.sendMessage(input, options);
      if (!clientMessageId || clientMessageId.trim() !== clientMessageId)
        throw new Error(
          'Conversation input identity must contain visible text without surrounding whitespace',
        );
      const validated = validatedPromptInput(input, null);
      const key = JSON.stringify([validated.conversationId, clientMessageId]);
      const pending = inputReceipts.get(key);
      if (pending) {
        if (
          pending.input.text !== validated.text ||
          pending.input.workspaceId !== validated.workspaceId ||
          pending.input.selectedModel !== validated.selectedModel
        )
          throw new Error(
            'Conversation input identity already has different content',
          );
        if (pending.acceptedInput) return retryAcceptedInput(key, pending);
        const accepted = await repository.read(validated.conversationId);
        if (
          accepted &&
          hasAcceptedInput(accepted, validated.text, clientMessageId)
        )
          return accepted;
        assertMessageNotCancelled(options);
        return pending.receipt;
      }
      // Never evict a known acceptance to make space for another delivery.
      // Existing identities can still retry persistence while admission is full.
      if (inputReceipts.size >= MAX_PENDING_INPUT_RECEIPTS) {
        const accepted = await repository.read(validated.conversationId);
        if (
          accepted?.workspaceId === validated.workspaceId &&
          hasAcceptedInput(accepted, validated.text, clientMessageId)
        )
          return accepted;
        throw new Error(
          'Too many unconfirmed messages. Retry their saved history before sending more.',
        );
      }
      const receipt = application.sendMessage(validated, options);
      const admitted: PendingInputReceipt = { input: validated, receipt };
      inputReceipts.set(key, admitted);
      try {
        return await receipt;
      } finally {
        if (inputReceipts.get(key) === admitted && !admitted.acceptedInput)
          inputReceipts.delete(key);
      }
    },
  };
}
