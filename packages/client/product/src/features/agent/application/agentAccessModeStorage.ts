import {
  AgentAccessModeSchema,
  type AgentAccessMode,
} from '@repo/api-contracts';
import { appShellStorage } from '@/shared/app-shell/storage/appShellStorage';

export function agentAccessModeSessionKey(
  documentKey: string,
  sessionId: string | null,
): string {
  return sessionId ?? `draft:${documentKey}`;
}

export function createAgentAccessModeStorage(accountId: string) {
  const storageKey = (sessionKey: string) =>
    'agent-access-mode:' + JSON.stringify([accountId, sessionKey]);
  const listeners = new Set<() => void>();
  // Keep the user's choice for the current lifetime if browser storage refuses a write.
  const unsaved = new Map<string, AgentAccessMode | null>();
  const draftHandoffs = new Map<
    string,
    { draftKey: string; mode: AgentAccessMode }
  >();
  let disposed = false;

  const readStored = (key: string) => {
    const parsed = AgentAccessModeSchema.safeParse(
      appShellStorage.get<unknown>(storageKey(key), null),
    );
    return parsed.success ? parsed.data : null;
  };
  const read = (key: string) => {
    const pending = unsaved.get(key);
    return pending === undefined ? readStored(key) : pending;
  };
  const write = (key: string, mode: AgentAccessMode | null) => {
    if (mode === null) appShellStorage.remove(storageKey(key));
    else appShellStorage.set(storageKey(key), mode);
    if (readStored(key) === mode) unsaved.delete(key);
    else unsaved.set(key, mode);
  };
  const notify = () => listeners.forEach((listener) => listener());
  const retireDraftHandoffs = (draftKey: string) => {
    for (const [sessionKey, handoff] of draftHandoffs)
      if (handoff.draftKey === draftKey) draftHandoffs.delete(sessionKey);
  };
  const stageDraftHandoff = (draftKey: string, sessionKey: string) => {
    if (disposed || draftKey === sessionKey) return false;
    retireDraftHandoffs(draftKey);
    const mode = read(draftKey);
    if (mode === null) return false;
    write(sessionKey, mode);
    draftHandoffs.set(sessionKey, { draftKey, mode });
    return true;
  };
  const finishDraftHandoff = (sessionKey: string) => {
    const handoff = draftHandoffs.get(sessionKey);
    if (!handoff) return false;
    draftHandoffs.delete(sessionKey);
    if (read(handoff.draftKey) !== handoff.mode) return false;
    if (unsaved.has(sessionKey)) unsaved.set(handoff.draftKey, null);
    else write(handoff.draftKey, null);
    return true;
  };

  return {
    read,
    save(key: string, mode: AgentAccessMode) {
      if (disposed) return;
      retireDraftHandoffs(key);
      write(key, mode);
      notify();
    },
    prepareDraftHandoff(draftKey: string, sessionKey: string) {
      if (stageDraftHandoff(draftKey, sessionKey)) notify();
    },
    completeDraftHandoff(sessionKey: string) {
      if (finishDraftHandoff(sessionKey)) notify();
    },
    move(fromKey: string, toKey: string) {
      if (!stageDraftHandoff(fromKey, toKey)) return;
      finishDraftHandoff(toKey);
      notify();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      disposed = true;
      listeners.clear();
      unsaved.clear();
      draftHandoffs.clear();
    },
  };
}

export type AgentAccessModeStorage = ReturnType<
  typeof createAgentAccessModeStorage
>;
