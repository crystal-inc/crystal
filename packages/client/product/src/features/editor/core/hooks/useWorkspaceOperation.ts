import { submitWorkspaceCommand } from '../workspace/workspaceActions';
import { useCallback } from 'react';
import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import { useWorkspaceSceneContext } from './useWorkspaceSceneContext';
export function useWorkspaceOperation<Input, Result>(
  operation: (input: Input, context?: WorkspaceSceneContext) => Promise<Result>,
) {
  const context = useWorkspaceSceneContext();
  return useCallback(
    (input: Input) =>
      context
        ? submitWorkspaceCommand(context.doc, () => operation(input, context))
        : operation(input, context),
    [operation, context],
  );
}

/** Capture this panel's canonical owner before a top-level UI command waits. */
export function useWorkspaceCommand() {
  const context = useWorkspaceSceneContext();
  return useCallback(
    <Result>(
      command: (context?: WorkspaceSceneContext) => Result | Promise<Result>,
    ) =>
      context
        ? submitWorkspaceCommand(context.doc, () => command(context))
        : Promise.resolve(command(context)),
    [context],
  );
}
