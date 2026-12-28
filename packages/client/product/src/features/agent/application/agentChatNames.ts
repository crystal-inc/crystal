import { z } from 'zod';
import { appShellStorage } from '@/shared/app-shell/storage/appShellStorage';

const PREFIX = 'agent-chat-names:';
const namesSchema = z.record(z.string(), z.string());

/**
 * The names a reader gave their chats, by session. A chat's own title is its first message,
 * which the server or helper derives and has no way to change, so a given name is kept on this
 * device, beside the drafts. Without an account the names last as long as the service.
 */
export function createAgentChatNames(accountId?: string) {
  const key = accountId ? PREFIX + accountId : undefined;
  const read = (): Readonly<Record<string, string>> => {
    if (!key) return {};
    const saved = namesSchema.safeParse(appShellStorage.get<unknown>(key, {}));
    return saved.success ? saved.data : {};
  };
  let names = read();
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => names,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    rename(sessionId: string, name: string) {
      const next = name.trim();
      if (!next) return;
      // Read again: another window may have named a chat since.
      names = { ...names, ...read(), [sessionId]: next };
      if (key) appShellStorage.set(key, names);
      for (const listener of listeners) listener();
    },
  };
}

export type AgentChatNames = ReturnType<typeof createAgentChatNames>;
