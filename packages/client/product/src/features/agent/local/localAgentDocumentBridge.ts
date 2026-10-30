import * as Y from 'yjs';
import type { WorkspaceDoc } from '@repo/workspace';
import type { LocalAgentHost } from '@/platform';

/**
 * Origin of every write the on-device agent makes into a document. It is not a tracked
 * origin of the document's undo, so agent writes never land on the user's undo stack;
 * the bridge also uses it to avoid echoing them back to the helper.
 */
export const LOCAL_AGENT_ORIGIN = Object.freeze({ kind: 'local-agent' as const });

/** Consecutive failed (re)open attempts before the bridge stops and reports. */
export const MAX_RESYNC_ATTEMPTS = 5;
const RESYNC_BASE_DELAY_MS = 250;
const RESYNC_MAX_DELAY_MS = 8_000;

/**
 * Keeps the editor's document and the helper's replica in sync while the document is open.
 *
 * Contract: every helper call for one document runs on one serial chain, so an editor
 * update is never sent ahead of an open/reopen that precedes it. Any failure (the helper
 * answers `UNAVAILABLE` / `TOO_LARGE`, a transport error, an agent update that does not
 * apply) schedules a reopen from a fresh snapshot with exponential backoff, at most
 * {@link MAX_RESYNC_ATTEMPTS} consecutive failures; the counter resets on any success.
 * After that the bridge reports once with `console.error` and stays idle until the
 * helper asks for a `resync`.
 */
export function attachLocalAgentDocument(
  doc: WorkspaceDoc,
  host: LocalAgentHost,
): () => void {
  const documentId = doc.id;
  let detached = false;
  let chain: Promise<void> = Promise.resolve();
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let reopenQueued = false;

  const enqueue = (step: () => Promise<void>): void => {
    chain = chain.then(step, step);
  };

  const snapshot = (): Uint8Array => doc.captureSnapshot().update;

  const reopen = async (): Promise<void> => {
    reopenQueued = false;
    if (detached) return;
    try {
      await host.closeDocument(documentId).catch(() => {});
      if (detached) return;
      await host.openDocument(documentId, snapshot());
      failures = 0;
    } catch (error) {
      failed(error);
    }
  };

  const queueReopen = (): void => {
    if (detached || reopenQueued) return;
    reopenQueued = true;
    enqueue(reopen);
  };

  function failed(error: unknown): void {
    if (detached) return;
    failures += 1;
    if (failures > MAX_RESYNC_ATTEMPTS) {
      console.error(
        `Local agent document ${documentId} is out of sync with the helper`,
        error,
      );
      return;
    }
    if (retry !== undefined) return;
    const delay = Math.min(
      RESYNC_BASE_DELAY_MS * 2 ** (failures - 1),
      RESYNC_MAX_DELAY_MS,
    );
    retry = setTimeout(() => {
      retry = undefined;
      queueReopen();
    }, delay);
  }

  const onUpdate = (update: Uint8Array, origin: unknown): void => {
    if (origin === LOCAL_AGENT_ORIGIN) return;
    enqueue(async () => {
      if (detached || reopenQueued) return; // a pending reopen's snapshot carries it
      try {
        await host.pushEditorUpdate(documentId, update);
      } catch (error) {
        failed(error);
      }
    });
  };
  doc.ydoc.on('update', onUpdate);

  const unsubscribe = host.subscribeAgentUpdates((message) => {
    if (detached || message.documentId !== documentId) return;
    if (message.kind === 'resync') {
      failures = 0;
      queueReopen();
      return;
    }
    try {
      Y.applyUpdate(doc.ydoc, message.update, LOCAL_AGENT_ORIGIN);
    } catch (error) {
      failed(error);
    }
  });

  enqueue(async () => {
    if (detached) return;
    try {
      await host.openDocument(documentId, snapshot());
    } catch (error) {
      failed(error);
    }
  });

  return () => {
    if (detached) return;
    detached = true;
    doc.ydoc.off('update', onUpdate);
    unsubscribe();
    if (retry !== undefined) clearTimeout(retry);
    enqueue(async () => {
      await host.closeDocument(documentId).catch(() => {});
    });
  };
}
