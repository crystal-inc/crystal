import { z } from 'zod';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import {
  editorStorage,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';
import type { AiChatDraft, PendingAgentMessage } from './useAiChatTasks';

type Update<T> = T | ((current: T) => T);
const MAX_STORED_CHARACTERS = 1_000_000;
const persistedTaskSchema = z
  .object({
    id: z.string().min(1).max(512),
    title: z.string().max(500),
    selectedModel: z.string().min(1).max(512),
    local: z.boolean(),
    text: z.string().max(MAX_STORED_CHARACTERS),
    attachmentNotice: z.string().max(5_000).optional(),
    pending: z
      .array(
        z
          .object({
            id: z.string().min(1).max(512),
            content: z.string().max(MAX_STORED_CHARACTERS),
            delivery: z.enum(['queued', 'failed', 'recovered', 'unconfirmed']),
          })
          .strict(),
      )
      .max(64),
  })
  .strict();
const recoverySchema = z
  .object({
    version: z.literal(1),
    tasks: z.array(persistedTaskSchema).max(100),
  })
  .strict();

type RecoveryState = Readonly<{
  drafts: Readonly<Record<string, AiChatDraft>>;
  pending: Readonly<Record<string, readonly PendingAgentMessage[]>>;
  localTasks: readonly AiTask[];
  saveError: string | null;
}>;

/** Recovery is device-local and workspace-scoped. No recovered delivery is retried automatically.
 * File paths and preview URLs are deliberately omitted: their permissions/lifetime cannot be restored.
 */
export function createChatRecovery(
  workspaceId?: string,
  knownTasks: () => readonly AiTask[] = () => [],
) {
  const isDelivered = (taskId: string, messageId: string) =>
    knownTasks().some(
      (task) =>
        task.id === taskId &&
        task.messages.some(
          (message) => message.role === 'user' && message.id === messageId,
        ),
    );
  const key = workspaceId
    ? `${EDITOR_STORAGE_KEYS.chatRecovery}:${workspaceId}`
    : null;
  const raw = key ? editorStorage.get<unknown>(key, null) : null;
  const parsed = recoverySchema.safeParse(raw);
  const saved = parsed.success ? parsed.data.tasks : [];
  const metadata = new Map(
    saved.map((task) => [
      task.id,
      {
        id: task.id,
        title: task.title,
        selectedModel: task.selectedModel,
        local: task.local,
      },
    ]),
  );
  let state: RecoveryState = {
    drafts: Object.fromEntries(
      saved.map((task) => [
        task.id,
        {
          text: task.text,
          attachments: [],
          ...(task.attachmentNotice
            ? { attachmentNotice: task.attachmentNotice }
            : {}),
        },
      ]),
    ),
    pending: Object.fromEntries(
      saved
        .filter((task) => task.pending.length > 0)
        .map((task) => [
          task.id,
          task.pending
            .filter((message) => !isDelivered(task.id, message.id))
            .map(
              (message): PendingAgentMessage => ({
                id: message.id,
                role: 'user',
                content: message.content,
                delivery: 'recovered',
                error:
                  'Delivery was interrupted by reload and may already have succeeded. Review before sending again.',
              }),
            ),
        ]),
    ),
    localTasks: saved
      .filter((task) => task.local)
      .map((task) => ({
        id: task.id,
        title: task.title,
        selectedModel: task.selectedModel,
        messages: [],
      })),
    saveError:
      raw !== null && !parsed.success
        ? 'Saved draft recovery data could not be read.'
        : null,
  };
  const listeners = new Set<() => void>();
  let detached = false;
  const publish = () => {
    for (const listener of listeners) listener();
  };
  const persist = () => {
    if (!key || detached) return;
    for (const taskId of metadata.keys()) {
      const draft = state.drafts[taskId];
      if (
        !draft?.text &&
        !draft?.attachments.length &&
        !draft?.attachmentNotice &&
        !state.pending[taskId]?.some(
          (message) => !isDelivered(taskId, message.id),
        )
      )
        metadata.delete(taskId);
    }
    const value = {
      version: 1 as const,
      tasks: [...metadata.values()].map((task) => {
        const draft = state.drafts[task.id];
        const attachmentNotice = draft?.attachments.length
          ? `Reattach files after reload: ${draft.attachments
              .slice(0, 16)
              .map((attachment) => attachment.name.slice(0, 256))
              .join(
                ', ',
              )}${draft.attachments.length > 16 ? ' and other files' : ''}`
          : draft?.attachmentNotice;
        return {
          ...task,
          text: draft?.text ?? '',
          ...(attachmentNotice ? { attachmentNotice } : {}),
          pending: (state.pending[task.id] ?? [])
            .filter((message) => !isDelivered(task.id, message.id))
            .map((message) => ({
              id: message.id,
              content: message.content,
              delivery: message.delivery ?? 'unconfirmed',
            })),
        };
      }),
    };
    const serialized = JSON.stringify(value);
    if (
      serialized.length > MAX_STORED_CHARACTERS ||
      !recoverySchema.safeParse(value).success
    ) {
      state = {
        ...state,
        saveError:
          'Draft recovery storage is full. Keep this tab open or copy your unsent messages.',
      };
      return;
    }
    editorStorage.set(key, value);
    state = {
      ...state,
      saveError:
        JSON.stringify(editorStorage.get<unknown>(key, null)) === serialized
          ? null
          : 'Draft changes could not be saved on this device. Keep this tab open or copy your unsent messages.',
    };
  };
  const commit = () => {
    persist();
    publish();
  };
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      detached = false;
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) detached = true;
      };
    },
    rememberTask(task: AiTask, local: boolean) {
      metadata.set(task.id, {
        id: task.id,
        title: task.title,
        selectedModel: task.selectedModel,
        local,
      });
    },
    setDrafts(update: Update<RecoveryState['drafts']>) {
      state = {
        ...state,
        drafts: typeof update === 'function' ? update(state.drafts) : update,
      };
      commit();
    },
    setPending(update: Update<RecoveryState['pending']>) {
      state = {
        ...state,
        pending: typeof update === 'function' ? update(state.pending) : update,
      };
      commit();
    },
    reviewMessage(taskId: string, messageId: string) {
      const message = state.pending[taskId]?.find(
        (entry) => entry.id === messageId && entry.delivery === 'recovered',
      );
      if (!message || isDelivered(taskId, messageId)) return;
      const draft = state.drafts[taskId] ?? { text: '', attachments: [] };
      state = {
        ...state,
        drafts: {
          ...state.drafts,
          [taskId]: {
            ...draft,
            text: draft.text
              ? `${draft.text}\n\n${message.content}`
              : message.content,
          },
        },
        pending: {
          ...state.pending,
          [taskId]: (state.pending[taskId] ?? []).filter(
            (entry) => entry.id !== messageId,
          ),
        },
      };
      commit();
    },
    removeTask(taskId: string) {
      metadata.delete(taskId);
      const drafts = { ...state.drafts };
      delete drafts[taskId];
      const pending = { ...state.pending };
      delete pending[taskId];
      state = {
        ...state,
        drafts,
        pending,
        localTasks: state.localTasks.filter((task) => task.id !== taskId),
      };
      commit();
    },
    clear() {
      metadata.clear();
      state = { drafts: {}, pending: {}, localTasks: [], saveError: null };
      if (key && !detached) editorStorage.remove(key);
      publish();
    },
  };
}
