import { z } from 'zod';
import { appShellStorage } from '@/shared/app-shell/storage/appShellStorage';
import { restorableAgentDraftText } from '../domain/agentDraft';

export const AGENT_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const PREFIX = 'agent-draft:';
const savedDraftSchema = z.object({
  text: z.string(),
  expiresAt: z.number().int().nonnegative(),
});

export function agentDraftStorageKey(
  accountId: string,
  documentKey: string,
  sessionId: string | null,
): string {
  return PREFIX + JSON.stringify([accountId, documentKey, sessionId]);
}

export function readSavedAgentDraft(key: string) {
  const stored = appShellStorage.get<unknown>(key, null);
  if (stored === null) return undefined;
  const draft = savedDraftSchema.safeParse(stored);
  const now = Date.now();
  if (
    draft.success &&
    draft.data.expiresAt > now &&
    draft.data.expiresAt <= now + AGENT_DRAFT_TTL_MS
  )
    return draft.data;
  appShellStorage.remove(key);
  return undefined;
}

export function saveAgentDraft(key: string, text: string, expiresAt: number) {
  // File handles belong to the running client. Preserve text and canvas references.
  const restorable = restorableAgentDraftText(text);
  if (restorable) appShellStorage.set(key, { text: restorable, expiresAt });
  else appShellStorage.remove(key);
}

export function pruneExpiredAgentDrafts() {
  for (const key of appShellStorage.keys(PREFIX)) readSavedAgentDraft(key);
}
