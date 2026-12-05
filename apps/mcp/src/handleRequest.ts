import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createCacheScope } from '@repo/shared';
import type { DesignMcpRuntime } from './registerServer.js';
import { createMcpServer } from './registerServer.js';

const MAX_SESSIONS = 64;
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
    readonly onConnectionClosed?: (connectionId: string) => void;
    /** Test seams for how long a detached session is kept, and how many fit. */
    readonly detachedSessionMs?: number;
    readonly maxSessions?: number;
  },
) {
  const detachedSessionMs = options.detachedSessionMs ?? DETACHED_SESSION_MS;
  const maxSessions = options.maxSessions ?? MAX_SESSIONS;
  const allowUnauthenticated = options.allowUnauthenticated === true;
  const scope = createCacheScope();
  const sessions = scope.map<string, Session>();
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
    } finally {
      opening--;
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
