import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createCacheScope } from '@repo/shared';
import {
  isJsonObject,
  MCP_HOST_MAX_BODY_BYTES,
  McpToolError,
  parseHostResult,
  type HostCommand,
  type McpExecutionPort,
  type McpToolResult,
} from '@repo/api-contracts/mcp-host/relay';
import {
  localMcpHostAuthorizationSchema,
  type McpHostBinding,
  type VerifiedMcpHost,
  type LocalMcpHostAuthorization,
  type LocalMcpHostScope,
} from '@repo/api-contracts/mcp-host/authority';
import { HostAccessError } from './access.js';
import { HOST_CALL_MS } from './callBudget.js';
import { verifyLocalHostAuthorization } from './localHostAuthorization.js';

const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');
const MAX_BODY_BYTES = MCP_HOST_MAX_BODY_BYTES;
const POLL_MS = 25_000;
/**
 * How long a host whose poll its client cut off may take to poll again. An
 * editor polls again as soon as an answer arrives; a view that reloaded or
 * closed without reaching /host/disconnect never does.
 */
const ABANDONED_POLL_MS = 10_000;
const NO_HOST = 'No signed-in Crystal is connected. Open Crystal and sign in.';
type Pending = {
  readonly connectionId: string;
  cancel(error: Error): void;
  resolve(result: McpToolResult): void;
  reject(error: Error): void;
};
type Authority =
  | { kind: 'hosted'; grant: string }
  | { kind: 'local'; authorization: LocalMcpHostAuthorization };
type Principal = { userId: string; sessionId: string; expiresAt: number } & (
  | { kind: 'hosted'; sessionGeneration: number }
  | { kind: 'local'; localScope: LocalMcpHostScope }
);
function samePrincipal(left: Principal, right: Principal): boolean {
  return (
    left.userId === right.userId &&
    left.sessionId === right.sessionId &&
    left.kind === right.kind &&
    (left.kind === 'hosted'
      ? right.kind === 'hosted'
      : right.kind === 'local' &&
        left.localScope.libraryId === right.localScope.libraryId)
  );
}
type Host = {
  hostId: string;
  surface: 'app' | 'plugin';
  authority: Authority;
  key: string;
  principal: Principal;
  scope: ReturnType<typeof createCacheScope>;
  queue: HostCommand[];
  pending: Map<string, Pending>;
  poll?: {
    deliver(command: HostCommand | null): void;
    reject(error: Error): void;
  };
  /** Set while the client has cut its last poll off and has not polled again. */
  abandoned?: ReturnType<typeof setTimeout>;
};
type Caller = {
  principal?: Principal;
  readonly served: Set<Host>;
};
function json(response: ServerResponse, status: number, value: unknown) {
  response
    .writeHead(status, {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    })
    .end(JSON.stringify(value));
}
async function body(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    const next = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += next.length;
    if (bytes > MAX_BODY_BYTES)
      throw new HostAccessError('Host request exceeded the byte limit.', 413);
    chunks.push(next);
  }
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!isJsonObject(value)) throw new Error();
    return value;
  } catch {
    throw new HostAccessError('Invalid host JSON.', 400);
  }
}
export function createHostBridge(options: {
  origin(): string;
  localCredential?: string;
  trace?(event: string, hostCount: number, detail?: string): void;
  /**
   * What MCP sessions can call may have changed: an editor connected, or a connected one
   * says its tools changed (a file opened or closed under the same host).
   */
  onToolsChanged?(): void;
  allowedOrigins?(): readonly string[];
  verify(
    token: string,
    binding: McpHostBinding,
    signal?: AbortSignal,
  ): Promise<VerifiedMcpHost>;
}) {
  const scope = createCacheScope();
  const hosts = scope.map<string, Host>();
  const callers = scope.map<string, Caller>();
  const relayId = randomUUID();
  function binding(hostId: string): McpHostBinding {
    return { relayId, hostId, relayOrigin: options.origin() };
  }
  async function verify(
    authority: Authority,
    expectedBinding: McpHostBinding,
    signal?: AbortSignal,
  ): Promise<Principal> {
    if (authority.kind === 'local') {
      const claims = verifyLocalHostAuthorization(
        options.localCredential ?? '',
        authority.authorization,
        expectedBinding,
        Date.now(),
      );
      return {
        kind: 'local',
        userId: claims.scope.userId,
        sessionId: claims.scope.sessionId,
        localScope: claims.scope,
        expiresAt: claims.expiresAt,
      };
    }
    const verified = await options.verify(
      authority.grant,
      expectedBinding,
      signal,
    );
    return {
      kind: 'hosted',
      userId: verified.userId,
      sessionId: verified.sessionId,
      sessionGeneration: verified.sessionGeneration,
      expiresAt: verified.expiresAt,
    };
  }
  function authorityFrom(input: Record<string, unknown>): Authority {
    if ('authorization' in input) {
      if ('grant' in input)
        throw new HostAccessError('Invalid Crystal host authority.', 401);
      const parsed = localMcpHostAuthorizationSchema.safeParse(
        input.authorization,
      );
      if (!parsed.success)
        throw new HostAccessError('Invalid Crystal local host authority.', 401);
      return { kind: 'local', authorization: parsed.data };
    }
    if (typeof input.grant !== 'string' || input.grant.length > 128)
      throw new HostAccessError('Invalid Crystal host authority.', 401);
    return { kind: 'hosted', grant: input.grant };
  }
  function remove(
    host: Host,
    error = new HostAccessError(
      'Crystal host disconnected. Inspect the document before repeating a write.',
      410,
    ),
  ) {
    if (hosts.get(host.key) !== host) return;
    hosts.delete(host.key);
    for (const caller of callers.values()) caller.served.delete(host);
    options.trace?.('removed', hosts.size, error.message);
    host.poll?.reject(error);
    host.poll = undefined;
    clearTimeout(host.abandoned);
    for (const pending of [...host.pending.values()]) pending.reject(error);
    host.queue.length = 0;
    host.scope.dispose();
  }
  function push(host: Host, command: HostCommand) {
    if (host.poll) {
      const poll = host.poll;
      host.poll = undefined;
      poll.deliver(command);
    } else host.queue.push(command);
  }
  function delivered(host: Host, command: HostCommand): boolean {
    if (command.kind !== 'call') return true;
    const caller = callers.get(command.connectionId);
    if (
      !caller?.principal ||
      !host.pending.has(command.callId) ||
      !samePrincipal(caller.principal, host.principal)
    )
      return false;
    caller.served.add(host);
    return true;
  }
  /** Agents connected by address: they follow whichever file the editor has open. */
  const following = new Set<string>();
  async function releaseConnection(connectionId: string): Promise<void> {
    following.delete(connectionId);
    const caller = callers.get(connectionId);
    if (caller) await releaseCaller(connectionId, caller);
  }
  async function releaseCaller(
    connectionId: string,
    caller: Caller,
  ): Promise<void> {
    if (callers.get(connectionId) !== caller) return;
    callers.delete(connectionId);
    for (const host of hosts.values())
      for (const pending of [...host.pending.values()])
        if (pending.connectionId === connectionId)
          pending.cancel(new McpToolError('The MCP client connection ended.'));
    await Promise.allSettled(
      [...caller.served].map(async (host) => {
        const live = await authorized(host);
        if (
          caller.principal &&
          samePrincipal(live.principal, caller.principal) &&
          hosts.get(live.key) === live
        )
          push(live, { kind: 'release-connection', connectionId });
      }),
    );
  }
  async function authorized(host: Host, signal?: AbortSignal): Promise<Host> {
    const authority = host.authority;
    const expected = host.principal;
    try {
      const principal = await verify(authority, binding(host.hostId), signal);
      if (
        host.authority !== authority &&
        !scope.disposed &&
        hosts.get(host.key) === host
      )
        return authorized(host, signal);
      if (
        scope.disposed ||
        hosts.get(host.key) !== host ||
        !samePrincipal(principal, expected) ||
        (principal.kind === 'hosted' &&
          expected.kind === 'hosted' &&
          principal.sessionGeneration !== expected.sessionGeneration)
      )
        throw new HostAccessError('Crystal host authorization ended.', 401);
      return host;
    } catch (error) {
      if (
        host.authority !== authority &&
        !scope.disposed &&
        hosts.get(host.key) === host
      )
        return authorized(host, signal);
      if (error instanceof HostAccessError && error.status === 401)
        remove(host, error);
      throw error;
    }
  }
  async function authenticate(request: IncomingMessage) {
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(
      request.headers.authorization ?? '',
    );
    const host = match ? hosts.get(digest(match[1]!)) : undefined;
    if (!host)
      throw new HostAccessError(
        'Crystal host authentication is required.',
        401,
      );
    return authorized(host);
  }
  const expiryTimer = setInterval(() => {
    for (const host of [...hosts.values()])
      if (host.principal.expiresAt <= Date.now())
        remove(
          host,
          new HostAccessError('Crystal host authorization ended.', 401),
        );
  }, 5000);
  expiryTimer.unref();
  scope.own(() => clearInterval(expiryTimer));
  const execution: McpExecutionPort = {
    releaseConnection,
    async execute(name, input, context) {
      const apps = [...hosts.values()].filter((host) => host.surface === 'app');
      const connected = apps.length ? apps : [...hosts.values()];
      // A view whose client cut its poll off and never came back is not one to
      // choose between: it is a reloaded or closed editor still being timed out.
      const live = connected.filter((host) => host.abandoned === undefined);
      const candidates = live.length ? live : connected;
      if (!candidates.length) {
        options.trace?.('no-host', hosts.size);
        throw new McpToolError(NO_HOST);
      }
      if (candidates.length !== 1)
        throw new McpToolError(
          'Multiple Crystal views are connected. Choose the view before continuing.',
        );
      let caller = callers.get(context.connectionId);
      if (!caller) {
        caller = { served: new Set() };
        callers.set(context.connectionId, caller);
      }
      const host = await authorized(candidates[0]!, context.signal);
      if (callers.get(context.connectionId) !== caller)
        throw new McpToolError('The MCP client connection ended.');
      options.trace?.('call', hosts.size, name);
      context.signal.throwIfAborted();
      if (
        caller.principal &&
        !samePrincipal(caller.principal, host.principal)
      ) {
        if (!following.has(context.connectionId))
          throw new McpToolError(
            'Crystal account or host session changed. Start a new MCP session.',
          );
        // The user opened another file or signed in again: an agent connected by address goes
        // on with it, as it would with any local app. The previous host forgets this connection.
        await releaseCaller(context.connectionId, caller);
        const current = callers.get(context.connectionId);
        caller =
          current?.principal && samePrincipal(current.principal, host.principal)
            ? current
            : { served: new Set(), principal: host.principal };
        callers.set(context.connectionId, caller);
      }
      caller.principal ??= host.principal;
      if (host.pending.size >= 32)
        throw new McpToolError(
          'Crystal host is busy. Wait for pending work to finish.',
        );
      const callId = randomUUID();
      return new Promise<McpToolResult>((resolve, reject) => {
        const cleanup = () => {
          clearTimeout(timer);
          context.signal.removeEventListener('abort', abort);
          host.pending.delete(callId);
        };
        const pending: Pending = {
          connectionId: context.connectionId,
          cancel,
          resolve(result) {
            cleanup();
            resolve(result);
          },
          reject(error) {
            cleanup();
            reject(error);
          },
        };
        function cancel(error: Error) {
          const index = host.queue.findIndex(
            (command) => command.kind === 'call' && command.callId === callId,
          );
          if (index >= 0) host.queue.splice(index, 1);
          else push(host, { kind: 'cancel', callId });
          pending.reject(error);
        }
        const abort = () =>
          cancel(
            new McpToolError(
              'The tool call was cancelled. Inspect the document before repeating a write.',
            ),
          );
        const timer = setTimeout(
          () =>
            cancel(
              new McpToolError(
                'Crystal host reply was not received. Inspect the document before repeating a write.',
              ),
            ),
          HOST_CALL_MS,
        );
        host.pending.set(callId, pending);
        context.signal.addEventListener('abort', abort, { once: true });
        if (context.signal.aborted) abort();
        else
          push(host, {
            kind: 'call',
            callId,
            name,
            input,
            connectionId: context.connectionId,
            deadline: Date.now() + HOST_CALL_MS,
          });
      });
    },
  };
  return {
    relayId,
    execution,
    /** Whether an editor is registered here; its calls in flight are held by it. */
    serving: () => hosts.size > 0,
    /** This MCP connection was opened by address and follows the editor's open file. */
    followCurrentHost(connectionId: string) {
      following.add(connectionId);
    },
    releaseConnection,
    async handle(
      path: string,
      request: IncomingMessage,
      response: ServerResponse,
    ): Promise<void> {
      try {
        const origin = request.headers.origin;
        if (origin !== undefined) {
          if (!(options.allowedOrigins?.() ?? []).includes(origin))
            throw new HostAccessError(
              'Crystal host origin is not permitted.',
              403,
            );
          response.setHeader('Access-Control-Allow-Origin', origin);
          response.setHeader('Vary', 'Origin');
          response.setHeader(
            'Access-Control-Allow-Methods',
            'GET, POST, OPTIONS',
          );
          response.setHeader(
            'Access-Control-Allow-Headers',
            'authorization, content-type',
          );
          if (
            request.headers['access-control-request-private-network'] === 'true'
          )
            response.setHeader('Access-Control-Allow-Private-Network', 'true');
        }
        if (request.method === 'OPTIONS') {
          response.writeHead(204).end();
          return;
        }
        if (scope.disposed)
          throw new HostAccessError('Crystal host bridge is closing.', 503);
        if (path === '/host/challenge' && request.method === 'GET') {
          json(response, 200, { relayId, relayOrigin: options.origin() });
          return;
        }
        if (path === '/host/register' && request.method === 'POST') {
          const input = await body(request);
          if (
            Object.keys(input).some(
              (key) =>
                !['hostId', 'surface', 'grant', 'authorization'].includes(key),
            ) ||
            typeof input.hostId !== 'string' ||
            !/^[0-9a-f-]{36}$/i.test(input.hostId) ||
            !['app', 'plugin'].includes(String(input.surface)) ||
            ('authorization' in input && input.surface !== 'app')
          )
            throw new HostAccessError(
              'Invalid Crystal host registration.',
              400,
            );
          const authority = authorityFrom(input);
          const principal = await verify(authority, binding(input.hostId));
          if (scope.disposed)
            throw new HostAccessError('Crystal host bridge is closing.', 503);
          const owners = [...hosts.values()];
          if (owners.some((host) => host.principal.userId !== principal.userId))
            throw new HostAccessError(
              'A different Crystal account is already connected.',
              409,
            );
          for (const host of owners)
            if (host.hostId === input.hostId) {
              if (
                host.principal.kind !== principal.kind ||
                (principal.kind === 'local' &&
                  !samePrincipal(host.principal, principal))
              )
                throw new HostAccessError(
                  'Crystal host registration changed its session.',
                  401,
                );
              remove(host);
            }
          if (hosts.size >= 8)
            throw new HostAccessError('Crystal host capacity reached.', 503);
          const hostToken = randomBytes(32).toString('base64url');
          const key = digest(hostToken);
          const owned = createCacheScope();
          const host: Host = {
            hostId: input.hostId,
            surface: input.surface === 'app' ? 'app' : 'plugin',
            authority,
            principal,
            key,
            scope: owned,
            queue: [],
            pending: owned.map(),
          };
          hosts.set(key, host);
          options.trace?.('registered', hosts.size);
          options.onToolsChanged?.();
          json(response, 200, { hostToken, expiresAt: principal.expiresAt });
          return;
        }
        const host = await authenticate(request);
        if (path === '/host/renew' && request.method === 'POST') {
          const input = await body(request);
          if (
            Object.keys(input).some(
              (key) => !['grant', 'authorization'].includes(key),
            )
          )
            throw new HostAccessError('Invalid Crystal host renewal.', 400);
          const authority = authorityFrom(input);
          if (authority.kind !== host.authority.kind)
            throw new HostAccessError(
              'Crystal host renewal changed its authority.',
              401,
            );
          const principal = await verify(authority, binding(host.hostId));
          const unchanged =
            (principal.kind === 'local' &&
              samePrincipal(principal, host.principal)) ||
            (principal.kind === 'hosted' &&
              host.principal.kind === 'hosted' &&
              principal.userId === host.principal.userId &&
              principal.sessionId === host.principal.sessionId &&
              principal.sessionGeneration >= host.principal.sessionGeneration);
          if (scope.disposed || hosts.get(host.key) !== host || !unchanged)
            throw new HostAccessError(
              'Crystal host renewal changed its session.',
              401,
            );
          host.authority = authority;
          host.principal = principal;
          options.trace?.('renewed', hosts.size);
          json(response, 200, { expiresAt: principal.expiresAt });
          return;
        }
        if (path === '/host/poll' && request.method === 'GET') {
          if (host.poll)
            throw new HostAccessError(
              'A Crystal host poll is already active.',
              409,
            );
          clearTimeout(host.abandoned);
          host.abandoned = undefined;
          const command = host.queue.shift();
          if (command) {
            if (!delivered(host, command)) {
              response.writeHead(204).end();
              return;
            }
            json(response, 200, command);
            return;
          }
          const next = await new Promise<HostCommand | null>(
            (resolve, reject) => {
              const cleanup = () => {
                clearTimeout(timer);
                response.removeListener('close', close);
                if (host.poll === poll) host.poll = undefined;
              };
              const poll = {
                deliver(command: HostCommand | null) {
                  cleanup();
                  resolve(command);
                },
                reject(error: Error) {
                  cleanup();
                  reject(error);
                },
              };
              const close = () => {
                poll.reject(
                  new HostAccessError('Crystal host poll disconnected.', 410),
                );
                clearTimeout(host.abandoned);
                host.abandoned = setTimeout(
                  () => remove(host),
                  ABANDONED_POLL_MS,
                );
                host.abandoned.unref?.();
              };
              const timer = setTimeout(() => poll.deliver(null), POLL_MS);
              response.once('close', close);
              host.poll = poll;
            },
          );
          await authorized(host);
          if (!response.destroyed) {
            if (next && delivered(host, next)) json(response, 200, next);
            else response.writeHead(204).end();
          }
          return;
        }
        if (path === '/host/results' && request.method === 'POST') {
          const input = await body(request);
          if (
            typeof input.callId !== 'string' ||
            Object.keys(input).some(
              (key) => !['callId', 'result'].includes(key),
            )
          )
            throw new HostAccessError('Invalid Crystal host reply.', 400);
          const pending = host.pending.get(input.callId);
          if (!pending)
            throw new HostAccessError(
              'Crystal host call is no longer pending.',
              409,
            );
          const result = parseHostResult(input.result);
          await authorized(host);
          if (host.pending.get(input.callId) !== pending)
            throw new HostAccessError(
              'Crystal host call is no longer pending.',
              409,
            );
          pending.resolve(result);
          json(response, 200, { accepted: true });
          return;
        }
        if (path === '/host/tools-changed' && request.method === 'POST') {
          options.onToolsChanged?.();
          response.writeHead(204).end();
          return;
        }
        if (path === '/host/disconnect' && request.method === 'POST') {
          remove(host);
          response.writeHead(204).end();
          return;
        }
        json(response, 404, { error: 'Unknown Crystal host endpoint.' });
      } catch (error) {
        if (!response.destroyed && !response.writableEnded)
          json(
            response,
            error instanceof HostAccessError ? error.status : 400,
            {
              error:
                error instanceof McpToolError
                  ? error.message
                  : 'Invalid Crystal host request.',
            },
          );
      }
    },
    close() {
      for (const host of [...hosts.values()]) remove(host);
      scope.dispose();
    },
  };
}
