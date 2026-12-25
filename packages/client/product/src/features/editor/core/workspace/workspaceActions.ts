import {
  AtomicError,
  WorkspaceActionRunner,
  type HistoryReceipt,
  type WorkspaceActionSuccess,
  type WorkspaceDoc,
  type WorkspaceMutationContext,
} from '@repo/workspace';
import { devTrace, devTraceObjectId } from '@repo/shared';
import { assertWorkspaceCanEdit } from './workspaceEditAuthority';
import { publishWorkspaceAction } from './workspaceActionEvents';
import { getWorkspaceCollaboration } from './collaboration/documentPresence';
import {
  SELECTION_KEY,
  SKIP_GLOBAL_SELECTION_KEY,
  type SelectionSnapshot,
} from './selectionSnapshot';

type AuthoredAssociation = ReturnType<
  ReturnType<typeof getWorkspaceCollaboration>['currentCommitAssociation']
>;

const runners = new WeakMap<WorkspaceDoc, WorkspaceActionRunner>();
const pendingActions = new WeakMap<WorkspaceDoc, Set<Promise<unknown>>>();

function runnerFor(doc: WorkspaceDoc): WorkspaceActionRunner {
  const existing = runners.get(doc);
  if (existing) {
    devTrace('workspace-actions.runner-reused', () => ({
      doc: devTraceObjectId(doc, 'doc'),
      runner: devTraceObjectId(existing, 'runner'),
    }));
    return existing;
  }
  const runner = new WorkspaceActionRunner(doc, { ownerId: 'client-product' });
  runners.set(doc, runner);
  devTrace('workspace-actions.runner-created', () => ({
    doc: devTraceObjectId(doc, 'doc'),
    runner: devTraceObjectId(runner, 'runner'),
  }));
  return runner;
}

async function executeWorkspaceAction<T>(
  doc: WorkspaceDoc,
  label: string,
  action: (mutation: WorkspaceMutationContext) => T | Promise<T>,
  captureSelection?: () => SelectionSnapshot,
  capturedAssociation?: AuthoredAssociation,
): Promise<WorkspaceActionSuccess<T>> {
  assertWorkspaceCanEdit(doc);
  const runner = runnerFor(doc);
  devTrace('workspace-actions.run.begin', () => ({
    label,
    doc: devTraceObjectId(doc, 'doc'),
    runner: devTraceObjectId(runner, 'runner'),
  }));
  const pending = pendingActions.get(doc) ?? new Set<Promise<unknown>>();
  pendingActions.set(doc, pending);
  const eventId = {};
  const collaboration = getWorkspaceCollaboration(doc);
  const association =
    capturedAssociation === undefined
      ? collaboration.currentCommitAssociation()
      : capturedAssociation;
  let leaveAuthoredAction: (() => void) | undefined;
  let releaseSelection = () => {};
  const operation = runner.run(label, (mutation, scope) => {
    leaveAuthoredAction = collaboration.enterAuthoredAction(
      association,
      scope.origin,
    );
    if (captureSelection)
      releaseSelection = doc.undo.on('stack-item-added', (event) => {
        if (
          (event.origin !== scope.origin &&
            event.stackItem.meta.get('origin') !== scope.origin) ||
          event.stackItem.meta.get(SKIP_GLOBAL_SELECTION_KEY) === true
        )
          return;
        // Match the exact canonical action origin (stamped by AtomicContext for legacy graph writes), including a queued action that
        // writes after focus changed. The document-wide default may already have
        // run; this source-owned snapshot replaces it and prevents later defaults.
        event.stackItem.meta.set(SELECTION_KEY, captureSelection());
        event.stackItem.meta.set(SKIP_GLOBAL_SELECTION_KEY, true);
      });
    publishWorkspaceAction(doc, { id: eventId, label, phase: 'started' });
    assertWorkspaceCanEdit(doc);
    const value = action(mutation);
    if (value instanceof Promise)
      return value.then((result) => {
        assertWorkspaceCanEdit(doc);
        return result;
      });
    assertWorkspaceCanEdit(doc);
    return value;
  });
  pending.add(operation);
  let result: Awaited<typeof operation>;
  try {
    result = await operation;
  } finally {
    leaveAuthoredAction?.();
    releaseSelection();
    pending.delete(operation);
    if (pending.size === 0) pendingActions.delete(doc);
  }
  devTrace('workspace-actions.run.result', () => ({
    label,
    ok: result.ok,
    actionId: result.ok ? result.origin.actionId : null,
    error: result.ok ? null : result.error,
  }));
  publishWorkspaceAction(doc, {
    id: eventId,
    label,
    phase: result.ok ? 'committed' : 'failed',
    ...(result.ok ? { operationId: result.origin.actionId } : {}),
  });
  if (!result.ok)
    throw new AtomicError(label, result.error.cause, result.error.rolledBack);
  return result;
}

/** The single client-product boundary for a labeled workspace mutation. */
export async function runWorkspaceAction<T>(
  doc: WorkspaceDoc,
  label: string,
  action: (mutation: WorkspaceMutationContext) => T | Promise<T>,
  captureSelection?: () => SelectionSnapshot,
): Promise<T> {
  return (await executeWorkspaceAction(doc, label, action, captureSelection))
    .value;
}

/** One action's exact undo item: to amend it, or to take it back whole. */
export interface WorkspaceActionReceipt extends HistoryReceipt {
  /**
   * Undo the action and leave nothing to redo. False, with nothing changed,
   * when it is no longer the newest one: undoing would reach other work.
   */
  withdraw(): Promise<boolean>;
}

async function withdrawAction(
  doc: WorkspaceDoc,
  origin: object,
): Promise<boolean> {
  // With nothing in flight the undo runs at once, on the entry just checked.
  if (
    (pendingActions.get(doc)?.size ?? 0) > 0 ||
    doc.undo.undoEntries().at(-1)?.meta.get('origin') !== origin
  )
    return false;
  const undone = doc.undo.undoAsync();
  doc.undo.clearRedo();
  await undone;
  return true;
}

/** Run one action and identify its exact undo item for a later amendment. */
export async function runWorkspaceActionWithReceipt<T>(
  doc: WorkspaceDoc,
  label: string,
  action: (mutation: WorkspaceMutationContext) => T | Promise<T>,
  captureSelection?: () => SelectionSnapshot,
): Promise<{ readonly value: T; readonly receipt: WorkspaceActionReceipt }> {
  const result = await executeWorkspaceAction(
    doc,
    label,
    action,
    captureSelection,
  );
  return {
    value: result.value,
    receipt: {
      amend: doc.createHistoryReceipt(result.origin).amend,
      withdraw: () => withdrawAction(doc, result.origin),
    },
  };
}

/**
 * Admit a top-level UI command behind work already in flight for this canonical document.
 * Capture command ownership before this call. Nested domain actions still use runWorkspaceAction.
 * The existing in-flight registry owns pending submissions; settled commands remove themselves.
 */
export function submitWorkspaceCommand<T>(
  doc: WorkspaceDoc,
  command: () => T | Promise<T>,
): Promise<T> {
  const pending = pendingActions.get(doc) ?? new Set<Promise<unknown>>();
  const previous = [...pending];
  pendingActions.set(doc, pending);
  const operation = Promise.allSettled(previous).then(command);
  pending.add(operation);
  return operation.finally(() => {
    pending.delete(operation);
    if (pending.size === 0) pendingActions.delete(doc);
  });
}

/** Top-level UI mutation with the same canonical action and history boundary. */
export function submitWorkspaceAction<T>(
  doc: WorkspaceDoc,
  label: string,
  action: (mutation: WorkspaceMutationContext) => T | Promise<T>,
  captureSelection?: () => SelectionSnapshot,
): Promise<T> {
  const selection = captureSelection?.();
  const association = getWorkspaceCollaboration(doc).currentCommitAssociation();
  return submitWorkspaceCommand(
    doc,
    async () =>
      (
        await executeWorkspaceAction(
          doc,
          label,
          action,
          selection ? () => selection : undefined,
          association,
        )
      ).value,
  );
}

/** Wait until every product-owned workspace action already in flight has settled. */
export async function awaitWorkspaceActionsIdle(
  doc: WorkspaceDoc,
): Promise<void> {
  while (true) {
    const pending = pendingActions.get(doc);
    if (!pending || pending.size === 0) return;
    await Promise.allSettled([...pending]);
  }
}
