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
import type {
  McpHostBinding,
  VerifiedMcpHost,
} from '@repo/api-contracts/mcp-host/authority';
import { HostAccessError } from './access.js';

const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');
const MAX_BODY_BYTES = MCP_HOST_MAX_BODY_BYTES;
const CALL_MS = 60_000;
const POLL_MS = 25_000;
const NO_HOST =
  'No authenticated Crystal host is connected. Open Crystal and connect the current workspace.';
type Pending = {
  readonly connectionId: string;
  cancel(error: Error): void;
  resolve(result: McpToolResult): void;
  reject(error: Error): void;
};
type Host = {
  hostId: string;
  surface: 'app' | 'plugin';
  grant: string;
  key: string;
  principal: VerifiedMcpHost;
  scope: ReturnType<typeof createCacheScope>;
  queue: HostCommand[];
  pending: Map<string, Pending>;
  poll?: {
    deliver(command: HostCommand | null): void;
    reject(error: Error): void;
  };
};
type Caller = {
  principal?: { userId: string; sessionId: string };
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
  trace?(event: string, hostCount: number, detail?: string): void;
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
      caller.principal.userId !== host.principal.userId ||
      caller.principal.sessionId !== host.principal.sessionId
    )
      return false;
    caller.served.add(host);
    return true;
  }
  async function releaseConnection(connectionId: string): Promise<void> {
    const caller = callers.get(connectionId);
    if (!caller) return;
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
          live.principal.userId === caller.principal.userId &&
          live.principal.sessionId === caller.principal.sessionId &&
          hosts.get(live.key) === live
        )
          push(live, { kind: 'release-connection', connectionId });
      }),
    );
  }
  async function authorized(host: Host, signal?: AbortSignal): Promise<Host> {
    const grant = host.grant;
    const expected = host.principal;
    try {
      const principal = await options.verify(
        grant,
        binding(host.hostId),
        signal,
      );
      if (
        host.grant !== grant &&
        !scope.disposed &&
        hosts.get(host.key) === host
      )
        return authorized(host, signal);
      if (
        scope.disposed ||
        hosts.get(host.key) !== host ||
        principal.userId !== expected.userId ||
        principal.sessionId !== expected.sessionId ||
        principal.sessionGeneration !== expected.sessionGeneration
      )
        throw new HostAccessError('Crystal host authorization ended.', 401);
      return host;
    } catch (error) {
      if (
        host.grant !== grant &&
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
      const candidates = apps.length ? apps : [...hosts.values()];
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
        (caller.principal.userId !== host.principal.userId ||
          caller.principal.sessionId !== host.principal.sessionId)
      )
        throw new McpToolError(
          'Crystal account or host session changed. Start a new MCP session.',
        );
      caller.principal ??= {
        userId: host.principal.userId,
        sessionId: host.principal.sessionId,
      };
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
          CALL_MS,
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
            deadline: Date.now() + CALL_MS,
          });
      });
    },
  };
  return {
    relayId,
    execution,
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
              (key) => !['hostId', 'surface', 'grant'].includes(key),
            ) ||
            typeof input.hostId !== 'string' ||
            !/^[0-9a-f-]{36}$/i.test(input.hostId) ||
            !['app', 'plugin'].includes(String(input.surface)) ||
            typeof input.grant !== 'string' ||
            input.grant.length > 128
          )
            throw new HostAccessError(
              'Invalid Crystal host registration.',
              400,
            );
          const principal = await options.verify(
            input.grant,
            binding(input.hostId),
          );
          if (scope.disposed)
            throw new HostAccessError('Crystal host bridge is closing.', 503);
          const owners = [...hosts.values()];
          if (owners.some((host) => host.principal.userId !== principal.userId))
            throw new HostAccessError(
              'A different Crystal account is already connected.',
              409,
            );
          for (const host of owners)
            if (host.hostId === input.hostId) remove(host);
          if (hosts.size >= 8)
            throw new HostAccessError('Crystal host capacity reached.', 503);
          const hostToken = randomBytes(32).toString('base64url');
          const key = digest(hostToken);
          const owned = createCacheScope();
          const host: Host = {
            hostId: input.hostId,
            surface: input.surface === 'app' ? 'app' : 'plugin',
            grant: input.grant,
            principal,
            key,
            scope: owned,
            queue: [],
            pending: owned.map(),
          };
          hosts.set(key, host);
          options.trace?.('registered', hosts.size);
          json(response, 200, { hostToken, expiresAt: principal.expiresAt });
          return;
        }
        const host = await authenticate(request);
        if (path === '/host/renew' && request.method === 'POST') {
          const input = await body(request);
          if (
            Object.keys(input).some((key) => key !== 'grant') ||
            typeof input.grant !== 'string' ||
            input.grant.length > 128
          )
            throw new HostAccessError('Invalid Crystal host renewal.', 400);
          const principal = await options.verify(
            input.grant,
            binding(host.hostId),
          );
          if (
            scope.disposed ||
            hosts.get(host.key) !== host ||
            principal.userId !== host.principal.userId ||
            principal.sessionId !== host.principal.sessionId ||
            principal.sessionGeneration < host.principal.sessionGeneration
          )
            throw new HostAccessError(
              'Crystal host renewal changed its session.',
              401,
            );
          host.grant = input.grant;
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
              const close = () =>
                poll.reject(
                  new HostAccessError('Crystal host poll disconnected.', 410),
                );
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
