import { z } from 'zod/v4';
import type { AgentEditorContext } from '@repo/api-contracts';
import {
  EDITOR_STORAGE_KEYS,
  editorStorage,
} from '@/features/editor/core/storage/editorStorage';

const entry = z.object({
  id: z.string(),
  mode: z.enum(['design', 'code']),
  afterTurnId: z.string().nullable(),
  afterSeq: z.number().int().nonnegative().optional(),
  createdAtMs: z.number().int().nonnegative(),
});
const entries = z.array(entry);
export type AgentChatModeChange = Readonly<z.infer<typeof entry>>;
type EditorMode = NonNullable<AgentEditorContext['mode']>;

const EMPTY: readonly AgentChatModeChange[] = [];

const key = (documentKey: string, sessionId: string) =>
  `${EDITOR_STORAGE_KEYS.agentChatModeHistory}:${JSON.stringify([documentKey, sessionId])}`;

export function readChatModeChanges(
  documentKey: string,
  sessionId: string | null,
): readonly AgentChatModeChange[] {
  if (sessionId === null) return EMPTY;
  const result = entries.safeParse(
    editorStorage.get<unknown>(key(documentKey, sessionId), null),
  );
  return result.success ? result.data : EMPTY;
}

export function saveChatModeChange(
  documentKey: string,
  sessionId: string,
  mode: EditorMode,
  position: Readonly<{ afterTurnId: string | null; afterSeq: number }>,
): readonly AgentChatModeChange[] {
  const changes = readChatModeChanges(documentKey, sessionId);
  const last = changes.at(-1);
  const next =
    last?.afterTurnId === position.afterTurnId &&
    last.afterSeq === position.afterSeq
      ? [...changes.slice(0, -1), { ...last, mode }]
      : [
          ...changes,
          {
            id: crypto.randomUUID(),
            mode,
            ...position,
            createdAtMs: Date.now(),
          },
        ];
  editorStorage.set(key(documentKey, sessionId), next);
  return next;
}
