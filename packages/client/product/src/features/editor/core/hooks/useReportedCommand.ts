import { useState } from 'react';
import type { OperationResult } from '@repo/workspace/operations';
import type { WorkspaceSceneContext } from '@/features/editor/core/workspace/workspaceSceneContext';
import { useWorkspaceCommand } from './useWorkspaceOperation';

/**
 * Run panel edits (behavior, prototype) through the panel's captured
 * workspace command and keep the last failure for the panel to show: a refused
 * write is never silent.
 * A later success clears it.
 */
export function useReportedCommand(
  /** The selection the failure belongs to; a new one starts with none. */
  scopeKey: string,
): {
  readonly failure: string | null;
  run(
    operation: (
      context?: WorkspaceSceneContext,
    ) => Promise<OperationResult<unknown>>,
  ): Promise<boolean>;
  dismiss(): void;
} {
  const command = useWorkspaceCommand();
  const [state, setState] = useState<{
    scopeKey: string;
    message: string;
  } | null>(null);
  const setFailure = (message: string | null) =>
    setState(message === null ? null : { scopeKey, message });
  return {
    failure: state?.scopeKey === scopeKey ? state.message : null,
    run(operation) {
      return command(operation).then(
        (result) => {
          setFailure(
            result.ok ? null : (result.error?.message ?? 'Not saved.'),
          );
          return result.ok;
        },
        (error: unknown) => {
          setFailure(
            `Not saved: ${error instanceof Error ? error.message : String(error)}`,
          );
          return false;
        },
      );
    },
    dismiss: () => setState(null),
  };
}
