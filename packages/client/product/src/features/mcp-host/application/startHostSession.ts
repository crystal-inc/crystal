import {
  mcpHostBindingSchema,
  localMcpHostAuthorizationSchema,
  type McpHostBinding,
  type LocalMcpHostScope,
  type LocalMcpHostAuthorization,
  mcpHostGrantSchema,
} from '@repo/api-contracts/mcp-host/authority';
import {
  isJsonObject,
  parseHostCommand,
  MCP_HOST_MAX_BODY_BYTES,
  toolError,
  toolFailure,
  type McpExecutionPort,
} from '@repo/api-contracts/mcp-host/relay';
import type { BrowserAuthSession } from '../../auth/authSession';
import { createAuthorizedFetch } from '../../auth/authorizedFetch';
import { beginAgentWork } from '@/shared/agent-work/agentWork';

/** A running host session: calling it closes it. */
export type HostSession = (() => void) & {
  /**
   * The tools the host offers changed without it reconnecting (a file opened or closed):
   * the relay tells connected agents to list them again.
   */
  toolsChanged(): void;
};

/** Owns the transport, never the native document or the model's reasoning. */
export function startHostSession(options: {
  relayOrigin: string;
  resolveRelayOrigin?(): Promise<string>;
  authorization:
    | { kind: 'hosted'; apiOrigin: string }
    | {
        kind: 'local';
        scope: LocalMcpHostScope;
        authorize(
          binding: McpHostBinding,
          scope: LocalMcpHostScope,
          expiresAt: number,
        ): Promise<LocalMcpHostAuthorization>;
      };
  session: BrowserAuthSession;
  execution: McpExecutionPort;
  surface?: 'app' | 'plugin';
  onStatus?(phase: string, detail?: string): void;
}) {
  const initial = options.session.getSnapshot();
  if (initial.status !== 'authenticated')
    throw new Error('Sign in before connecting Crystal to MCP.');
  const actor = initial.principal;
  const controller = new AbortController();
  const running = new Map<
    string,
    { connectionId: string; controller: AbortController }
  >();
  const callers = new Set<string>();
  let hostToken: string | undefined;
  let relayOrigin = options.relayOrigin;
  const hostId = crypto.randomUUID();
  let closed = false;
  const active = () => {
    const snapshot = options.session.getSnapshot();
    return (
      !closed &&
      snapshot.status === 'authenticated' &&
      snapshot.principal.userId === actor.userId &&
      snapshot.principal.sessionId === actor.sessionId &&
      (options.authorization.kind !== 'local' ||
        snapshot.expiresAt > Date.now())
    );
  };
  const backend =
    options.authorization.kind === 'hosted'
      ? createAuthorizedFetch(options.session, {
          beforeSend() {
            if (!active()) throw new Error('Crystal MCP account changed.');
          },
        })
      : undefined;
  const relay = (path: string, init: RequestInit = {}) =>
    fetch(new URL(path, relayOrigin), {
      ...init,
      signal: controller.signal,
      credentials: 'omit',
      headers: {
        ...(hostToken ? { Authorization: 'Bearer ' + hostToken } : {}),
        ...init.headers,
      },
    });
  async function register(renew = false) {
    if (!renew) {
      const discovered = await options.resolveRelayOrigin?.();
      if (!active()) throw new Error('Crystal MCP account changed.');
      if (discovered) relayOrigin = discovered;
      // Host tokens belong to a registration on a particular relay lifetime.
      hostToken = undefined;
    }
    options.onStatus?.('challenge');
    const challenge = await relay('/host/challenge');
    if (!challenge.ok) throw new Error('Crystal MCP relay is unavailable.');
    const value: unknown = await challenge.json();
    if (!isJsonObject(value))
      throw new Error('Invalid Crystal MCP relay challenge.');
    const binding = mcpHostBindingSchema.parse({ ...value, hostId });
    if (binding.relayOrigin !== relayOrigin)
      throw new Error('Crystal MCP relay origin mismatch.');
    options.onStatus?.('authorize');
    let authority:
      { grant: string } | { authorization: LocalMcpHostAuthorization };
    if (options.authorization.kind === 'local') {
      if (!active()) throw new Error('Crystal MCP account changed.');
      const current = options.session.getSnapshot();
      if (current.status !== 'authenticated' || current.expiresAt <= Date.now())
        throw new Error('Crystal MCP authentication expired.');
      const { scope } = options.authorization;
      if (scope.userId !== actor.userId || scope.sessionId !== actor.sessionId)
        throw new Error('Crystal MCP account changed.');
      const expiresAt = Math.min(current.expiresAt, Date.now() + 120_000);
      const authorization = localMcpHostAuthorizationSchema.parse(
        await options.authorization.authorize(binding, scope, expiresAt),
      );
      if (!active()) throw new Error('Crystal MCP account changed.');
      const latest = options.session.getSnapshot();
      if (
        latest.status !== 'authenticated' ||
        latest.expiresAt <= Date.now() ||
        authorization.claims.expiresAt >
          Math.min(latest.expiresAt, expiresAt) ||
        authorization.claims.expiresAt <= Date.now() ||
        JSON.stringify(authorization.claims.binding) !==
          JSON.stringify(binding) ||
        authorization.claims.scope.userId !== scope.userId ||
        authorization.claims.scope.sessionId !== scope.sessionId ||
        authorization.claims.scope.libraryId !== scope.libraryId
      )
        throw new Error('Invalid Crystal MCP local authorization.');
      authority = { authorization };
    } else {
      const issued = await backend!(
        new URL('/rpc/mcp/host-grants', options.authorization.apiOrigin),
        {
          method: 'POST',
          signal: controller.signal,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(binding),
        },
      );
      if (!issued.ok)
        throw new Error('Crystal MCP host authorization is unavailable.');
      const grant = mcpHostGrantSchema.parse(await issued.json());
      if (!active()) throw new Error('Crystal MCP account changed.');
      authority = { grant: grant.token };
    }
    options.onStatus?.('register');
    const response = await relay(renew ? '/host/renew' : '/host/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(
        renew
          ? authority
          : { hostId, surface: options.surface ?? 'app', ...authority },
      ),
    });
    if (!response.ok)
      throw new Error('Crystal MCP relay did not accept the host.');
    const registered: unknown = await response.json();
    if (
      !isJsonObject(registered) ||
      (!renew && typeof registered.hostToken !== 'string') ||
      typeof registered.expiresAt !== 'number'
    )
      throw new Error('Invalid Crystal MCP host registration.');
    if (!renew && typeof registered.hostToken === 'string')
      hostToken = registered.hostToken;
    options.onStatus?.('connected');
    return 'authorization' in authority
      ? Math.min(registered.expiresAt, authority.authorization.claims.expiresAt)
      : registered.expiresAt;
  }
  async function execute(
    command: Extract<ReturnType<typeof parseHostCommand>, { kind: 'call' }>,
  ) {
    const call = new AbortController();
    // Past its deadline or cancelled, no agent waits for it, even if it never settles.
    const endWork = beginAgentWork();
    call.signal.addEventListener('abort', endWork, { once: true });
    callers.add(command.connectionId);
    running.set(command.callId, {
      connectionId: command.connectionId,
      controller: call,
    });
    const timeout = setTimeout(
      () => call.abort(),
      Math.max(0, command.deadline - Date.now()),
    );
    try {
      let result;
      try {
        result = active()
          ? await options.execution.execute(command.name, command.input, {
              connectionId: command.connectionId,
              signal: AbortSignal.any([controller.signal, call.signal]),
            })
          : toolError('Crystal MCP account changed.');
      } catch (error) {
        result = toolFailure(error);
      }
      if (closed) return;
      let body = JSON.stringify({ callId: command.callId, result });
      if (new TextEncoder().encode(body).byteLength > MCP_HOST_MAX_BODY_BYTES) {
        body = JSON.stringify({
          callId: command.callId,
          result: toolError(
            'The result exceeded the MCP transport byte limit. Inspect the document before repeating a write.',
          ),
        });
      }
      const response = await relay('/host/results', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      });
      await response.body?.cancel();
    } finally {
      clearTimeout(timeout);
      running.delete(command.callId);
      endWork();
    }
  }
  async function releaseConnection(connectionId: string) {
    for (const call of running.values())
      if (call.connectionId === connectionId) call.controller.abort();
    await options.execution.releaseConnection?.(connectionId);
    callers.delete(connectionId);
  }
  async function releaseOwnedConnections() {
    for (const call of running.values()) call.controller.abort();
    const owned = [...callers];
    callers.clear();
    const results = await Promise.allSettled(
      owned.map(async (id) => {
        await options.execution.releaseConnection?.(id);
      }),
    );
    if (results.some((result) => result.status === 'rejected'))
      options.onStatus?.('cleanup-failed', 'Host working cleanup failed.');
  }
  async function loop() {
    let delay = 250;
    while (active()) {
      try {
        let expiresAt = await register();
        delay = 250;
        while (active() && Date.now() < expiresAt) {
          // Renew ahead of the relay's 25s poll and bounded backend verification.
          if (Date.now() >= expiresAt - 40_000)
            expiresAt = await register(true);
          const response = await relay('/host/poll');
          if (response.status === 204) continue;
          if (!response.ok) throw new Error('Crystal MCP relay disconnected.');
          const command = parseHostCommand(await response.json());
          if (command.kind === 'cancel')
            running.get(command.callId)?.controller.abort();
          else if (command.kind === 'release-connection')
            await releaseConnection(command.connectionId);
          else void execute(command).catch(() => undefined);
        }
      } catch (error) {
        options.onStatus?.(
          'retry',
          error instanceof Error ? error.message : 'Host connection failed',
        );
        if (!active()) break;
        await new Promise<void>((resolve) => {
          const timeout = setTimeout(done, delay);
          function done() {
            clearTimeout(timeout);
            controller.signal.removeEventListener('abort', done);
            resolve();
          }
          controller.signal.addEventListener('abort', done, { once: true });
          if (controller.signal.aborted) done();
        });
        delay = Math.min(delay * 2, 5000);
      } finally {
        await releaseOwnedConnections();
      }
    }
  }
  const unsubscribe = options.session.subscribe(() => {
    if (!active()) close();
  });
  function close() {
    if (closed) return;
    closed = true;
    unsubscribe();
    options.onStatus?.('closed');
    controller.abort();
    for (const call of running.values()) call.controller.abort();
    void releaseOwnedConnections();
    if (hostToken)
      void fetch(new URL('/host/disconnect', relayOrigin), {
        method: 'POST',
        credentials: 'omit',
        headers: { Authorization: 'Bearer ' + hostToken },
      })
        .then((response) => response.body?.cancel())
        .catch(() => undefined);
  }
  function toolsChanged() {
    // Before registration the relay announces the tools when the host registers.
    if (closed || !hostToken) return;
    void relay('/host/tools-changed', { method: 'POST' })
      .then((response) => response.body?.cancel())
      .catch(() => undefined);
  }
  void loop();
  return Object.assign(close, { toolsChanged }) as HostSession;
}
