import type {
  CanvasWorkExecutorEvent,
  CanvasWorkExecutionRequest,
  CanvasWorkForcedTerminal,
  CanvasWorkScopeOpenedEvent,
  CanvasWorkTerminalResult,
} from '@repo/api-contracts/canvas-work';
import { apiClient } from '@/shared/api/client';

export interface CanvasWorkExecutor {
  execute(
    request: CanvasWorkExecutionRequest,
    signal?: AbortSignal,
  ): Promise<CanvasWorkTerminalResult>;
  acknowledge(invocationId: string): boolean;
  terminate(invocationId: string, terminal: CanvasWorkForcedTerminal): boolean;
}

export interface CanvasWorkClientTransport {
  observe(
    capability: string,
    signal: AbortSignal,
  ): Promise<AsyncIterable<CanvasWorkExecutorEvent>>;
  settle(
    capability: string,
    result: CanvasWorkTerminalResult,
    signal: AbortSignal,
  ): Promise<boolean>;
}

const apiCanvasWorkTransport: CanvasWorkClientTransport = {
  observe: (capability, signal) =>
    apiClient.canvasWork.observe({ capability }, { signal }),
  settle: (capability, result, signal) =>
    apiClient.canvasWork.settle({ capability, result }, { signal }),
};

function waitToReconcile(
  connection: AbortSignal,
  invocation: AbortSignal,
): Promise<void> {
  return new Promise((resolve) => {
    const timeout = setTimeout(done, 100);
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

async function reconcileSettlement(
  transport: CanvasWorkClientTransport,
  capability: string,
  result: CanvasWorkTerminalResult,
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

/** Connect one server-issued scope to the client-owned canvas executor. */
export async function runCanvasWorkClient(
  opened: CanvasWorkScopeOpenedEvent,
  executor: CanvasWorkExecutor,
  signal: AbortSignal,
  transport: CanvasWorkClientTransport = apiCanvasWorkTransport,
): Promise<void> {
  const connection = new AbortController();
  const disconnect = () => connection.abort(signal.reason);
  if (signal.aborted) disconnect();
  else signal.addEventListener('abort', disconnect, { once: true });
  const inFlight = new Map<
    string,
    Readonly<{ task: Promise<void>; reconciliation: AbortController }>
  >();
  const tasks = new Set<Promise<void>>();
  let taskFailure: unknown;
  const stream = await transport.observe(
    opened.capability,
    connection.signal,
  );
  try {
    try {
      for await (const event of stream) {
        if (event.kind === 'terminate') {
          inFlight.get(event.invocationId)?.reconciliation.abort(
            event.terminal,
          );
          executor.terminate(event.invocationId, event.terminal);
          continue;
        }
        const { request } = event;
        if (inFlight.has(request.invocationId)) continue;
        const reconciliation = new AbortController();
        const task = (async () => {
          const result = await executor.execute(
            request,
            connection.signal,
          ).catch(
            (): CanvasWorkTerminalResult => ({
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
              if (acknowledged === true)
                executor.acknowledge(request.invocationId);
              else if (acknowledged === false)
                executor.terminate(request.invocationId, 'disconnected');
            }
          } catch (error) {
            executor.terminate(request.invocationId, 'disconnected');
            throw error;
          }
        })().finally(() => inFlight.delete(request.invocationId));
        inFlight.set(request.invocationId, { task, reconciliation });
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
    if (!connection.signal.aborted) connection.abort('disconnected');
    for (const [invocationId, active] of inFlight) {
      active.reconciliation.abort('disconnected');
      executor.terminate(invocationId, 'disconnected');
    }
    await Promise.allSettled(tasks);
  }
}
