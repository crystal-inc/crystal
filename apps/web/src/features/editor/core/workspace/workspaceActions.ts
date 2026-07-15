import {
  AtomicError,
  WorkspaceActionRunner,
  type WorkspaceDoc,
  type WorkspaceMutationContext,
} from '@repo/workspace';

const runners = new WeakMap<WorkspaceDoc, WorkspaceActionRunner>();

function runnerFor(doc: WorkspaceDoc): WorkspaceActionRunner {
  const existing = runners.get(doc);
  if (existing) return existing;
  const runner = new WorkspaceActionRunner(doc, { ownerId: 'web-workspace' });
  runners.set(doc, runner);
  return runner;
}

/** The single web composition boundary for a labeled workspace mutation. */
export async function runWorkspaceAction<T>(
  doc: WorkspaceDoc,
  label: string,
  action: (mutation: WorkspaceMutationContext) => T | Promise<T>,
): Promise<T> {
  const result = await runnerFor(doc).run(label, action);
  if (!result.ok)
    throw new AtomicError(label, result.error.cause, result.error.rolledBack);
  return result.value;
}
