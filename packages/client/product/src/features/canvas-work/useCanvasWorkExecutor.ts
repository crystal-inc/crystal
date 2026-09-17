import { useCallback, useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { SpecializedWorkScopeOpenedEvent } from '@repo/api-contracts/specialized-work';
import {
  createCanvasGenerationRun,
  type CanvasGenerationDependencies,
  type CanvasGenerationRun,
} from './canvasGenerationRun';
import { createCanvasWorkExecutor } from './canvasWorkExecutor';
import { canvasWorkScopeOwnsTarget } from './canvasWorkTargetOwnership';
import {
  runSpecializedWorkClient,
  type SpecializedWorkExecutor,
} from './specializedWorkClient';

export function useCanvasWorkExecutor(
  dependencies: CanvasGenerationDependencies,
  /**
   * The generation the executor drives. Absent, the client-side draft
   * pipeline; a composition with a durable design runtime supplies the run
   * that executes on the server instead. Read once, on mount.
   */
  createRun?: () => CanvasGenerationRun,
): Readonly<{
  connectScope(
    opened: SpecializedWorkScopeOpenedEvent,
    signal: AbortSignal,
  ): Promise<void>;
  cancelOwnedBy(conversationId: string): boolean;
  reset(): Promise<void>;
}> {
  const [run] = useState(
    () => createRun?.() ?? createCanvasGenerationRun(dependencies),
  );
  const [executor] = useState(() =>
    createCanvasWorkExecutor({
      run,
      ownsTarget: (scope) =>
        canvasWorkScopeOwnsTarget(dependencies.getCommitTarget(), scope),
    }),
  );
  const lifetimeRef = useRef(new AbortController());
  const [specializedWorkExecutor] = useState<SpecializedWorkExecutor>(() => ({
    execute: executor.execute,
    terminate: executor.terminate,
  }));

  const connectScope = useCallback(
    (opened: SpecializedWorkScopeOpenedEvent, signal: AbortSignal) =>
      runSpecializedWorkClient(opened, specializedWorkExecutor, signal, {
        lifetime: lifetimeRef.current.signal,
      }),
    [specializedWorkExecutor],
  );
  const cancelOwnedBy = useCallback(
    (conversationId: string) => executor.cancelOwnedBy(conversationId),
    [executor],
  );
  const reset = useCallback(() => executor.reset(), [executor]);

  useMountEffect(() => {
    if (lifetimeRef.current.signal.aborted) {
      lifetimeRef.current = new AbortController();
    }
    return () => {
      lifetimeRef.current.abort('executor-disposed');
      void executor.dispose();
    };
  });

  return { connectScope, cancelOwnedBy, reset };
}
