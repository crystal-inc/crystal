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
  const association = collaboration.currentCommitAssociation();
  let leaveAuthoredAction: (() => void) | undefined;
  const operation = runner.run(label, (mutation, scope) => {
    leaveAuthoredAction = collaboration.enterAuthoredAction(
      association,
      scope.origin,
    );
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
): Promise<T> {
  return (await executeWorkspaceAction(doc, label, action)).value;
}

/** Run one action and identify its exact undo item for a later amendment. */
export async function runWorkspaceActionWithReceipt<T>(
  doc: WorkspaceDoc,
  label: string,
  action: (mutation: WorkspaceMutationContext) => T | Promise<T>,
): Promise<{ readonly value: T; readonly receipt: HistoryReceipt }> {
  const result = await executeWorkspaceAction(doc, label, action);
  return {
    value: result.value,
    receipt: doc.createHistoryReceipt(result.origin),
  };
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
