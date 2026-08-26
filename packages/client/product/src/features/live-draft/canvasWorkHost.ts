import {
  type SpecializedWorkExecutionRequest,
  type SpecializedWorkForcedTerminal,
  type SpecializedWorkTerminalResult,
} from '@repo/api-contracts/specialized-work';
import type { LiveDraftRunV1, LiveDraftStateV1 } from './liveDraftRun';

export interface CanvasWorkDeadlineScheduler {
  schedule(delayMs: number, listener: () => void): () => void;
}

export interface CanvasWorkHost {
  invoke(
    request: SpecializedWorkExecutionRequest,
    signal?: AbortSignal,
  ): Promise<SpecializedWorkTerminalResult>;
  acknowledge(invocationId: string): AbortSignal | null;
  terminate(
    invocationId: string,
    terminal: SpecializedWorkForcedTerminal,
  ): boolean;
  ownsInvocation(invocationId: string): boolean;
  dispose(): void;
}

export interface CanvasWorkHostDependencies {
  readonly run: LiveDraftRunV1;
  readonly ownsTarget: (
    scope: SpecializedWorkExecutionRequest['scope'],
  ) => boolean;
  readonly timeoutMs?: number;
  readonly scheduler?: CanvasWorkDeadlineScheduler;
  readonly replay?: Readonly<{ maxEntries: number; maxBytes: number }>;
}

type CandidateReadyResult = Extract<
  SpecializedWorkTerminalResult,
  { kind: 'candidate-ready' }
>;

interface Invocation {
  readonly request: SpecializedWorkExecutionRequest;
  readonly result: Promise<SpecializedWorkTerminalResult>;
  readonly resolve: (result: SpecializedWorkTerminalResult) => void;
  readonly unsubscribe: () => void;
  readonly stopListeningSignal: () => void;
  readonly cancelDeadline: () => void;
  published: CandidateReadyResult | null;
}

interface CompletedInvocation {
  readonly request: SpecializedWorkExecutionRequest;
  readonly result: SpecializedWorkTerminalResult;
}

interface PinnedCandidateInvocation {
  readonly request: SpecializedWorkExecutionRequest;
  readonly result: CandidateReadyResult;
  readonly invalidation: AbortController;
  unsubscribe: () => void;
}

const defaultScheduler: CanvasWorkDeadlineScheduler = {
  schedule(delayMs, listener) {
    const timeout = setTimeout(listener, delayMs);
    return () => clearTimeout(timeout);
  },
};

const DEFAULT_CANVAS_WORK_TIMEOUT_MS = 15 * 60_000;
const DEFAULT_REPLAY_BUDGET = { maxEntries: 64, maxBytes: 4_000_000 } as const;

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
    left.scope.target.canvasTargetId === right.scope.target.canvasTargetId &&
    left.scope.rootRunId === right.scope.rootRunId
  );
}

function terminalFromState(
  invocationId: string,
  state: LiveDraftStateV1,
): SpecializedWorkTerminalResult | null {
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

function isSameCandidate(
  left: SpecializedWorkTerminalResult,
  right: SpecializedWorkTerminalResult | null,
): boolean {
  return (
    left.kind === 'candidate-ready' &&
    right?.kind === 'candidate-ready' &&
    left.invocationId === right.invocationId &&
    left.candidate.runId === right.candidate.runId &&
    left.candidate.candidateId === right.candidate.candidateId &&
    left.candidate.revision === right.candidate.revision &&
    left.candidate.revisionDigest === right.candidate.revisionDigest
  );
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
  const timeoutMs = dependencies.timeoutMs ?? DEFAULT_CANVAS_WORK_TIMEOUT_MS;
  const replay = dependencies.replay ?? DEFAULT_REPLAY_BUDGET;
  const completed = new Map<string, CompletedInvocation>();
  let pinnedCandidate: PinnedCandidateInvocation | null = null;
  let completedBytes = 0;
  let pinnedCandidateBytes = 0;
  let active: Invocation | null = null;

  const requestBytes = (request: SpecializedWorkExecutionRequest): number =>
    new TextEncoder().encode(JSON.stringify(request)).byteLength;
  const recordBytes = (
    request: SpecializedWorkExecutionRequest,
    result: SpecializedWorkTerminalResult,
  ): number =>
    requestBytes(request) +
    new TextEncoder().encode(JSON.stringify(result)).byteLength;
  const forget = (invocationId: string) => {
    const previous = completed.get(invocationId);
    if (previous === undefined) return;
    completedBytes -= recordBytes(previous.request, previous.result);
    completed.delete(invocationId);
  };
  const forgetPinnedCandidate = () => {
    const previous = pinnedCandidate;
    pinnedCandidate = null;
    pinnedCandidateBytes = 0;
    previous?.invalidation.abort('candidate-invalidated');
    previous?.unsubscribe();
  };
  const evictOrdinaryReplay = () => {
    while (
      completed.size + (pinnedCandidate === null ? 0 : 1) >
        replay.maxEntries ||
      completedBytes + pinnedCandidateBytes > replay.maxBytes
    ) {
      const oldestId = completed.keys().next().value;
      if (oldestId === undefined) break;
      forget(oldestId);
    }
  };
  const remember = (
    request: SpecializedWorkExecutionRequest,
    result: SpecializedWorkTerminalResult,
  ) => {
    forget(request.invocationId);
    completed.set(request.invocationId, { request, result });
    completedBytes += recordBytes(request, result);
    evictOrdinaryReplay();
  };
  const demotePinnedCandidate = () => {
    const previous = pinnedCandidate;
    if (previous === null) return;
    forgetPinnedCandidate();
    remember(previous.request, previous.result);
  };
  const pinCandidate = (
    request: SpecializedWorkExecutionRequest,
    result: CandidateReadyResult,
  ): AbortSignal => {
    if (pinnedCandidate !== null) {
      const previous = pinnedCandidate;
      forgetPinnedCandidate();
      if (previous.request.invocationId !== request.invocationId)
        remember(previous.request, previous.result);
    }
    forget(request.invocationId);
    const pinned: PinnedCandidateInvocation = {
      request,
      result,
      invalidation: new AbortController(),
      unsubscribe: () => undefined,
    };
    pinnedCandidate = pinned;
    pinnedCandidateBytes = recordBytes(request, result);
    const unsubscribe = dependencies.run.subscribe(() => {
      if (pinnedCandidate !== pinned) return;
      const current = terminalFromState(
        request.invocationId,
        dependencies.run.getState(),
      );
      if (isSameCandidate(result, current)) return;
      demotePinnedCandidate();
    });
    pinned.unsubscribe = unsubscribe;
    if (pinnedCandidate !== pinned) unsubscribe();
    evictOrdinaryReplay();
    return pinned.invalidation.signal;
  };

  const finish = (result: SpecializedWorkTerminalResult): boolean => {
    if (active?.request.invocationId !== result.invocationId) return false;
    const invocation = active;
    active = null;
    invocation.unsubscribe();
    invocation.stopListeningSignal();
    invocation.cancelDeadline();
    remember(invocation.request, result);
    invocation.resolve(result);
    return true;
  };

  const finishPinnedCandidate = (
    result: CandidateReadyResult,
  ): AbortSignal | null => {
    if (active?.request.invocationId !== result.invocationId) return null;
    const invocation = active;
    active = null;
    invocation.unsubscribe();
    invocation.stopListeningSignal();
    invocation.cancelDeadline();
    const invalidation = pinCandidate(invocation.request, result);
    invocation.resolve(result);
    return invalidation;
  };

  const publishCandidate = (result: SpecializedWorkTerminalResult): boolean => {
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

  const settle = (result: SpecializedWorkTerminalResult): boolean =>
    result.kind === 'candidate-ready'
      ? publishCandidate(result)
      : finish(result);

  const terminate = (
    invocationId: string,
    terminal: SpecializedWorkForcedTerminal,
  ): boolean => {
    if (active?.request.invocationId !== invocationId) {
      const isPinned = pinnedCandidate?.request.invocationId === invocationId;
      const prior = isPinned ? pinnedCandidate : completed.get(invocationId);
      if (prior?.result.kind !== 'candidate-ready') return false;
      const current = terminalFromState(invocationId, dependencies.run.getState());
      if (isPinned) forgetPinnedCandidate();
      else forget(invocationId);
      if (isPinned && active === null && isSameCandidate(prior.result, current))
        dependencies.run.cancel();
      return true;
    }
    const didSettle = finish({ kind: terminal, invocationId });
    if (didSettle) dependencies.run.cancel();
    return didSettle;
  };

  return {
    invoke(request, signal) {
      const prior =
        pinnedCandidate?.request.invocationId === request.invocationId
          ? pinnedCandidate
          : completed.get(request.invocationId);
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
        remember(request, failed);
        return Promise.resolve(failed);
      }

      let resolve!: (result: SpecializedWorkTerminalResult) => void;
      const result = new Promise<SpecializedWorkTerminalResult>((next) => {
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
        const terminal: SpecializedWorkForcedTerminal =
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
        const terminal: SpecializedWorkForcedTerminal =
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
      if (pinnedCandidate?.request.invocationId === invocationId) {
        const current = terminalFromState(
          invocationId,
          dependencies.run.getState(),
        );
        if (
          active === null &&
          dependencies.ownsTarget(pinnedCandidate.request.scope) &&
          isSameCandidate(pinnedCandidate.result, current)
        ) {
          return pinnedCandidate.invalidation.signal;
        }
        demotePinnedCandidate();
        return null;
      }
      const invocation = active;
      if (
        invocation?.request.invocationId !== invocationId ||
        invocation.published?.kind !== 'candidate-ready'
      ) {
        return null;
      }
      const current = terminalFromState(
        invocationId,
        dependencies.run.getState(),
      );
      if (
        !dependencies.ownsTarget(invocation.request.scope) ||
        !isSameCandidate(invocation.published, current)
      ) {
        terminate(invocationId, 'disconnected');
        return null;
      }
      if (
        replay.maxEntries < 1 ||
        recordBytes(invocation.request, invocation.published) > replay.maxBytes
      ) {
        terminate(invocationId, 'disconnected');
        return null;
      }
      return finishPinnedCandidate(invocation.published);
    },
    ownsInvocation: (invocationId) =>
      active?.request.invocationId === invocationId,
    terminate,
    dispose() {
      if (active !== null)
        terminate(active.request.invocationId, 'disconnected');
      if (pinnedCandidate !== null)
        terminate(pinnedCandidate.request.invocationId, 'disconnected');
      completed.clear();
      completedBytes = 0;
      forgetPinnedCandidate();
    },
  };
}
