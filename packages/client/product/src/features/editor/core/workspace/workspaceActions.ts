import {
  AtomicError,
  WorkspaceActionRunner,
  type WorkspaceDoc,
  type WorkspaceMutationContext,
} from '@repo/workspace';
import { devTrace, devTraceObjectId } from '@repo/shared';

const runners = new WeakMap<WorkspaceDoc, WorkspaceActionRunner>();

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
  const result = await runner.run(label, action);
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
