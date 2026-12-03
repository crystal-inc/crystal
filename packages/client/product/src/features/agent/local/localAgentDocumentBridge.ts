import * as Y from 'yjs';
import type { WorkspaceDoc } from '@repo/workspace';
import type { LocalAgentHost, LocalAgentUpdate } from '@/platform';
import {
  applyWorkspaceUpdateInParts,
  partedWorkspaceUpdate,
  trackWorkspaceWrite,
} from '@/features/editor/core/workspace/applyWorkspaceUpdateInParts';
import { observeWorkspaceCanonicalApply } from '@/features/editor/core/workspace/workspaceCanonicalActivity';
import { isAgentOrigin } from '@/features/editor/core/workspace/agentOrigins';
import {
  beginAgentTurnWrite,
  landAgentTurns,
} from '@/features/editor/core/workspace/agentTurnHistory';

/**
 * Origin of an on-device agent write that names no turn (a catch-up of writes the editor
 * missed). It is not a tracked origin of the document's undo, so such writes never land on the
 * user's undo stack; a write that names its turn joins that turn's undo step instead (see
 * `agentTurnHistory`). The bridge echoes neither back to the helper. Its declared kind
 * classifies the change as the agent's; without a `runId` it is not a run origin.
 */
export const LOCAL_AGENT_ORIGIN = { kind: 'agent' } as const;

export type LocalAgentSyncStatus =
  | 'in-sync'
  | 'recovering'
  | 'too-large'
  | 'legacy-history-retained';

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

type LocalAgentDocumentBridge = () => Promise<void>;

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
  } = {},
): LocalAgentDocumentBridge {
  const documentId = doc.id;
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
    options.onStatus?.(next);
  };

  const enqueue = (step: () => Promise<void>): Promise<void> =>
    enqueueForDocument(JSON.stringify([options.libraryId, documentId]), step);

  const snapshot = (): Uint8Array => doc.captureSnapshot().update;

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
      if (options.hosted) {
        await host.openDocument(documentId, new Uint8Array(), options.libraryId, { hosted: true });
      } else {
        if (incoming) await incoming;
        if (detached) return;
        catchingUp = attempt;
        let helperState: Uint8Array | null;
        try {
          helperState = await host.syncDocument(
            documentId,
            Y.encodeStateVector(doc.ydoc),
            options.libraryId,
          );
        } catch (error) {
          if (errorCode(error) !== 'NOT_OPEN') throw error;
          helperState = null;
        }
        if (incoming) await incoming;
        if (detached) return;
        if (attempt.failure) throw attempt.failure.error;
        if (helperState === null)
          await host.openDocument(documentId, snapshot(), options.libraryId);
        else {
          const missing = Y.encodeStateAsUpdate(doc.ydoc, helperState);
          if (missing.byteLength > EMPTY_UPDATE_BYTES)
            await host.pushEditorUpdate(documentId, missing, options.libraryId);
        }
      }
      if (attempt.failure) throw attempt.failure.error;
      attempts = 0;
      outOfSync = false;
      report(legacyHistoryRetained ? 'legacy-history-retained' : 'in-sync');
    } catch (error) {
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
    if (detached || origin === LOCAL_AGENT_ORIGIN || isAgentOrigin(origin))
      return;
    unpushed.push(update);
    if (unpushed.length > 1) return; // a push step is already queued for these
    enqueue(async () => {
      const updates = unpushed;
      unpushed = [];
      if (terminal || outOfSync) return; // the catch-up carries them
      try {
        await host.pushEditorUpdate(
          documentId,
          updates.length === 1 ? updates[0]! : Y.mergeUpdates(updates),
          options.libraryId,
        );
      } catch (error) {
        fail(error, false);
      }
    });
  };
  if (!options.hosted) doc.ydoc.on('update', onUpdate);

  const failIncoming = (error: unknown) => {
    if (catchingUp) catchingUp.failure = { error };
    else fail(error, false);
  };

  const applyIncoming = (
    { commit, update }: AgentWrite,
    present: boolean,
  ): Promise<void> | undefined => {
    // A write naming its turn joins that turn's undo step, applied in parts or not.
    const author = commit?.author;
    const write =
      author?.kind === 'agent' ? beginAgentTurnWrite(doc, author.runId) : null;
    let parted = false;
    try {
      const origin = write?.origin ?? LOCAL_AGENT_ORIGIN;
      const apply = () => Y.applyUpdate(doc.ydoc, update, origin);
      const parts =
        !present || outOfSync || !commit || commit.serverSequence <= lastPresentedSequence
          ? null
          : partedWorkspaceUpdate(doc, update);
      if (!present || outOfSync || !commit || commit.serverSequence <= lastPresentedSequence) {
        apply();
      } else if (parts) {
        const handle = applyWorkspaceUpdateInParts({
          document: doc,
          parts,
          origin,
          commit,
          settled: () => write?.end(),
          applied: () => { lastPresentedSequence = commit.serverSequence; },
        });
        parted = true;
        return handle.done.catch(failIncoming);
      } else {
        observeWorkspaceCanonicalApply(doc, commit, apply);
        lastPresentedSequence = commit.serverSequence;
      }
    } catch (error) {
      failIncoming(error);
    } finally {
      if (!parted) write?.end();
    }
    return undefined;
  };

  const receive = (message: AgentWrite) => {
    const present = !detached && !outOfSync;
    const next = incoming
      ? incoming.then(() => applyIncoming(message, present))
      : applyIncoming(message, present);
    if (!next) return;
    // Readers of the canvas wait for it through the document's one registry.
    trackWorkspaceWrite(doc, next);
    incoming = next;
    next.then(() => {
      if (incoming === next) incoming = undefined;
    });
  };

  const listen = () =>
    host.subscribeAgentUpdates((message) => {
      if (
        closed ||
        message.documentId !== documentId ||
        message.libraryId !== options.libraryId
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
      if (options.hosted) return;
      receive(message);
    });

  void enqueue(async () => {
    if (detached) return;
    unsubscribe = listen();
    await catchUp();
  });

  const detach = () => {
    if (closing) return closing;
    detached = true;
    doc.ydoc.off('update', onUpdate);
    if (retry !== undefined) clearTimeout(retry);
    closing = enqueue(async () => {
      try {
        await host.closeDocument(documentId, options.libraryId);
      } catch {
        // A crashed helper recovers accepted writes from its durable journal next open.
      } finally {
        closed = true;
        unsubscribe?.();
        if (incoming) await incoming;
        // No more of a running turn's writes reach the document: what landed is one step.
        if (!options.hosted) landAgentTurns(doc);
      }
    });
    return closing;
  };
  return detach;
}
