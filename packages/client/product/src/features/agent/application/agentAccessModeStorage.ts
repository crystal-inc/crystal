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

  return {
    read,
    save(key: string, mode: AgentAccessMode) {
      if (disposed) return;
      write(key, mode);
      notify();
    },
    move(fromKey: string, toKey: string) {
      if (disposed || fromKey === toKey) return;
      const mode = read(fromKey);
      if (mode === null) return;
      write(toKey, mode);
      if (unsaved.has(toKey)) unsaved.set(fromKey, null);
      else write(fromKey, null);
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
    },
  };
}

export type AgentAccessModeStorage = ReturnType<
  typeof createAgentAccessModeStorage
>;
