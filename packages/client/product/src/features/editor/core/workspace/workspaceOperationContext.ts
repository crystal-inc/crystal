import type { WorkspaceSceneContext } from './workspaceSceneContext';
import { requireGraph } from '../stores/scene';
import { findScenePage } from '../engine/scenePage';
import type {
  WorkspaceActionOrigin,
  WorkspaceDoc,
  WorkspaceMutationContext,
} from '@repo/workspace';
import type { OperationResult } from '@repo/workspace/operations';
import { getCurrentDoc } from '../engine/currentDoc';
import { assertWorkspaceCanEdit } from './workspaceEditAuthority';
import { runWorkspaceAction } from './workspaceActions';

/** Only the real acquired surface runner mints this explicit, expiring operation context. */
export interface WorkspaceOperationContext extends WorkspaceSceneContext {
  readonly document: WorkspaceDoc;
  readonly origin: WorkspaceActionOrigin;
  run<T>(
    document: WorkspaceDoc,
    label: string,
    action: (mutation: WorkspaceMutationContext) => T | Promise<T>,
  ): Promise<T>;
}
interface Owner {
  active: boolean;
  document: WorkspaceDoc;
  mutation: WorkspaceMutationContext;
  signal: AbortSignal;
  failure: Error | null;
}
const owners = new WeakMap<WorkspaceOperationContext, Owner>();
function owned(context: WorkspaceOperationContext): Owner {
  const owner = owners.get(context);
  if (!owner)
    throw new Error(
      'Workspace operation context was not acquired from a surface action',
    );
  if (!owner.active)
    throw new Error('Workspace operation context is no longer active');
  owner.signal.throwIfAborted();
  if (getCurrentDoc() !== owner.document)
    throw new Error(
      'Workspace operation context does not own the current editor document',
    );
  assertWorkspaceCanEdit(owner.document);
  if (owner.failure) throw owner.failure;
  return owner;
}
function failed(context: WorkspaceOperationContext, error: unknown): Error {
  const failure =
    error instanceof Error
      ? error
      : new Error('Workspace operation failed', { cause: error });
  const owner = owners.get(context);
  if (owner?.active && owner.failure === null) owner.failure = failure;
  return failure;
}
export function createWorkspaceOperationContext(
  input: Readonly<{
    document: WorkspaceDoc;
    mutation: WorkspaceMutationContext;
    origin: WorkspaceActionOrigin;
    signal: AbortSignal;
  }>,
) {
  const graph = requireGraph();
  const page = findScenePage(input.document, graph);
  if (!page)
    throw new Error(
      'Workspace operation context does not own the active scene',
    );
  const owner: Owner = {
    active: true,
    document: input.document,
    mutation: input.mutation,
    signal: input.signal,
    failure: null,
  };
  const context: WorkspaceOperationContext = Object.freeze({
    document: input.document,
    doc: input.document,
    page,
    graph,
    origin: input.origin,
    async run<T>(
      document: WorkspaceDoc,
      _label: string,
      action: (mutation: WorkspaceMutationContext) => T | Promise<T>,
    ): Promise<T> {
      try {
        const current = owned(context);
        if (document !== current.document)
          throw new Error(
            'Workspace operation context cannot adopt another document',
          );
        const value = await action(current.mutation);
        owned(context);
        return value;
      } catch (error) {
        throw failed(context, error);
      }
    },
  });
  owners.set(context, owner);
  return {
    context,
    assertSucceeded() {
      try {
        owned(context);
      } catch (error) {
        throw failed(context, error);
      }
    },
    close() {
      owner.active = false;
    },
  };
}
/** Default calls retain the original standalone action boundary. Explicit calls use one actual runner mutation capability. */
export function executeOperationAction<T>(
  document: WorkspaceDoc,
  label: string,
  action: (mutation: WorkspaceMutationContext) => T | Promise<T>,
  context?: WorkspaceSceneContext,
): Promise<T> {
  if (context && 'run' in context) {
    const operation = context as WorkspaceOperationContext;
    owned(operation);
    return operation.run(document, label, action);
  }
  return runWorkspaceAction(document, label, action, context?.captureSelection);
}
/** A caught or false inner outcome still marks the original batch failed and forces its atomic rollback. */
export async function invokeWorkspaceOperation<T extends OperationResult>(
  context: WorkspaceOperationContext,
  operation: () => Promise<T>,
): Promise<T> {
  try {
    owned(context);
    const result = await operation();
    owned(context);
    if (!result.ok)
      throw new Error(result.error?.message ?? 'Workspace operation rejected', {
        cause: result.error,
      });
    return result;
  } catch (error) {
    throw failed(context, error);
  }
}
