import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createCacheScope } from '@repo/shared';
import type { DesignMcpRuntime } from './registerServer.js';
import { createMcpServer } from './registerServer.js';
import { McpToolError } from '@repo/api-contracts/mcp-host/relay';
import type { ToolCatalog } from './localConfiguration.js';

const MAX_SESSIONS = 64;

/** The request names this relay's own loopback address, by IP or as `localhost`. */
function sameLoopbackHost(host: string | undefined, origin: string): boolean {
  if (!host || !origin) return false;
  const { port } = new URL(origin);
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}
type Session = {
  readonly server: Server;
  readonly transport: StreamableHTTPServerTransport;
  readonly credentialHash: Buffer;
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
  },
) {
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
  let opening = 0;
  async function closeSession(id: string, session: Session) {
    if (sessions.get(id) !== session) return;
    sessions.delete(id);
    await session.server.close();
  }
  // Reasoning gaps are not session termination. Actual DELETE, close and shutdown
  // release this session; the existing session-capacity bound remains in force.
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
      await session.transport.handleRequest(request, response, parsedBody);
      return;
    }
    if (request.method !== 'POST') {
      response.writeHead(400).end('Initialize an MCP session first.');
      return;
    }
    if (sessions.size + opening >= MAX_SESSIONS) {
      response.writeHead(503).end('MCP session capacity reached.');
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
    };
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
    } finally {
      opening--;
      if (!transport.sessionId || scope.disposed) await server.close();
    }
  };
  return Object.assign(handle, {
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
