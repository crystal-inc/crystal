import type {
  SpecializedWorkExecutionRequest,
  SpecializedWorkForcedTerminal,
  SpecializedWorkScope,
  SpecializedWorkTerminalResult,
} from '@repo/api-contracts/specialized-work';
import type {
  CanvasGenerationOutcome,
  CanvasGenerationRun,
  CanvasSteeringResult,
} from './canvasGenerationRun';

export interface CanvasWorkExecutor {
  steerOwnedBy(
    conversationId: string,
    userText: string,
  ): Promise<CanvasSteeringResult>;
  execute(
    request: SpecializedWorkExecutionRequest,
    signal?: AbortSignal,
  ): Promise<SpecializedWorkTerminalResult>;
  terminate(
    invocationId: string,
    terminal: SpecializedWorkForcedTerminal,
  ): boolean;
  cancelOwnedBy(conversationId: string): boolean;
  reset(): Promise<void>;
  dispose(): Promise<void>;
}

export interface CanvasWorkExecutorDependencies {
  readonly run: CanvasGenerationRun;
  readonly ownsTarget: (scope: SpecializedWorkScope) => boolean;
}

interface ActiveInvocation {
  readonly request: SpecializedWorkExecutionRequest;
  readonly result: Promise<SpecializedWorkTerminalResult>;
  readonly stopListeningSignal: () => void;
}

interface CompletedInvocation {
  readonly request: SpecializedWorkExecutionRequest;
  readonly result: SpecializedWorkTerminalResult;
}

function sameRequest(
  left: SpecializedWorkExecutionRequest,
  right: SpecializedWorkExecutionRequest,
): boolean {
  return (
    left.invocationId === right.invocationId &&
    left.kind === right.kind &&
    left.prompt === right.prompt &&
    left.model === right.model &&
    left.scope.conversationId === right.scope.conversationId &&
    left.scope.workspaceId === right.scope.workspaceId &&
    left.scope.rootRunId === right.scope.rootRunId &&
    left.scope.target.kind === right.scope.target.kind &&
    left.scope.target.canvasTargetId === right.scope.target.canvasTargetId
  );
}

function mapOutcome(
  invocationId: string,
  outcome: CanvasGenerationOutcome,
): SpecializedWorkTerminalResult {
  if (outcome.kind === 'applied') {
    return Object.freeze({
      kind: 'applied',
      invocationId,
      runId: outcome.proof.runId,
      rootIds: [...outcome.rootIds],
      report: {
        completion: 'unverified',
        requirementCoverage: 'unavailable',
        missingRequirements: null,
        visualVerification: 'unavailable',
        resultIds: [],
        diagnosticIds: [],
        humanReviewRequirementIds: [],
      },
    } satisfies SpecializedWorkTerminalResult);
  }
  if (outcome.kind === 'partial-valid') {
    return Object.freeze({
      ...outcome,
      invocationId,
      report: { ...outcome.report, completion: 'partial' },
    } satisfies SpecializedWorkTerminalResult);
  }
  if (outcome.kind === 'preview-ready') {
    return Object.freeze({ ...outcome, kind: 'preview-ready', invocationId });
  }
  return Object.freeze({ ...outcome, invocationId });
}

function forcedTerminalFor(reason: unknown): SpecializedWorkForcedTerminal {
  return reason === 'failed' ||
    reason === 'cancelled' ||
    reason === 'timed-out' ||
    reason === 'disconnected'
    ? reason
    : 'disconnected';
}

export function createCanvasWorkExecutor(
  dependencies: CanvasWorkExecutorDependencies,
): CanvasWorkExecutor {
  const completed = new Map<string, CompletedInvocation>();
  let active: ActiveInvocation | null = null;

  const remember = (
    request: SpecializedWorkExecutionRequest,
    result: SpecializedWorkTerminalResult,
  ): SpecializedWorkTerminalResult => {
    completed.set(request.invocationId, { request, result });
    return result;
  };

  const terminate = (
    invocationId: string,
    terminal: SpecializedWorkForcedTerminal,
  ): boolean => {
    if (active?.request.invocationId !== invocationId) return false;
    return dependencies.run.terminate(terminal);
  };

  const execute: CanvasWorkExecutor['execute'] = (request, signal) => {
    const previous = completed.get(request.invocationId);
    if (previous !== undefined) {
      return Promise.resolve(
        sameRequest(previous.request, request)
          ? previous.result
          : {
              kind: 'failed',
              invocationId: request.invocationId,
            },
      );
    }

    if (active !== null) {
      if (active.request.invocationId !== request.invocationId) {
        return Promise.resolve({
          kind: 'refused',
          invocationId: request.invocationId,
          reason: 'active-conflict',
        });
      }
      return sameRequest(active.request, request)
        ? active.result
        : Promise.resolve({
            kind: 'failed',
            invocationId: request.invocationId,
          });
    }

    if (!dependencies.ownsTarget(request.scope)) {
      return Promise.resolve(
        remember(request, {
          kind: 'failed',
          invocationId: request.invocationId,
        }),
      );
    }

    if (signal?.aborted) {
      return Promise.resolve(
        remember(request, {
          kind: forcedTerminalFor(signal.reason),
          invocationId: request.invocationId,
        }),
      );
    }

    const abortExecution = () => {
      terminate(request.invocationId, forcedTerminalFor(signal?.reason));
    };
    const stopListeningSignal = () =>
      signal?.removeEventListener('abort', abortExecution);
    const result = dependencies.run
      .execute({
        invocationId: request.invocationId,
        rootRunId: request.scope.rootRunId,
        prompt: request.prompt,
        model: request.model,
        conversationId: request.scope.conversationId,
        canvasTargetId: request.scope.target.canvasTargetId,
        ...(signal ? { signal } : {}),
      })
      .then(
        (outcome) => mapOutcome(request.invocationId, outcome),
        () =>
          ({
            kind: 'failed',
            invocationId: request.invocationId,
          }) satisfies SpecializedWorkTerminalResult,
      )
      .then((terminal) => {
        if (active?.request.invocationId === request.invocationId) {
          active.stopListeningSignal();
          active = null;
        }
        return remember(request, terminal);
      });
    active = { request, result, stopListeningSignal };
    signal?.addEventListener('abort', abortExecution, { once: true });
    return result;
  };

  const clearAfter = async (cleanup: () => Promise<void>): Promise<void> => {
    await cleanup();
    const current = active;
    if (current !== null) await current.result;
    completed.clear();
  };

  return {
    execute,
    terminate,
    async steerOwnedBy(conversationId, userText) {
      const invocation = active;
      if (!invocation) {
        return (
          dependencies.run.steerRestoredOwnedBy?.(conversationId, userText) ??
          'unavailable'
        );
      }
      if (
        invocation.request.scope.conversationId !== conversationId ||
        !dependencies.ownsTarget(invocation.request.scope) ||
        !dependencies.run.steer
      )
        return 'unavailable';
      return dependencies.run.steer(userText);
    },
    cancelOwnedBy(conversationId) {
      const invocation = active;
      return invocation?.request.scope.conversationId === conversationId
        ? terminate(invocation.request.invocationId, 'cancelled')
        : false;
    },
    reset: () => clearAfter(() => dependencies.run.reset()),
    dispose: () => clearAfter(() => dependencies.run.dispose()),
  };
}
