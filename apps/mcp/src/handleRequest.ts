import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createCacheScope } from '@repo/shared';
import {
  createMcpServer,
  type DesignMcpRuntime,
  type McpServerOptions,
} from './registerServer.js';
import {
  MCP_HOST_MAX_BODY_BYTES,
  McpToolError,
} from '@repo/api-contracts/mcp-host/relay';
import {
  matchesMcpSetupClientName,
  type McpSetupClient,
  type ObservedMcpClient,
} from '@repo/api-contracts/mcp-host/client-setup';
import type { ToolCatalog } from './localConfiguration.js';

const MAX_SESSIONS = 64;

/** The request names this relay's own loopback address, by IP or as `localhost`. */
export function sameLoopbackHost(
  host: string | undefined,
  origin: string,
): boolean {
  if (!host || !origin) return false;
  const { port } = new URL(origin);
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

/**
 * A session with no request in flight and no open event stream is detached:
 * its client was killed, or dropped it without DELETE. A live client keeps
 * its event stream open between calls, so this only ends abandoned sessions;
 * a client that is merely idle reconnects on its next call.
 */
const DETACHED_SESSION_MS = 15 * 60_000;
const REAP_INTERVAL_MS = 15_000;

type Session = {
  readonly server: Server;
  readonly transport: StreamableHTTPServerTransport;
  readonly credentialHash: Buffer;
  /** Responses still open: calls in flight and the client's event stream. */
  open: number;
  /** When `open` last reached zero. */
  detachedAt: number;
};

export function createMcpRequestHandler(
  runtime: DesignMcpRuntime,
  options: {
    readonly origin: () => string;
    readonly credential: () => string | undefined;
    readonly allowUnauthenticated?: boolean;
    /**
     * A request without credentials is admitted (loopback host and no browser origin still
     * apply); one that presents a bearer must present the right one.
     */
    readonly allowAnonymous?: boolean;
    /**
     * What an anonymous agent's discovery answers while no editor can: the tools the last editor
     * described, or none. Authenticated sessions (the stdio bridge) keep the editor's own answer,
     * failure included, since they rediscover and reconnect on it.
     */
    readonly catalogWithoutEditor?: () => Promise<ToolCatalog>;
    readonly onConnectionClosed?: (connectionId: string) => void;
    /** A session opened by address alone (no bearer). */
    readonly onAnonymousConnection?: (connectionId: string) => void;
    /** Test seams for how long a detached session is kept, and how many fit. */
    readonly detachedSessionMs?: number;
    readonly maxSessions?: number;
    /** Whether and where an asset op's `path` is read (see `createMcpServer`); nothing by default. */
    readonly localAssets?: McpServerOptions['localAssets'];
  },
) {
  const detachedSessionMs = options.detachedSessionMs ?? DETACHED_SESSION_MS;
  const maxSessions = options.maxSessions ?? MAX_SESSIONS;
  const withoutEditor = options.catalogWithoutEditor;
  /** An agent connecting by address starts without an editor; a tool call still needs one. */
  const anonymousRuntime: DesignMcpRuntime | undefined = withoutEditor && {
    ...runtime,
    async describe(context) {
      try {
        return await runtime.describe(context);
      } catch (error) {
        context.signal.throwIfAborted();
        if (error instanceof McpToolError) return withoutEditor();
        throw error;
      }
    },
  };
  const allowUnauthenticated = options.allowUnauthenticated === true;
  const scope = createCacheScope();
  const sessions = scope.map<string, Session>();
  // This relay remembers up to 64 direct clients until it shuts down.
  const observed = scope.boundedMap<string, ObservedMcpClient>(MAX_SESSIONS);
  let opening = 0;
  async function closeSession(id: string, session: Session) {
    if (sessions.get(id) !== session) return;
    sessions.delete(id);
    await session.server.close();
  }
  function track(session: Session, response: ServerResponse) {
    session.open++;
    response.once('close', () => {
      session.open--;
      if (!session.open) session.detachedAt = Date.now();
    });
  }
  function detached(now: number) {
    return [...sessions.entries()]
      .filter(([, session]) => session.open === 0)
      .sort(([, a], [, b]) => a.detachedAt - b.detachedAt)
      .map(([id, session]) => ({ id, session, for: now - session.detachedAt }));
  }
  // Reasoning gaps are not session termination: a client between calls keeps
  // its event stream open. DELETE, close, shutdown and abandonment (no request
  // and no stream for `detachedSessionMs`) release a session.
  const reaper = setInterval(
    () => {
      for (const entry of detached(Date.now()))
        if (entry.for >= detachedSessionMs)
          void closeSession(entry.id, entry.session);
    },
    Math.min(REAP_INTERVAL_MS, detachedSessionMs),
  );
  reaper.unref();
  scope.own(() => clearInterval(reaper));
  const handle = async (
    request: IncomingMessage,
    response: ServerResponse,
    parsedBody?: unknown,
  ): Promise<void> => {
    if (scope.disposed) {
      response.writeHead(503).end('MCP is shutting down.');
      return;
    }
    // Agents on this Mac connect by address alone, as to any local design tool. A web page must
    // never drive Crystal: a browser always names the page's origin, and a rebinding page cannot
    // make its request name this loopback host.
    if (!sameLoopbackHost(request.headers.host, options.origin())) {
      response.writeHead(421).end();
      return;
    }
    if (request.headers.origin !== undefined) {
      response.writeHead(403).end('Browsers cannot connect to Crystal MCP.');
      return;
    }
    const anonymous =
      options.allowAnonymous === true &&
      request.headers.authorization === undefined;
    const received = createHash('sha256')
      .update(
        allowUnauthenticated || anonymous
          ? ''
          : (request.headers.authorization ?? ''),
      )
      .digest();
    if (!allowUnauthenticated && !anonymous) {
      const credential = options.credential();
      if (!credential) {
        response
          .writeHead(503)
          .end('MCP client authentication is not configured.');
        return;
      }
      const expected = createHash('sha256')
        .update('Bearer ' + credential)
        .digest();
      if (!timingSafeEqual(expected, received)) {
        response.writeHead(401, { 'www-authenticate': 'Bearer' }).end();
        return;
      }
    }
    const sessionId = request.headers['mcp-session-id'];
    if (sessionId !== undefined && typeof sessionId !== 'string') {
      response.writeHead(400).end();
      return;
    }
    if (sessionId !== undefined) {
      const session = sessions.get(sessionId);
      if (!session || !timingSafeEqual(session.credentialHash, received)) {
        response.writeHead(404).end();
        return;
      }
      track(session, response);
      await session.transport.handleRequest(request, response, parsedBody);
      return;
    }
    if (request.method !== 'POST') {
      response.writeHead(400).end('Initialize an MCP session first.');
      return;
    }
    if (sessions.size + opening >= maxSessions) {
      // An abandoned session must never lock out a live client: give its
      // slot to the newcomer, oldest abandonment first.
      const oldest = detached(Date.now())[0];
      if (oldest) await closeSession(oldest.id, oldest.session);
    }
    if (sessions.size + opening >= maxSessions) {
      response
        .writeHead(503)
        .end(
          `MCP session capacity reached: ${maxSessions} agent sessions are connected to Crystal.`,
        );
      return;
    }
    opening++;
    // Each SDK initialization owns its identity, including anonymous test clients.
    const connectionId = randomUUID();
    if (anonymous) options.onAnonymousConnection?.(connectionId);
    let server: Server;
    const initializing = new AbortController();
    const aborted = () => initializing.abort();
    response.once('close', aborted);
    try {
      server = await createMcpServer(
        anonymous && anonymousRuntime ? anonymousRuntime : runtime,
        connectionId,
        AbortSignal.any([initializing.signal, AbortSignal.timeout(60_000)]),
        undefined,
        options.localAssets ? { localAssets: options.localAssets } : {},
      );
      if (scope.disposed) {
        await server.close();
        throw new Error('MCP is shutting down.');
      }
    } catch (error) {
      opening--;
      options.onConnectionClosed?.(connectionId);
      throw error;
    } finally {
      response.removeListener('close', aborted);
    }
    let retracted = false;
    let session: Session;
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: randomUUID,
      // A stdio bridge forwards edit calls carrying the files it read; take
      // what the host bridge carries on, not the SDK's 4 MiB default.
      maxRequestBodySize: MCP_HOST_MAX_BODY_BYTES,
      onsessioninitialized(id) {
        if (scope.disposed) throw new Error('MCP is shutting down.');
        sessions.set(id, session);
      },
      async onsessionclosed(id) {
        await closeSession(id, session);
      },
    });
    session = {
      server,
      transport,
      credentialHash: received,
      open: 0,
      detachedAt: Date.now(),
    };
    track(session, response);
    server.onclose = () => {
      if (!retracted) {
        retracted = true;
        options.onConnectionClosed?.(connectionId);
      }
      const id = transport.sessionId;
      if (id && sessions.get(id) === session) sessions.delete(id);
    };
    try {
      await server.connect(transport);
      await transport.handleRequest(request, response, parsedBody);
      if (anonymous && transport.sessionId && !scope.disposed) {
        const info = server.getClientVersion();
        const name = info?.name.trim().slice(0, 128);
        if (name) {
          const title = info?.title?.trim().slice(0, 128);
          const description = info?.description?.trim().slice(0, 512);
          observed.set(name.toLowerCase(), {
            name,
            ...(title ? { title } : {}),
            ...(description ? { description } : {}),
          });
        }
      }
    } finally {
      opening--;
      if (!transport.sessionId || scope.disposed) await server.close();
    }
  };
  return Object.assign(handle, {
    observedClients: () => [...observed.values()],
    forgetObservedClient(client: McpSetupClient) {
      for (const [key, { name }] of observed)
        if (matchesMcpSetupClientName(client, name)) observed.delete(key);
    },
    /** Tell every open session the tools may have changed; a session gone meanwhile is skipped. */
    toolsChanged() {
      for (const session of sessions.values())
        session.server.sendToolListChanged().catch(() => undefined);
    },
    async close() {
      const current = [...sessions.values()];
      scope.dispose();
      await Promise.allSettled(
        current.map((session) => session.server.close()),
      );
    },
  });
}
