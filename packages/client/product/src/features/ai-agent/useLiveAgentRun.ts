import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  createLiveAgentRun,
  type LiveAgentRunState,
} from './liveAgentRun';

const IDLE = { kind: 'idle' } as const;

/**
 * Owns the editor's one ephemeral Agent Run outside the keyed chat pane.
 *
 * The owner task only controls which conversation may observe the projection. Closing the pane or
 * switching tasks does not touch the stream, so returning to the owner reconstructs the same live
 * root/child transcript. Removing the owner releases the ephemeral transport.
 */
export function useLiveAgentRun(taskId: string | null): Readonly<{
  state: LiveAgentRunState;
  start(prompt: string, model: string): boolean;
  stop(nodeId: string): Promise<boolean>;
  reset(): void;
  cancelOwnedBy(taskId: string): void;
}> {
  const [run] = useState(() => createLiveAgentRun({}));
  const [ownerTaskId, setOwnerTaskId] = useState<string | null>(null);
  const ownerTaskIdRef = useRef<string | null>(null);
  const runState = useSyncExternalStore(
    run.subscribe,
    run.getState,
    run.getState,
  );

  useMountEffect(() => () => run.dispose());

  const start = useCallback(
    (prompt: string, model: string) => {
      if (taskId === null || !run.start(prompt, model)) return false;
      ownerTaskIdRef.current = taskId;
      setOwnerTaskId(taskId);
      return true;
    },
    [run, taskId],
  );
  const reset = useCallback(() => {
    run.reset();
    ownerTaskIdRef.current = null;
    setOwnerTaskId(null);
  }, [run]);
  const stop = useCallback((nodeId: string) => run.stop(nodeId), [run]);
  const cancelOwnedBy = useCallback(
    (removedTaskId: string) => {
      if (ownerTaskIdRef.current !== removedTaskId) return;
      reset();
    },
    [reset],
  );

  return {
    state: ownerTaskId === taskId ? runState : IDLE,
    start,
    stop,
    reset,
    cancelOwnedBy,
  };
}
