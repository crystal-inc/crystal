import type {
  SpecializedWorkExecutorCapability,
  SpecializedWorkExecutorEvent,
  SpecializedWorkExecutionRequest,
  SpecializedWorkForcedTerminal,
  SpecializedWorkScopeOpenedEvent,
  SpecializedWorkSettlementStatus,
  SpecializedWorkTerminalResult,
} from '@repo/api-contracts/specialized-work';
import { apiClient } from '@/shared/api/client';

export interface SpecializedWorkExecutor {
  execute(
    request: SpecializedWorkExecutionRequest,
    signal?: AbortSignal,
  ): Promise<SpecializedWorkTerminalResult>;
  acknowledge(invocationId: string): boolean;
  terminate(
    invocationId: string,
    terminal: SpecializedWorkForcedTerminal,
  ): boolean;
}

export interface SpecializedWorkClientTransport {
  observe(
    capability: SpecializedWorkExecutorCapability,
    signal: AbortSignal,
  ): Promise<AsyncIterable<SpecializedWorkExecutorEvent>>;
  settle(
    capability: SpecializedWorkExecutorCapability,
    result: SpecializedWorkTerminalResult,
    signal: AbortSignal,
  ): Promise<boolean>;
  acknowledge(
    capability: SpecializedWorkExecutorCapability,
    invocationId: string,
    signal: AbortSignal,
  ): Promise<boolean>;
  status(
    capability: SpecializedWorkExecutorCapability,
    invocationId: string,
    signal: AbortSignal,
  ): Promise<SpecializedWorkSettlementStatus>;
}

export interface SpecializedWorkClientOptions {
  readonly transport?: SpecializedWorkClientTransport;
  readonly lifetime?: AbortSignal;
}

const apiSpecializedWorkTransport: SpecializedWorkClientTransport = {
  observe: (capability, signal) =>
    apiClient.specializedWork.observe({ capability }, { signal }),
  settle: (capability, result, signal) =>
    apiClient.specializedWork.settle({ capability, result }, { signal }),
  acknowledge: (capability, invocationId, signal) =>
    apiClient.specializedWork.acknowledge(
      { capability, invocationId },
      { signal },
    ),
  status: (capability, invocationId, signal) =>
    apiClient.specializedWork.status({ capability, invocationId }, { signal }),
};

const RECONCILIATION_RETRY_DELAY_MS = 100;
const RECONCILIATION_ATTEMPT_TIMEOUT_MS = 1_000;
const MAX_ACKNOWLEDGEMENT_ATTEMPTS = 64;
const MAX_SETTLEMENT_STATUS_ATTEMPTS = 8;

function waitToReconcile(
  connection: AbortSignal,
  invocation: AbortSignal,
): Promise<void> {
  return new Promise((resolve) => {
    const timeout = setTimeout(done, RECONCILIATION_RETRY_DELAY_MS);
    function done() {
      clearTimeout(timeout);
      connection.removeEventListener('abort', done);
      invocation.removeEventListener('abort', done);
      resolve();
    }
    connection.addEventListener('abort', done, { once: true });
    invocation.addEventListener('abort', done, { once: true });
  });
}

function waitForInvocationRetry(invocation: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timeout = setTimeout(done, RECONCILIATION_RETRY_DELAY_MS);
    function done() {
      clearTimeout(timeout);
      invocation.removeEventListener('abort', done);
      resolve();
    }
    invocation.addEventListener('abort', done, { once: true });
  });
}

async function runTimedInvocationAttempt<Result>(
  invocation: AbortSignal,
  timeoutReason: string,
  attempt: (signal: AbortSignal) => Promise<Result>,
): Promise<Result> {
  const controller = new AbortController();
  const abortAttempt = () => controller.abort(invocation.reason);
  const timeout = setTimeout(
    () => controller.abort(timeoutReason),
    RECONCILIATION_ATTEMPT_TIMEOUT_MS,
  );
  invocation.addEventListener('abort', abortAttempt, { once: true });
  if (invocation.aborted) abortAttempt();
  try {
    return await attempt(controller.signal);
  } finally {
    clearTimeout(timeout);
    invocation.removeEventListener('abort', abortAttempt);
  }
}

async function reconcileSettlement(
  transport: SpecializedWorkClientTransport,
  capability: SpecializedWorkExecutorCapability,
  result: SpecializedWorkTerminalResult,
  connection: AbortSignal,
  invocation: AbortSignal,
): Promise<boolean | null> {
  let lastError: unknown;
  while (!invocation.aborted) {
    if (connection.aborted) {
      if (lastError !== undefined) throw lastError;
      return null;
    }
    const attempt = new AbortController();
    const abortAttempt = () =>
      attempt.abort(invocation.aborted ? invocation.reason : connection.reason);
    connection.addEventListener('abort', abortAttempt, { once: true });
    invocation.addEventListener('abort', abortAttempt, { once: true });
    if (connection.aborted || invocation.aborted) abortAttempt();
    try {
      return await transport.settle(capability, result, attempt.signal);
    } catch (error) {
      lastError = error;
      await waitToReconcile(connection, invocation);
    } finally {
      connection.removeEventListener('abort', abortAttempt);
      invocation.removeEventListener('abort', abortAttempt);
    }
  }
  return null;
}

async function reconcileAcknowledgement(
  transport: SpecializedWorkClientTransport,
  capability: SpecializedWorkExecutorCapability,
  invocationId: string,
  connection: AbortController,
  invocation: AbortSignal,
): Promise<boolean | null> {
  let connectedAttempts = 0;
  while (!invocation.aborted && !connection.signal.aborted) {
    if (connectedAttempts >= MAX_ACKNOWLEDGEMENT_ATTEMPTS) {
      connection.abort('acknowledgement-reconciliation-required');
      break;
    }
    connectedAttempts += 1;
    try {
      return await runTimedInvocationAttempt(
        invocation,
        'acknowledgement-attempt-timed-out',
        (signal) => transport.acknowledge(capability, invocationId, signal),
      );
    } catch {
      await waitForInvocationRetry(invocation);
    }
  }

  let statusAttempts = 0;
  while (
    !invocation.aborted &&
    statusAttempts < MAX_SETTLEMENT_STATUS_ATTEMPTS
  ) {
    statusAttempts += 1;
    try {
      const status = await runTimedInvocationAttempt(
        invocation,
        'settlement-status-attempt-timed-out',
        (signal) => transport.status(capability, invocationId, signal),
      );
      if (status === 'accepted') return true;
      if (status === 'rejected') return false;
      if (status === 'unknown') return null;
    } catch {
      // A lost read response is uncertainty, never proof that acceptance lost.
    }
    await waitForInvocationRetry(invocation);
  }
  return null;
}

/** Connect one server-issued scope to the client-owned canvas executor. */
export async function runSpecializedWorkClient(
  opened: SpecializedWorkScopeOpenedEvent,
  executor: SpecializedWorkExecutor,
  signal: AbortSignal,
  options: SpecializedWorkClientOptions = {},
): Promise<void> {
  const transport = options.transport ?? apiSpecializedWorkTransport;
  const connection = new AbortController();
  const disconnect = () => connection.abort(signal.reason);
  if (signal.aborted) disconnect();
  else signal.addEventListener('abort', disconnect, { once: true });
  const inFlight = new Map<
    string,
    Readonly<{
      task: Promise<void>;
      reconciliation: AbortController;
      previewCommitted: () => boolean;
    }>
  >();
  const tasks = new Set<Promise<void>>();
  let taskFailure: unknown;
  const endLifetime = () => {
    if (!connection.signal.aborted)
      connection.abort(options.lifetime?.reason ?? 'executor-disposed');
    for (const [invocationId, active] of inFlight) {
      active.reconciliation.abort(
        options.lifetime?.reason ?? 'executor-disposed',
      );
      executor.terminate(invocationId, 'disconnected');
    }
  };
  if (options.lifetime?.aborted) endLifetime();
  else options.lifetime?.addEventListener('abort', endLifetime, { once: true });
  try {
    const stream = await transport.observe(
      opened.capability,
      connection.signal,
    );
    try {
      for await (const event of stream) {
        if (event.kind === 'terminate') {
          inFlight
            .get(event.invocationId)
            ?.reconciliation.abort(event.terminal);
          executor.terminate(event.invocationId, event.terminal);
          continue;
        }
        const { request } = event;
        if (inFlight.has(request.invocationId)) continue;
        const reconciliation = new AbortController();
        let previewCommitted = false;
        const task = (async () => {
          const result = await executor
            .execute(request, connection.signal)
            .catch(
              (): SpecializedWorkTerminalResult => ({
                kind: 'failed',
                invocationId: request.invocationId,
              }),
            );
          try {
            const acknowledged = await reconcileSettlement(
              transport,
              opened.capability,
              result,
              connection.signal,
              reconciliation.signal,
            );
            if (result.kind === 'candidate-ready') {
              if (acknowledged === true) {
                previewCommitted = executor.acknowledge(request.invocationId);
                if (!previewCommitted) {
                  executor.terminate(request.invocationId, 'disconnected');
                  if (!connection.signal.aborted)
                    connection.abort('disconnected');
                  return;
                }
                const committed = await reconcileAcknowledgement(
                  transport,
                  opened.capability,
                  request.invocationId,
                  connection,
                  reconciliation.signal,
                );
                if (committed === false || options.lifetime?.aborted) {
                  executor.terminate(request.invocationId, 'disconnected');
                  if (!connection.signal.aborted)
                    connection.abort('disconnected');
                }
              } else if (acknowledged === false) {
                executor.terminate(request.invocationId, 'disconnected');
              }
            }
          } catch (error) {
            executor.terminate(request.invocationId, 'disconnected');
            throw error;
          }
        })().finally(() => inFlight.delete(request.invocationId));
        inFlight.set(request.invocationId, {
          task,
          reconciliation,
          previewCommitted: () => previewCommitted,
        });
        tasks.add(task);
        void task.catch((error: unknown) => {
          taskFailure ??= error;
          if (!connection.signal.aborted) connection.abort(error);
        });
      }
    } catch (error) {
      if (taskFailure === undefined) throw error;
    }
    const outcomes = await Promise.allSettled(tasks);
    const rejected = outcomes.find(
      (outcome): outcome is PromiseRejectedResult =>
        outcome.status === 'rejected',
    );
    if (rejected) throw rejected.reason;
  } finally {
    signal.removeEventListener('abort', disconnect);
    options.lifetime?.removeEventListener('abort', endLifetime);
    if (!connection.signal.aborted) connection.abort('disconnected');
    for (const [invocationId, active] of inFlight) {
      if (active.previewCommitted()) continue;
      active.reconciliation.abort('disconnected');
      executor.terminate(invocationId, 'disconnected');
    }
    await Promise.allSettled(tasks);
  }
}
