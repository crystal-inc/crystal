import {
  AtomicError,
  WorkspaceActionRunner,
  type WorkspaceDoc,
  type WorkspaceMutationContext,
} from '@repo/workspace';
import { devTrace, devTraceObjectId } from '@repo/shared';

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

/** The single client-product boundary for a labeled workspace mutation. */
export async function runWorkspaceAction<T>(
  doc: WorkspaceDoc,
  label: string,
  action: (mutation: WorkspaceMutationContext) => T | Promise<T>,
): Promise<T> {
  const runner = runnerFor(doc);
  devTrace('workspace-actions.run.begin', () => ({
    label,
    doc: devTraceObjectId(doc, 'doc'),
    runner: devTraceObjectId(runner, 'runner'),
  }));
  const pending = pendingActions.get(doc) ?? new Set<Promise<unknown>>();
  pendingActions.set(doc, pending);
  const operation = runner.run(label, action);
  pending.add(operation);
  let result: Awaited<typeof operation>;
  try {
    result = await operation;
  } finally {
    pending.delete(operation);
    if (pending.size === 0) pendingActions.delete(doc);
  }
  devTrace('workspace-actions.run.result', () => ({
    label,
    ok: result.ok,
    actionId: result.ok ? result.origin.actionId : null,
    error: result.ok ? null : result.error,
  }));
  if (!result.ok)
    throw new AtomicError(label, result.error.cause, result.error.rolledBack);
  return result.value;
}

/** Wait until every product-owned workspace action already in flight has settled. */
export async function awaitWorkspaceActionsIdle(doc: WorkspaceDoc): Promise<void> {
  while (true) {
    const pending = pendingActions.get(doc);
    if (!pending || pending.size === 0) return;
    await Promise.allSettled([...pending]);
  }
}
