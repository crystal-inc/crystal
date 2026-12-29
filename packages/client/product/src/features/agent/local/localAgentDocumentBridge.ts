import * as Y from 'yjs';
import { AGENT_WRITE_ORIGIN, type WorkspaceDoc } from '@repo/workspace';
import type { LocalAgentHost, LocalAgentUpdate } from '@/platform';
import {
  applyWorkspaceUpdateInParts,
  partedWorkspaceUpdate,
  trackWorkspaceWrite,
} from '@/features/editor/core/workspace/applyWorkspaceUpdateInParts';
import { observeWorkspaceCanonicalApply } from '@/features/editor/core/workspace/workspaceCanonicalActivity';

export type LocalAgentSyncStatus =
  'in-sync' | 'recovering' | 'too-large' | 'legacy-history-retained';

const RETRY_BASE_DELAY_MS = 250;
const RETRY_MAX_DELAY_MS = 30_000;

/**
 * Every helper call for one document id, across all bridges ever attached to it. A new
 * attach therefore opens only after the previous detach's close (and pending pushes).
 */
const documentTails = new Map<string, Promise<void>>();

function enqueueForDocument(
  documentId: string,
  step: () => Promise<void>,
): Promise<void> {
  const previous = documentTails.get(documentId) ?? Promise.resolve();
  const next = previous.then(step, step).catch(() => {});
  documentTails.set(documentId, next);
  void next.then(() => {
    if (documentTails.get(documentId) === next)
      documentTails.delete(documentId);
  });
  return next;
}

const errorCode = (error: unknown): unknown =>
  typeof error === 'object' && error !== null
    ? (error as { code?: unknown }).code
    : undefined;
const isTooLarge = (error: unknown): boolean =>
  errorCode(error) === 'TOO_LARGE';

/** A Yjs update that carries nothing: the helper is not behind. */
const EMPTY_UPDATE_BYTES = 2;

type AgentWrite = Extract<LocalAgentUpdate, { kind: 'update' }>;

type LocalAgentDocumentBridge = (() => Promise<void>) & {
  /** Once used, this attachment owes the helper its ordinary drain. */
  use(): void;
};

type Reader = {
  doc: WorkspaceDoc;
  onStatus?: (status: LocalAgentSyncStatus) => void;
};

/**
 * Keeps the editor's document and the helper's replica in sync while attached.
 *
 * Getting in sync is a CATCH-UP, never a replacement: the editor sends its state vector
 * (`syncDocument`), the helper streams what the editor lacks (agent writes it missed) and
 * answers its own, and the editor pushes what the replica lacks. Only a helper that holds no
 * replica (`NOT_OPEN`: first attach, or a respawned helper) is sent a snapshot. So no agent
 * write the helper still holds is ever discarded.
 *
 * Contract: helper calls for one document run serially. Any failure (`UNAVAILABLE`,
 * transport error, an agent update that does not apply) puts the bridge out of sync:
 * pushes pause (the catch-up carries those edits) and exactly one catch-up is retried with
 * exponential backoff (250 ms doubling, capped at 30 s), counting only failed attempts,
 * until one succeeds or the bridge detaches. A successful catch-up, or a helper `resync`,
 * resets the backoff. `TOO_LARGE` is terminal for the document: no retries, no pushes;
 * reported through `onStatus`.
 */
export function attachLocalAgentDocument(
  doc: WorkspaceDoc,
  host: LocalAgentHost,
  options: {
    libraryId?: string;
    hosted?: true;
    onStatus?: (status: LocalAgentSyncStatus) => void;
    /** Eager local copy with no consumer yet. Any use makes delivery mandatory. */
    prepareOnly?: boolean;
  } = {},
): LocalAgentDocumentBridge {
  return connect(
    { doc, onStatus: options.onStatus },
    doc.id,
    host,
    options.libraryId,
    options.hosted,
    options.prepareOnly && !options.hosted ? new AbortController() : undefined,
  );
}

// A pending host call and its ordered close may outlive the editor. Keep the
// document and its registration callback behind one reference we can sever,
// even when this attachment is queued behind another file lifetime.
function connect(
  reader: Reader | undefined,
  documentId: string,
  host: LocalAgentHost,
  libraryId: string | undefined,
  hosted: true | undefined,
  preparation: AbortController | undefined,
): LocalAgentDocumentBridge {
  const replica =
    preparation && host.prepareReplica
      ? host.prepareReplica(preparation.signal)
      : host;
  const use = () => {
    preparation = undefined;
  };
  let detached = false;
  let closed = false;
  let closing: Promise<void> | undefined;
  let unsubscribe: (() => void) | undefined;
  let outOfSync = true; // until the first open succeeds
  let terminal = false;
  let attempts = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let reopenQueued = false;
  let legacyHistoryRetained = false;
  let status: LocalAgentSyncStatus | undefined;
  let lastPresentedSequence = 0;
  let incoming: Promise<void> | undefined;
  let catchingUp: { failure?: { error: unknown } } | undefined;

  const report = (next: LocalAgentSyncStatus): void => {
    if (status === next) return;
    status = next;
    reader?.onStatus?.(next);
  };

  const enqueue = (step: () => Promise<void>): Promise<void> =>
    enqueueForDocument(JSON.stringify([libraryId, documentId]), step);

  const snapshot = (): Uint8Array => reader!.doc.captureSnapshot().update;

  const fail = (error: unknown, failedReopen: boolean): void => {
    if (detached || terminal) return;
    if (isTooLarge(error)) {
      terminal = true;
      outOfSync = true;
      if (retry !== undefined) clearTimeout(retry);
      retry = undefined;
      report('too-large');
      return;
    }
    outOfSync = true;
    report('recovering');
    if (failedReopen) attempts += 1;
    if (retry !== undefined || reopenQueued) return;
    const delay = Math.min(
      RETRY_BASE_DELAY_MS * 2 ** Math.max(attempts - 1, 0),
      RETRY_MAX_DELAY_MS,
    );
    retry = setTimeout(() => {
      retry = undefined;
      queueReopen();
    }, delay);
  };

  const catchUp = async (): Promise<void> => {
    reopenQueued = false;
    if (detached || terminal) return;
    outOfSync = true;
    const attempt: NonNullable<typeof catchingUp> = {};
    try {
      if (hosted) {
        await replica.openDocument(documentId, new Uint8Array(), libraryId, {
          hosted: true,
        });
      } else {
        if (incoming) await incoming;
        if (detached) return;
        catchingUp = attempt;
        let helperState: Uint8Array | null;
        try {
          helperState = await replica.syncDocument(
            documentId,
            Y.encodeStateVector(reader!.doc.ydoc),
            libraryId,
          );
        } catch (error) {
          if (errorCode(error) !== 'NOT_OPEN') throw error;
          helperState = null;
        }
        if (incoming) await incoming;
        if (detached) return;
        if (attempt.failure) throw attempt.failure.error;
        // Drain even for a warm helper. Only a cold helper may use the
        // original bytes, after all incoming catch-up writes have landed.
        const initial = reader?.doc.takeOpeningUpdate();
        if (helperState === null)
          await replica.openDocument(
            documentId,
            initial ?? snapshot(),
            libraryId,
          );
        else {
          const missing = Y.encodeStateAsUpdate(reader!.doc.ydoc, helperState);
          if (missing.byteLength > EMPTY_UPDATE_BYTES)
            await replica.pushEditorUpdate(documentId, missing, libraryId);
        }
      }
      if (closed) return;
      if (attempt.failure) throw attempt.failure.error;
      attempts = 0;
      outOfSync = false;
      report(legacyHistoryRetained ? 'legacy-history-retained' : 'in-sync');
    } catch (error) {
      if (!hosted) reader?.doc.takeOpeningUpdate();
      fail(error, true);
    } finally {
      catchingUp = undefined;
    }
  };

  function queueReopen(): void {
    if (detached || terminal || reopenQueued) return;
    reopenQueued = true;
    outOfSync = true;
    enqueue(catchUp);
  }

  /** Editor edits not yet pushed; merged into one push, so a drag sends one update, not one per frame. */
  let unpushed: Uint8Array[] = [];
  const onUpdate = (update: Uint8Array, origin: unknown): void => {
    if (detached || origin === AGENT_WRITE_ORIGIN) return;
    unpushed.push(update);
    if (unpushed.length > 1) return; // a push step is already queued for these
    enqueue(async () => {
      const updates = unpushed;
      unpushed = [];
      if (closed || terminal || outOfSync) return; // the catch-up carries them
      try {
        await replica.pushEditorUpdate(
          documentId,
          updates.length === 1 ? updates[0]! : Y.mergeUpdates(updates),
          libraryId,
        );
      } catch (error) {
        fail(error, false);
      }
    });
  };
  if (!hosted) reader!.doc.ydoc.on('update', onUpdate);

  const failIncoming = (error: unknown) => {
    if (catchingUp) catchingUp.failure = { error };
    else fail(error, false);
  };

  const applyIncoming = (
    { commit, update }: AgentWrite,
    present: boolean,
  ): Promise<void> | undefined => {
    const { doc } = reader!;
    const apply = () => Y.applyUpdate(doc.ydoc, update, AGENT_WRITE_ORIGIN);
    if (
      !present ||
      outOfSync ||
      !commit ||
      commit.serverSequence <= lastPresentedSequence
    ) {
      apply();
      return undefined;
    }
    const parts = partedWorkspaceUpdate(doc, update);
    if (parts) {
      return applyWorkspaceUpdateInParts({
        document: doc,
        parts,
        origin: AGENT_WRITE_ORIGIN,
        commit,
        applied: () => {
          lastPresentedSequence = commit.serverSequence;
        },
      }).done;
    }
    observeWorkspaceCanonicalApply(doc, commit, apply);
    lastPresentedSequence = commit.serverSequence;
    return undefined;
  };

  const receive = (message: AgentWrite) => {
    const present = !detached && !outOfSync;
    let next: Promise<void> | undefined;
    try {
      next = incoming
        ? incoming.then(() => applyIncoming(message, present))
        : applyIncoming(message, present);
    } catch (error) {
      failIncoming(error);
      return;
    }
    if (!next) return;
    // Readers need the outcome of this write. Recovery lets the delivery queue continue.
    trackWorkspaceWrite(reader!.doc, next);
    const drained = next.catch(failIncoming);
    incoming = drained;
    drained.then(() => {
      if (incoming === drained) incoming = undefined;
    });
  };

  const listen = () =>
    host.subscribeAgentUpdates(
      (message) => {
        if (
          closed ||
          message.documentId !== documentId ||
          message.libraryId !== libraryId
        )
          return;
        if (message.kind === 'legacy-history-retained') {
          legacyHistoryRetained = true;
          if (status === 'in-sync') report('legacy-history-retained');
          return;
        }
        if (message.kind === 'resync') {
          if (detached || terminal) return;
          attempts = 0;
          if (retry !== undefined) clearTimeout(retry);
          retry = undefined;
          queueReopen();
          return;
        }
        if (hosted) return;
        use();
        receive(message);
      },
      (id, library) => {
        // The first part already belongs to this editor, even though no
        // complete update can be applied until the final part arrives.
        if (!closed && id === documentId && library === libraryId) use();
      },
    );

  void enqueue(async () => {
    if (detached) return;
    unsubscribe = listen();
    await catchUp();
  });

  const detach = () => {
    if (closing) return closing;
    detached = true;
    if (!hosted) reader?.doc.takeOpeningUpdate();
    reader!.doc.ydoc.off('update', onUpdate);
    if (retry !== undefined) clearTimeout(retry);
    if (preparation) {
      // No request, panel or accepted write can depend on this copy. A
      // late reply owns only its place in the per-document transport FIFO.
      closed = true;
      reader = undefined;
      unpushed = [];
      preparation.abort();
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = undefined;
        void enqueue(() => replica.closeDocument(documentId, libraryId));
      }
      closing = Promise.resolve();
      return closing;
    }
    closing = enqueue(async () => {
      try {
        await replica.closeDocument(documentId, libraryId);
      } catch {
        // A crashed helper recovers accepted writes from its durable journal next open.
      } finally {
        closed = true;
        unsubscribe?.();
        if (incoming) await incoming;
      }
    });
    return closing;
  };
  return Object.assign(detach, { use });
}
