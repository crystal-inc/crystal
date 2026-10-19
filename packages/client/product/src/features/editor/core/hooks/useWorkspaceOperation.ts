import { submitWorkspaceCommand } from '../workspace/workspaceActions';
import { useCallback } from 'react';
import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import { useWorkspaceSceneContext } from './useWorkspaceSceneContext';
/** Freeze this bound view's selection before a command waits behind earlier work. */
function captureCommandContext(
  context: WorkspaceSceneContext,
): WorkspaceSceneContext {
  const selection = context.captureSelection?.();
  return selection
    ? { ...context, captureSelection: () => selection }
    : context;
}

export function useWorkspaceOperation<Input, Result>(
  operation: (input: Input, context?: WorkspaceSceneContext) => Promise<Result>,
) {
  const context = useWorkspaceSceneContext();
  return useCallback(
    (input: Input) => {
      const admitted = context ? captureCommandContext(context) : undefined;
      return admitted
        ? submitWorkspaceCommand(admitted.doc, () => operation(input, admitted))
        : operation(input, admitted);
    },
    [operation, context],
  );
}

/** Capture this panel's canonical owner before a top-level UI command waits. */
export function useWorkspaceCommand() {
  const context = useWorkspaceSceneContext();
  return useCallback(
    <Result>(
      command: (context?: WorkspaceSceneContext) => Result | Promise<Result>,
    ) => {
      const admitted = context ? captureCommandContext(context) : undefined;
      return admitted
        ? submitWorkspaceCommand(admitted.doc, () => command(admitted))
        : Promise.resolve(command(admitted));
    },
    [context],
  );
}
