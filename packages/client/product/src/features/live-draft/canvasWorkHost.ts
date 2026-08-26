import {
  CANVAS_WORK_TIMEOUT_MS,
  type CanvasWorkExecutionRequest,
  type CanvasWorkForcedTerminal,
  type CanvasWorkTerminalResult,
} from '@repo/api-contracts/canvas-work';
import type { LiveDraftRunV1, LiveDraftStateV1 } from './liveDraftRun';

export interface CanvasWorkDeadlineScheduler {
  schedule(delayMs: number, listener: () => void): () => void;
}

export interface CanvasWorkHost {
  invoke(
    request: CanvasWorkExecutionRequest,
    signal?: AbortSignal,
  ): Promise<CanvasWorkTerminalResult>;
  acknowledge(invocationId: string): boolean;
  terminate(invocationId: string, terminal: CanvasWorkForcedTerminal): boolean;
  ownsInvocation(invocationId: string): boolean;
  hasActiveInvocation(): boolean;
  dispose(): void;
}

export interface CanvasWorkHostDependencies {
  readonly run: LiveDraftRunV1;
  readonly ownsTarget: (scope: CanvasWorkExecutionRequest['scope']) => boolean;
  readonly timeoutMs?: number;
  readonly scheduler?: CanvasWorkDeadlineScheduler;
}

interface Invocation {
  readonly request: CanvasWorkExecutionRequest;
  readonly result: Promise<CanvasWorkTerminalResult>;
  readonly resolve: (result: CanvasWorkTerminalResult) => void;
  readonly unsubscribe: () => void;
  readonly stopListeningSignal: () => void;
  readonly cancelDeadline: () => void;
  published: CanvasWorkTerminalResult | null;
}

const defaultScheduler: CanvasWorkDeadlineScheduler = {
  schedule(delayMs, listener) {
    const timeout = setTimeout(listener, delayMs);
    return () => clearTimeout(timeout);
  },
};

function sameRequest(
  left: CanvasWorkExecutionRequest,
  right: CanvasWorkExecutionRequest,
): boolean {
  return (
    left.invocationId === right.invocationId &&
    left.kind === right.kind &&
    left.prompt === right.prompt &&
    left.model === right.model &&
    left.scope.conversationId === right.scope.conversationId &&
    left.scope.workspaceId === right.scope.workspaceId &&
    left.scope.canvasTargetId === right.scope.canvasTargetId &&
    left.scope.rootRunId === right.scope.rootRunId
  );
}

function terminalFromState(
  invocationId: string,
  state: LiveDraftStateV1,
): CanvasWorkTerminalResult | null {
  if (state.kind === 'failed') return { kind: 'failed', invocationId };
  if (state.kind === 'idle') return { kind: 'cancelled', invocationId };
  if (state.kind !== 'ready' || state.committing) return null;
  return {
    kind: 'candidate-ready',
    invocationId,
    candidate: {
      runId: state.projection.runId,
      candidateId: state.projection.candidateId,
      revision: state.projection.revision,
      revisionDigest: state.projection.revisionDigest,
    },
  };
}

/**
 * Client-owned execution half of the canvas-work bridge.
 *
 * A logical invocation owns at most one call to `LiveDraftRun.start`. Duplicate observers share the
 * same promise and terminal calls replay from the retained ledger. A ready result is derived only
 * from the run's installed, renderable projection proof. Nothing here calls `finish()`: Keep remains
 * the existing explicit user action.
 */
export function createCanvasWorkHost(
  dependencies: CanvasWorkHostDependencies,
): CanvasWorkHost {
  const scheduler = dependencies.scheduler ?? defaultScheduler;
  const timeoutMs = dependencies.timeoutMs ?? CANVAS_WORK_TIMEOUT_MS;
  const completed = new Map<
    string,
    Readonly<{
      request: CanvasWorkExecutionRequest;
      result: CanvasWorkTerminalResult;
    }>
  >();
  let active: Invocation | null = null;

  const finish = (result: CanvasWorkTerminalResult): boolean => {
    if (active?.request.invocationId !== result.invocationId) return false;
    const invocation = active;
    active = null;
    invocation.unsubscribe();
    invocation.stopListeningSignal();
    invocation.cancelDeadline();
    completed.set(result.invocationId, {
      request: invocation.request,
      result,
    });
    invocation.resolve(result);
    return true;
  };

  const publishCandidate = (result: CanvasWorkTerminalResult): boolean => {
    if (
      result.kind !== 'candidate-ready' ||
      active?.request.invocationId !== result.invocationId ||
      active.published !== null
    ) {
      return false;
    }
    active.published = result;
    active.unsubscribe();
    active.resolve(result);
    return true;
  };

  const settle = (result: CanvasWorkTerminalResult): boolean =>
    result.kind === 'candidate-ready'
      ? publishCandidate(result)
      : finish(result);

  const terminate = (
    invocationId: string,
    terminal: CanvasWorkForcedTerminal,
  ): boolean => {
    if (active?.request.invocationId !== invocationId) return false;
    const didSettle = finish({ kind: terminal, invocationId });
    if (didSettle) dependencies.run.cancel();
    return didSettle;
  };

  return {
    invoke(request, signal) {
      const prior = completed.get(request.invocationId);
      if (prior !== undefined) {
        return Promise.resolve(
          sameRequest(prior.request, request)
            ? prior.result
            : { kind: 'failed', invocationId: request.invocationId },
        );
      }
      if (active !== null) {
        if (active.request.invocationId === request.invocationId) {
          if (sameRequest(active.request, request)) return active.result;
          const result = active.result;
          settle({ kind: 'failed', invocationId: request.invocationId });
          dependencies.run.cancel();
          return result;
        }
        return Promise.resolve({
          kind: 'refused',
          invocationId: request.invocationId,
          reason: 'active-conflict',
        });
      }

      if (!dependencies.ownsTarget(request.scope)) {
        const failed = {
          kind: 'failed' as const,
          invocationId: request.invocationId,
        };
        completed.set(request.invocationId, { request, result: failed });
        return Promise.resolve(failed);
      }

      let resolve!: (result: CanvasWorkTerminalResult) => void;
      const result = new Promise<CanvasWorkTerminalResult>((next) => {
        resolve = next;
      });
      const observeTerminal = () => {
        const terminal = terminalFromState(
          request.invocationId,
          dependencies.run.getState(),
        );
        if (terminal !== null) settle(terminal);
      };
      const unsubscribe = dependencies.run.subscribe(observeTerminal);
      const abortFromExecutor = () => {
        const terminal: CanvasWorkForcedTerminal =
          signal?.reason === 'timed-out' || signal?.reason === 'cancelled'
            ? signal.reason
            : 'disconnected';
        terminate(request.invocationId, terminal);
      };
      const stopListeningSignal = () =>
        signal?.removeEventListener('abort', abortFromExecutor);
      const cancelDeadline = scheduler.schedule(timeoutMs, () => {
        terminate(request.invocationId, 'timed-out');
      });
      active = {
        request,
        result,
        resolve,
        unsubscribe,
        stopListeningSignal,
        cancelDeadline,
        published: null,
      };

      if (signal?.aborted) {
        const terminal: CanvasWorkForcedTerminal =
          signal.reason === 'timed-out' || signal.reason === 'cancelled'
            ? signal.reason
            : 'disconnected';
        settle({ kind: terminal, invocationId: request.invocationId });
      } else {
        signal?.addEventListener('abort', abortFromExecutor, { once: true });
      }

      if (active === null) {
        return result;
      }
      if (!dependencies.run.start(request.prompt, request.model)) {
        settle({
          kind: 'refused',
          invocationId: request.invocationId,
          reason: 'active-conflict',
        });
      } else {
        observeTerminal();
      }
      return result;
    },
    acknowledge(invocationId) {
      if (
        active?.request.invocationId !== invocationId ||
        active.published?.kind !== 'candidate-ready'
      ) {
        return false;
      }
      return finish(active.published);
    },
    ownsInvocation: (invocationId) =>
      active?.request.invocationId === invocationId,
    terminate,
    hasActiveInvocation: () => active !== null,
    dispose() {
      if (active !== null)
        terminate(active.request.invocationId, 'disconnected');
    },
  };
}
