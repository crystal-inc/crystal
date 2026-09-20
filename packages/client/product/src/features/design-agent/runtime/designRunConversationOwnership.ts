import { useSyncExternalStore } from 'react';
import type { DesignRunSessionV2 } from './designRunSession';

// Ownership follows the document session, not the mounted chat panel. A new
// run replaces the association; unrelated conversations never inherit review UI.
const owners = new WeakMap<
  DesignRunSessionV2,
  { runId: string; conversationId: string }
>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

function storageKey(session: DesignRunSessionV2) {
  const { workspaceId, documentId } = session.getState().scope;
  return `crystal:design-conversation:${JSON.stringify([workspaceId, documentId])}`;
}

export function getDesignRunConversationOwner(
  session: DesignRunSessionV2,
  runId: string | null,
): string | null {
  let owner = owners.get(session);
  if (!owner) {
    try {
      const raw = globalThis.sessionStorage?.getItem(storageKey(session));
      const saved: unknown = raw ? JSON.parse(raw) : null;
      if (
        saved &&
        typeof saved === 'object' &&
        'runId' in saved &&
        'conversationId' in saved &&
        typeof saved.runId === 'string' &&
        typeof saved.conversationId === 'string'
      ) {
        owner = { runId: saved.runId, conversationId: saved.conversationId };
        owners.set(session, owner);
      }
    } catch {
      /* Storage may be unavailable; never guess another chat's owner. */
    }
  }
  return owner?.runId === runId ? owner.conversationId : null;
}

export function bindDesignRunConversation(
  session: DesignRunSessionV2,
  runId: string,
  conversationId: string,
) {
  const previous = owners.get(session);
  if (previous?.runId === runId && previous.conversationId === conversationId)
    return;
  owners.set(session, { runId, conversationId });
  try {
    globalThis.sessionStorage?.setItem(
      storageKey(session),
      JSON.stringify({ runId, conversationId }),
    );
  } catch {
    /* Live ownership remains available when storage is disabled. */
  }
  for (const listener of listeners) listener();
}

export function useDesignRunConversationOwner(
  session: DesignRunSessionV2,
  runId: string | null,
) {
  const read = () => getDesignRunConversationOwner(session, runId);
  return useSyncExternalStore(subscribe, read, read);
}
