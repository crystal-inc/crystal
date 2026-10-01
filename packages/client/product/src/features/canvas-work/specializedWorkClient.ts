import type {
  SpecializedWorkExecutorCapability,
  SpecializedWorkExecutorEvent,
  SpecializedWorkExecutionRequest,
  SpecializedWorkForcedTerminal,
  SpecializedWorkScopeOpenedEvent,
  SpecializedWorkTerminalResult,
} from '@repo/api-contracts/specialized-work';
import { devTrace } from '@repo/shared';
import { apiClient } from '@/shared/api/client';

export interface SpecializedWorkExecutor {
  execute(
    request: SpecializedWorkExecutionRequest,
    signal?: AbortSignal,
  ): Promise<SpecializedWorkTerminalResult>;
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
};

const SETTLEMENT_RETRY_DELAY_MS = 100;

/**
 * Every failure this client retries or converts is recorded, so a connection
 * that keeps failing is visible in the devtools trace instead of vanishing. A
 * failure it cannot recover from rejects `runSpecializedWorkClient`, and its
 * caller tells the user.
 */
function traceProblem(
  stage: 'execute' | 'observe' | 'settle',
  error: unknown,
  invocationId?: string,
): void {
  devTrace('design-agent.canvas-work-problem', () => ({
    stage,
    invocationId: invocationId ?? null,
    error: error instanceof Error ? error.name : typeof error,
    code:
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof error.code === 'string'
        ? error.code
        : null,
  }));
}

function forcedTerminalFor(reason: unknown): SpecializedWorkForcedTerminal {
  return reason === 'failed' ||
    reason === 'cancelled' ||
    reason === 'timed-out' ||
    reason === 'disconnected'
    ? reason
    : 'disconnected';
}

function waitToRetry(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timeout = setTimeout(done, SETTLEMENT_RETRY_DELAY_MS);
    function done() {
      clearTimeout(timeout);
      signal.removeEventListener('abort', done);
      resolve();
    }
    if (signal.aborted) done();
    else signal.addEventListener('abort', done, { once: true });
  });
}

async function settleWithRetry(
  transport: SpecializedWorkClientTransport,
  capability: SpecializedWorkExecutorCapability,
  result: SpecializedWorkTerminalResult,
  connection: AbortSignal,
): Promise<boolean | null> {
  let lastError: Readonly<{ value: unknown }> | null = null;
  while (!connection.aborted) {
    try {
      return await transport.settle(capability, result, connection);
    } catch (error) {
      traceProblem('settle', error, result.invocationId);
      lastError = { value: error };
      await waitToRetry(connection);
    }
  }
  if (lastError !== null) throw lastError.value;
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
  const endLifetime = () =>
    connection.abort(options.lifetime?.reason ?? 'executor-disposed');
  if (signal.aborted) disconnect();
  else signal.addEventListener('abort', disconnect, { once: true });
  if (options.lifetime?.aborted) endLifetime();
  else options.lifetime?.addEventListener('abort', endLifetime, { once: true });

  const inFlight = new Map<string, Promise<void>>();
  const taskFailure: {
    current: Readonly<{ value: unknown }> | null;
  } = { current: null };
  let scopeRevoked = false;
  try {
    while (!connection.signal.aborted) {
      try {
        const stream = await transport.observe(
          opened.capability,
          connection.signal,
        );
        for await (const event of stream) {
          if (event.kind === 'terminate') {
            executor.terminate(event.invocationId, event.terminal);
            continue;
          }
          const { request } = event;
          if (inFlight.has(request.invocationId)) continue;
          const task = executor
            .execute(request, connection.signal)
            .catch((error: unknown): SpecializedWorkTerminalResult => {
              traceProblem('execute', error, request.invocationId);
              return { kind: 'failed', invocationId: request.invocationId };
            })
            .then(async (result) => {
              const accepted = await settleWithRetry(
                transport,
                opened.capability,
                result,
                connection.signal,
              );
              if (accepted === false) {
                executor.terminate(request.invocationId, 'disconnected');
              }
            })
            .finally(() => inFlight.delete(request.invocationId));
          inFlight.set(request.invocationId, task);
          void task.catch((error: unknown) => {
            taskFailure.current ??= { value: error };
            if (!connection.signal.aborted) connection.abort(error);
          });
        }
        // A clean HTTP EOF can be a transport detach while the scope still
        // owns active work. Reconnect to receive replay and later controls.
        await waitToRetry(connection.signal);
      } catch (error) {
        if (connection.signal.aborted) break;
        const code =
          typeof error === 'object' && error !== null && 'code' in error
            ? error.code
            : null;
        traceProblem('observe', error);
        if (
          code === 'CANVAS_WORK_ACCESS_DENIED' ||
          code === 'UNAUTHORIZED' ||
          code === 'FORBIDDEN'
        ) {
          scopeRevoked = true;
          connection.abort('disconnected');
          break;
        }
        await waitToRetry(connection.signal);
      }
    }
  } finally {
    if (connection.signal.aborted) {
      const terminal = forcedTerminalFor(connection.signal.reason);
      for (const invocationId of inFlight.keys()) {
        executor.terminate(invocationId, terminal);
      }
    }
    await Promise.allSettled(inFlight.values());
    signal.removeEventListener('abort', disconnect);
    options.lifetime?.removeEventListener('abort', endLifetime);
    if (!connection.signal.aborted) connection.abort('disconnected');
  }
  // Revocation also aborts an outstanding settlement request; that expected
  // detach must not turn a normally closed scope into a client failure.
  if (taskFailure.current !== null && !scopeRevoked)
    throw taskFailure.current.value;
}
