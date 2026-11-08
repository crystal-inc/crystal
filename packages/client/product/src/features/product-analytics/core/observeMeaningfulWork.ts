import type { WorkspaceDoc } from '@repo/workspace';
import type { AnalyticsData } from '@repo/api-contracts';
import type { Transaction } from 'yjs';
import { observeWorkspaceActions } from '@/features/editor/core/workspace/workspaceActionEvents';
import { subscribeWorkspaceCanonicalActivity } from '@/features/editor/core/workspace/workspaceCanonicalActivity';

/** Observes existing authored transactions; no per-button expected actions or document contents. */
export function observeMeaningfulWork(
  doc: WorkspaceDoc,
  capture: (
    data: AnalyticsData,
    context?: { actor?: 'human' | 'agent'; occurredAt?: string },
  ) => void,
  options: { accountId?: string | null } = {},
) {
  const actions = new Map<object, boolean>(); // Active authored actions, released on their terminal event.
  const pending = new Set<Promise<void>>();
  let disposed = false;
  function persisted(operationId: string, actor: 'human' | 'agent') {
    const occurredAt = new Date().toISOString();
    const work = doc
      .flushPersistence()
      .then(() => {
        capture(
          {
            type: 'work.persisted',
            documentId: doc.id,
            operationId,
            sequence: operationId,
            definitionVersion: 1,
          },
          { actor, occurredAt },
        );
      })
      .catch(() => {
        capture({ type: 'error', code: 'document-write', documentId: doc.id });
      });
    pending.add(work);
    void work.finally(() => pending.delete(work));
  }
  const changed = () => {
    for (const id of actions.keys()) actions.set(id, true);
  };
  const transaction = (tx: Transaction) => {
    if (tx.local && tx.changed.size > 0) changed();
  };
  doc.ydoc.on('afterTransaction', transaction);
  let knownPending = new Set<string>();
  const stopCompact = doc.compactDocument?.subscribeLedger((event) => {
    if (event.kind !== 'pending') return;
    const next = new Set(event.batches.map((batch) => batch.opId));
    if ([...next].some((id) => !knownPending.has(id))) changed();
    knownPending = next;
  });
  const stopActions = observeWorkspaceActions(doc, (event) => {
    if (event.phase === 'started') {
      actions.set(event.id, false);
      return;
    }
    const actualChange = actions.get(event.id);
    actions.delete(event.id);
    if (
      event.phase !== 'committed' ||
      !actualChange ||
      !event.operationId ||
      !doc.hasPersistence()
    )
      return;
    persisted(event.operationId, 'human');
  });
  const stopCanonical = subscribeWorkspaceCanonicalActivity(
    doc,
    (activity) => {
      if (
        !disposed &&
        activity.phase === 'applied' &&
        activity.delivery === 'live' &&
        activity.nodeIds.length &&
        activity.author?.kind === 'agent' &&
        options.accountId &&
        activity.author.onBehalfOf === options.accountId &&
        doc.hasPersistence()
      )
        persisted(
          `agent-${activity.generation}-${activity.serverSequence}`,
          'agent',
        );
    },
    'after-presentation',
  );
  return {
    flush: () => Promise.all([...pending]),
    dispose() {
      disposed = true;
      actions.clear();
      stopActions();
      stopCompact?.();
      stopCanonical();
      doc.ydoc.off('afterTransaction', transaction);
    },
  };
}
