import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { setInterval, clearInterval } from 'node:timers';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createCacheScope } from '@repo/shared';
import type { DesignMcpRuntime } from './registerServer.js';
import { createMcpServer } from './registerServer.js';

const MAX_SESSIONS = 64;
const IDLE_MS = 20 * 60_000;
type Session = {
  readonly server: Server;
  readonly transport: StreamableHTTPServerTransport;
  readonly credentialHash: Buffer;
  lastUsed: number;
  activeRequests: number;
};

export function createMcpRequestHandler(
  runtime: DesignMcpRuntime,
  options: {
    readonly origin: () => string;
    readonly credential: () => string | undefined;
    readonly allowUnauthenticated?: boolean;
    readonly onConnectionClosed?: (connectionId: string) => void;
  },
) {
  const allowUnauthenticated = options.allowUnauthenticated === true;
  const scope = createCacheScope();
  const sessions = scope.map<string, Session>();
  let opening = 0;
  async function closeSession(id: string, session: Session) {
    if (sessions.get(id) !== session) return;
    sessions.delete(id);
    await session.server.close();
  }
  const timer = setInterval<[]>(() => {
    const now = Date.now();
    for (const [id, session] of sessions) {
      if (session.activeRequests === 0 && now - session.lastUsed >= IDLE_MS)
        void closeSession(id, session).catch(() => undefined);
    }
  }, 60_000);
  timer.unref();
  scope.own(() => clearInterval(timer));
  const handle = async (
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> => {
    if (scope.disposed) {
      response.writeHead(503).end('MCP is shutting down.');
      return;
    }
    const received = createHash('sha256')
      .update(allowUnauthenticated ? '' : (request.headers.authorization ?? ''))
      .digest();
    if (!allowUnauthenticated) {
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
      session.lastUsed = Date.now();
      session.activeRequests++;
      try {
        await session.transport.handleRequest(request, response);
      } finally {
        session.activeRequests--;
        session.lastUsed = Date.now();
      }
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
    let server: Server;
    const initializing = new AbortController();
    const aborted = () => initializing.abort();
    response.once('close', aborted);
    try {
      server = await createMcpServer(
        runtime,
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
      lastUsed: Date.now(),
      activeRequests: 1,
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
      await transport.handleRequest(request, response);
    } finally {
      opening--;
      session.activeRequests--;
      session.lastUsed = Date.now();
      if (!transport.sessionId || scope.disposed) await server.close();
    }
  };
  return Object.assign(handle, {
    async close() {
      const current = [...sessions.values()];
      scope.dispose();
      await Promise.allSettled(
        current.map((session) => session.server.close()),
      );
    },
  });
}
