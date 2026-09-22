import { useSyncExternalStore } from 'react';
import type { DesignRunSessionV2 } from './designRunSession';

// Ownership follows the document session, not the mounted chat panel. A new
// run replaces the association; unrelated conversations never inherit review UI.
interface DesignRunConversationBinding {
  readonly runId: string;
  readonly conversationId: string;
  readonly rootRunId?: string;
  readonly startedAt?: number;
}
const owners = new WeakMap<DesignRunSessionV2, DesignRunConversationBinding>();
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
  return (
    getDesignRunConversationBinding(session, runId)?.conversationId ?? null
  );
}

function getDesignRunConversationBinding(
  session: DesignRunSessionV2,
  runId: string | null,
): DesignRunConversationBinding | null {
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
        owner = {
          runId: saved.runId,
          conversationId: saved.conversationId,
          ...('startedAt' in saved && typeof saved.startedAt === 'number'
            ? { startedAt: saved.startedAt }
            : {}),
          ...('rootRunId' in saved && typeof saved.rootRunId === 'string'
            ? { rootRunId: saved.rootRunId }
            : {}),
        };
        owners.set(session, owner);
      }
    } catch {
      /* Storage may be unavailable; never guess another chat's owner. */
    }
  }
  return owner?.runId === runId ? owner : null;
}

export function bindDesignRunConversation(
  session: DesignRunSessionV2,
  runId: string,
  conversationId: string,
  rootRunId?: string,
) {
  const previous = owners.get(session);
  if (
    previous?.runId === runId &&
    previous.conversationId === conversationId &&
    previous.rootRunId === rootRunId
  )
    return;
  const binding = {
    runId,
    conversationId,
    ...(rootRunId ? { rootRunId } : {}),
    startedAt:
      previous?.runId === runId
        ? (previous.startedAt ?? Date.now())
        : Date.now(),
  };
  owners.set(session, binding);
  try {
    globalThis.sessionStorage?.setItem(
      storageKey(session),
      JSON.stringify(binding),
    );
  } catch {
    /* Live ownership remains available when storage is disabled. */
  }
  for (const listener of listeners) listener();
}

/** Re-check the run fence when the session changes, including restored runs. */
export function useDesignRunConversationBinding(
  session: DesignRunSessionV2 | null,
) {
  const read = () =>
    session
      ? getDesignRunConversationBinding(session, session.getState().runId)
      : null;
  const listen = (listener: () => void) => {
    const unsubscribeOwner = subscribe(listener);
    const unsubscribeSession = session?.subscribe(listener);
    return () => {
      unsubscribeOwner();
      unsubscribeSession?.();
    };
  };
  return useSyncExternalStore(listen, read, read);
}

export function useDesignRunConversationOwner(
  session: DesignRunSessionV2,
  runId: string | null,
) {
  const read = () => getDesignRunConversationOwner(session, runId);
  return useSyncExternalStore(subscribe, read, read);
}
