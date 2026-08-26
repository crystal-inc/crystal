import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  createLiveDraftRun,
  type LiveDraftDependenciesV1,
  type LiveDraftRunV1,
  type LiveDraftStateV1,
} from './liveDraftRun';
import { createCanvasWorkHost } from './canvasWorkHost';
import type { CanvasWorkExecutor } from './canvasWorkClient';

export interface LiveDraftStartRequestV1 {
  readonly taskId: string;
  readonly prompt: string;
  readonly model: string;
}

export type StartLiveDraftWorkflowV1 = (
  request: LiveDraftStartRequestV1,
) => boolean;

/**
 * React binding over `createLiveDraftRun`.
 *
 * Everything this hook could get wrong lives in the run — the projection, the ordering around the
 * commit, the refusal of a second start — so this file holds no branch of its own, and the run's
 * whole state machine is tested with no renderer and no server.
 *
 * PRECONDITION: `dependencies` is read ONCE, when the run is created. A run must outlive renders —
 * rebuilding it mid-stream would abandon the draft and strand its projection — so a later render
 * passing a different bag changes nothing. Every member is an accessor or an action for exactly
 * that reason: `getLocalScene`, `getCommitTarget` and `getSlotPlacement` are called at the moment
 * they are needed, so values that appear after mount (the engine's overlay, the open document) are
 * read correctly through a bag captured before they existed. What this does NOT survive is an
 * accessor that closes over per-render state; pass module- or store-level readers, not inline
 * closures over `useState` values.
 */
export function useLiveDraft(dependencies: LiveDraftDependenciesV1): Readonly<{
  stateFor(taskId: string | null): LiveDraftStateV1;
  canStart(taskId: string | null): boolean;
  start: StartLiveDraftWorkflowV1;
  finish: () => void;
  cancel: () => void;
  cancelOwnedBy: (taskId: string) => void;
  canvasWorkExecutor: CanvasWorkExecutor;
  reset: () => Promise<void>;
}> {
  const [run] = useState<LiveDraftRunV1>(() =>
    createLiveDraftRun(dependencies),
  );
  const [canvasWorkHost] = useState(() =>
    createCanvasWorkHost({
      run,
      ownsTarget: (scope) => {
        const target = dependencies.getCommitTarget();
        return (
          target?.doc.id === scope.workspaceId &&
          target.page.id === scope.canvasTargetId
        );
      },
    }),
  );
  const [ownerTaskId, setOwnerTaskId] = useState<string | null>(null);
  const ownerTaskIdRef = useRef<string | null>(null);
  const [canvasWorkExecutor] = useState<CanvasWorkExecutor>(() => ({
    execute(request, signal) {
      const result = canvasWorkHost.invoke(request, signal);
      if (canvasWorkHost.ownsInvocation(request.invocationId)) {
        ownerTaskIdRef.current = request.scope.conversationId;
        setOwnerTaskId(request.scope.conversationId);
      }
      return result;
    },
    acknowledge: canvasWorkHost.acknowledge,
    terminate: canvasWorkHost.terminate,
  }));

  const runState = useSyncExternalStore(
    run.subscribe,
    run.getState,
    run.getState,
  );

  // The run holds an in-flight stream and an overlay projection; both are external to React and
  // both must be released when the surface goes away.
  useMountEffect(() => () => {
    canvasWorkHost.dispose();
    run.dispose();
  });

  const start = useCallback(
    ({ taskId, prompt, model }: LiveDraftStartRequestV1) => {
      if (!run.start(prompt, model)) return false;
      ownerTaskIdRef.current = taskId;
      setOwnerTaskId(taskId);
      return true;
    },
    [run],
  );
  const stateFor = useCallback(
    (taskId: string | null): LiveDraftStateV1 =>
      ownerTaskId === taskId ? runState : ({ kind: 'idle' } as const),
    [ownerTaskId, runState],
  );
  const canStart = useCallback(
    (taskId: string | null) =>
      taskId !== null &&
      runState.kind !== 'drafting' &&
      runState.kind !== 'ready',
    [runState.kind],
  );
  const finish = useCallback(() => run.finish(), [run]);
  const cancel = useCallback(() => run.cancel(), [run]);
  const cancelOwnedBy = useCallback(
    (removedTaskId: string) => {
      if (ownerTaskIdRef.current !== removedTaskId) return;
      ownerTaskIdRef.current = null;
      setOwnerTaskId(null);
      run.cancel();
    },
    [run],
  );
  const reset = useCallback(async () => {
    await run.reset();
    ownerTaskIdRef.current = null;
    setOwnerTaskId(null);
  }, [run]);

  return {
    stateFor,
    canStart,
    start,
    finish,
    cancel,
    cancelOwnedBy,
    canvasWorkExecutor,
    reset,
  };
}
