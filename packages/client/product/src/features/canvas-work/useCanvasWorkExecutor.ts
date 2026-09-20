import { useCallback, useRef } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { SpecializedWorkScopeOpenedEvent } from '@repo/api-contracts/specialized-work';
import {
  createCanvasGenerationRun,
  type CanvasGenerationDependencies,
  type CanvasGenerationRun,
  type CanvasSteeringResult,
} from './canvasGenerationRun';
import {
  createCanvasWorkExecutor,
  type CanvasWorkExecutor,
} from './canvasWorkExecutor';
import { canvasWorkScopeOwnsTarget } from './canvasWorkTargetOwnership';
import { runSpecializedWorkClient } from './specializedWorkClient';

export function useCanvasWorkExecutor(
  dependencies: CanvasGenerationDependencies,
  /**
   * The generation the executor drives. Absent, the client-side draft
   * pipeline; a composition with a durable design runtime supplies the run
   * that executes on the server instead. Creates a fresh run for each mounted
   * lifetime, including React's development setup/cleanup replay.
   */
  createRun?: () => CanvasGenerationRun,
): Readonly<{
  connectScope(
    opened: SpecializedWorkScopeOpenedEvent,
    signal: AbortSignal,
  ): Promise<void>;
  cancelOwnedBy(conversationId: string): boolean;
  steerOwnedBy(
    conversationId: string,
    userText: string,
  ): Promise<CanvasSteeringResult>;
  reset(): Promise<void>;
}> {
  const lifetimeRef = useRef<{
    executor: CanvasWorkExecutor;
    signal: AbortSignal;
  } | null>(null);

  const connectScope = useCallback(
    (opened: SpecializedWorkScopeOpenedEvent, signal: AbortSignal) => {
      const lifetime = lifetimeRef.current;
      if (lifetime === null) return Promise.resolve();
      return runSpecializedWorkClient(opened, lifetime.executor, signal, {
        lifetime: lifetime.signal,
      });
    },
    [],
  );
  const cancelOwnedBy = useCallback(
    (conversationId: string) =>
      lifetimeRef.current?.executor.cancelOwnedBy(conversationId) ?? false,
    [],
  );
  const steerOwnedBy = useCallback(
    (conversationId: string, userText: string): Promise<CanvasSteeringResult> =>
      lifetimeRef.current?.executor.steerOwnedBy(conversationId, userText) ??
      Promise.resolve('unavailable'),
    [],
  );
  const reset = useCallback(
    () => lifetimeRef.current?.executor.reset() ?? Promise.resolve(),
    [],
  );

  useMountEffect(() => {
    // The executor and its cancellation signal share a lifetime. A disposed
    // generation cannot be revived by replacing only its AbortController.
    const controller = new AbortController();
    const executor = createCanvasWorkExecutor({
      run: createRun?.() ?? createCanvasGenerationRun(dependencies),
      ownsTarget: (scope) =>
        canvasWorkScopeOwnsTarget(dependencies.getCommitTarget(), scope),
    });
    lifetimeRef.current = { executor, signal: controller.signal };
    return () => {
      lifetimeRef.current = null;
      controller.abort('executor-disposed');
      void executor.dispose();
    };
  });

  return {
    connectScope,
    cancelOwnedBy,
    steerOwnedBy,
    reset,
  };
}
