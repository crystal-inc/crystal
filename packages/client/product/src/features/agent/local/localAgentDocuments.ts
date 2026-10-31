import type { WorkspaceDoc } from '@repo/workspace';
import type { LocalAgentHost } from '@/platform';
import {
  attachLocalAgentDocument,
  type LocalAgentSyncStatus,
} from './localAgentDocumentBridge';
import {
  createLocalAgentEditorRequestHandler,
  type LocalAgentEditorRequestHandler,
} from './editor-requests/handleLocalAgentEditorRequest';

/**
 * Where a document stands with the on-device agent:
 * - `unavailable`: not a local document open here on a host with an on-device agent;
 * - `detached`: open, but not mirrored into the helper (nothing asked for the agent yet);
 * - `opening`: being mirrored for the first time;
 * - then the bridge's own `in-sync` / `recovering` / `too-large`.
 */
export type LocalAgentDocumentStatus =
  | 'unavailable'
  | 'detached'
  | 'opening'
  | LocalAgentSyncStatus;

type Registered = {
  readonly doc: WorkspaceDoc;
  readonly host: LocalAgentHost;
  detach?: () => void;
  status: LocalAgentDocumentStatus;
};

/** A failure the agent panel maps to its own copy; `code` is the helper's vocabulary. */
function localAgentError(code: 'NOT_OPEN' | 'UNAVAILABLE' | 'TOO_LARGE') {
  return Object.assign(new Error(`LOCAL_AGENT_${code}`), { code });
}

/**
 * The open local documents the on-device agent may work on, mirrored into the helper only
 * while needed. A document is MIRRORED (its replica kept in sync) while the AI panel shows it
 * (`hold`) or once an agent request was made for it (`whenReady` pins it): a turn may run,
 * and the helper may resume one from its journal, with the panel closed. A pinned document
 * stays mirrored until it closes (`register`'s release). Opening a file never mirrors it on
 * its own.
 */
export function createLocalAgentDocuments(
  options: {
    /**
     * Builds the handler answering what the agent asks of the editor (geometry, a rendered
     * look) for the documents registered here. It is installed on a host while any of that
     * host's documents is open, and removed when the last one closes.
     */
    editorRequestHandler?: (
      findDocument: (documentId: string) => WorkspaceDoc | undefined,
    ) => LocalAgentEditorRequestHandler;
  } = {},
) {
  const registered = new Map<string, Registered>();
  const editorRequests = new Map<
    LocalAgentHost,
    { documents: number; release: () => void }
  >();
  const findDocument = (documentId: string) => registered.get(documentId)?.doc;
  const retainEditorRequests = (host: LocalAgentHost) => {
    const handler = options.editorRequestHandler;
    if (!handler) return;
    const held = editorRequests.get(host);
    if (held) held.documents += 1;
    else
      editorRequests.set(host, {
        documents: 1,
        release: host.handleEditorRequests(handler(findDocument)),
      });
  };
  const releaseEditorRequests = (host: LocalAgentHost) => {
    const held = editorRequests.get(host);
    if (!held) return;
    held.documents -= 1;
    if (held.documents > 0) return;
    editorRequests.delete(host);
    held.release();
  };
  const holds = new Map<string, number>();
  const pinned = new Set<string>();
  const listeners = new Map<string, Set<() => void>>();

  const notify = (documentId: string) => {
    for (const listener of [...(listeners.get(documentId) ?? [])]) listener();
  };
  const setStatus = (entry: Registered, status: LocalAgentDocumentStatus) => {
    if (entry.status === status) return;
    entry.status = status;
    notify(entry.doc.id);
  };
  const needed = (documentId: string) =>
    (holds.get(documentId) ?? 0) > 0 || pinned.has(documentId);

  /** Mirrors or stops mirroring a registered document to match what is asked of it. */
  const reconcile = (documentId: string) => {
    const entry = registered.get(documentId);
    if (!entry) return;
    if (needed(documentId) && !entry.detach) {
      setStatus(entry, 'opening');
      entry.detach = attachLocalAgentDocument(entry.doc, entry.host, {
        onStatus: (status) => {
          if (registered.get(documentId) === entry && entry.detach)
            setStatus(entry, status);
        },
      });
    } else if (!needed(documentId) && entry.detach) {
      const detach = entry.detach;
      entry.detach = undefined;
      detach();
      setStatus(entry, 'detached');
    }
  };

  function subscribe(documentId: string, listener: () => void): () => void {
    let set = listeners.get(documentId);
    if (!set) listeners.set(documentId, (set = new Set()));
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0 && listeners.get(documentId) === set)
        listeners.delete(documentId);
    };
  }

  return {
    /** A local document opened on a host with an on-device agent; release when it closes. */
    register(doc: WorkspaceDoc, host: LocalAgentHost): () => void {
      const entry: Registered = { doc, host, status: 'detached' };
      const replaced = registered.get(doc.id);
      replaced?.detach?.();
      if (replaced) releaseEditorRequests(replaced.host);
      registered.set(doc.id, entry);
      retainEditorRequests(host);
      reconcile(doc.id);
      notify(doc.id);
      return () => {
        if (registered.get(doc.id) !== entry) return;
        registered.delete(doc.id);
        pinned.delete(doc.id);
        entry.detach?.();
        entry.detach = undefined;
        releaseEditorRequests(host);
        notify(doc.id);
      };
    },

    /** Keep the document mirrored while the caller (the AI panel) shows it. */
    hold(documentId: string): () => void {
      holds.set(documentId, (holds.get(documentId) ?? 0) + 1);
      reconcile(documentId);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const left = (holds.get(documentId) ?? 1) - 1;
        if (left > 0) holds.set(documentId, left);
        else holds.delete(documentId);
        reconcile(documentId);
      };
    },

    status(documentId: string): LocalAgentDocumentStatus {
      return registered.get(documentId)?.status ?? 'unavailable';
    },

    subscribe,

    /**
     * Pins the document (it stays mirrored until it closes) and resolves once its replica
     * is in sync, so an agent request never reaches the helper before the replica it reads.
     * Rejects `NOT_OPEN` (not open here), `TOO_LARGE`, or `UNAVAILABLE` while the helper is
     * failing to catch up (the bridge keeps retrying; a later request waits again).
     */
    whenReady(documentId: string, signal?: AbortSignal): Promise<void> {
      if (registered.has(documentId) && !pinned.has(documentId)) {
        pinned.add(documentId);
        reconcile(documentId);
      }
      return new Promise<void>((resolve, reject) => {
        let stop = () => {};
        const settle = (error?: Error) => {
          stop();
          signal?.removeEventListener('abort', abort);
          if (error) reject(error);
          else resolve();
        };
        const abort = () =>
          settle(
            signal?.reason instanceof Error
              ? signal.reason
              : new DOMException('Aborted', 'AbortError'),
          );
        const check = () => {
          const entry = registered.get(documentId);
          if (!entry) return settle(localAgentError('NOT_OPEN'));
          if (entry.status === 'in-sync') return settle();
          if (entry.status === 'too-large')
            return settle(localAgentError('TOO_LARGE'));
          if (entry.status === 'recovering')
            return settle(localAgentError('UNAVAILABLE'));
        };
        if (signal?.aborted) return abort();
        signal?.addEventListener('abort', abort, { once: true });
        stop = subscribe(documentId, check);
        check();
      });
    },
  };
}

export type LocalAgentDocuments = ReturnType<typeof createLocalAgentDocuments>;

/** The process's open local documents (their ids are unique across accounts and libraries). */
export const localAgentDocuments: LocalAgentDocuments = createLocalAgentDocuments({
  editorRequestHandler: createLocalAgentEditorRequestHandler,
});
