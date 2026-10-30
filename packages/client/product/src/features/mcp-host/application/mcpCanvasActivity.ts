import type {
  AgentCanvasActivity,
  AgentSessionEventPayload,
} from '@repo/api-contracts';
import type { McpCanvasWorkState } from '@repo/api-contracts/mcp-host/tool-activity';
import { McpToolError } from '@repo/api-contracts/mcp-host/relay';
import type { AgentCanvasActivityStore } from '@/features/agent/application/agentCanvasActivity';

export const MCP_CANVAS_IDLE_MS = 50_000;

type Call = Readonly<{
  connectionId: string;
  callId: string;
  pageId: string | null;
  nodeIds: readonly string[];
}>;
/** Host-owned protocol cursors (64 connections) and in-flight calls (128), cleared on disconnect/disposal. */
export function createMcpCanvasActivityBridge(
  store: AgentCanvasActivityStore | undefined,
) {
  type Connection = {
    source: string;
    seq: number;
    generation: string | null;
    revision: number;
    retired: Set<string>;
    pages: Map<string, string>;
    idle: boolean;
    idleTimer: ReturnType<typeof setTimeout> | null;
  };
  const sequences = new Map<string, Connection>();
  const connectionFor = (id: string) => {
    let connection = sequences.get(id);
    if (!connection) {
      if (sequences.size >= 64)
        throw new McpToolError('Crystal MCP activity capacity reached.');
      connection = {
        source: `mcp-${crypto.randomUUID()}`,
        seq: 0,
        generation: null,
        revision: -1,
        retired: new Set(),
        pages: new Map(),
        idle: false,
        idleTimer: null,
      };
      sequences.set(id, connection);
    }
    return connection;
  };
  const event = (
    connection: Connection,
    turnId: string,
    payload: AgentSessionEventPayload,
  ) => {
    store?.receive(
      connection.source,
      {
        seq: ++connection.seq,
        turnId,
        sessionPath: [],
        createdAt: new Date().toISOString(),
        payload,
      },
      'live',
    );
  };
  const calls = new Map<
    string,
    { connectionId: string; dispose(interrupted?: boolean): void }
  >();
  let disposed = false;
  const clearIdleTimer = (connection: Connection) => {
    if (connection.idleTimer !== null) clearTimeout(connection.idleTimer);
    connection.idleTimer = null;
  };
  const hideWork = (connection: Connection) => {
    for (const turnId of connection.pages.values())
      event(connection, turnId, { kind: 'turn.cancelled' });
    connection.pages.clear();
  };
  const noteCall = (connectionId: string) => {
    if (disposed) throw new McpToolError('Crystal MCP host closed.');
    const connection = connectionFor(connectionId);
    clearIdleTimer(connection);
    connection.idle = false;
    connection.idleTimer = setTimeout(() => {
      connection.idleTimer = null;
      connection.idle = true;
      // Retire presentation only. The transport still owns the actual tool call.
      for (const call of [...calls.values()])
        if (call.connectionId === connectionId) call.dispose(true);
      hideWork(connection);
    }, MCP_CANVAS_IDLE_MS);
    return connection;
  };
  const disconnect = (connectionId: string) => {
    for (const call of [...calls.values()])
      if (call.connectionId === connectionId) call.dispose(true);
    const connection = sequences.get(connectionId);
    sequences.delete(connectionId);
    if (connection) {
      clearIdleTimer(connection);
      hideWork(connection);
      store?.disconnected(connection.source);
    }
  };
  return {
    noteCall(connectionId: string) {
      noteCall(connectionId);
    },
    begin(input: Call) {
      if (disposed) throw new McpToolError('Crystal MCP host closed.');
      if (
        (!sequences.has(input.connectionId) && sequences.size >= 64) ||
        calls.size >= 128
      )
        throw new McpToolError('Crystal MCP activity capacity reached.');
      const connection = noteCall(input.connectionId);
      const source = connection.source;
      let closed = false;
      const receive = (payload: AgentSessionEventPayload) => {
        event(connection, input.callId, payload);
      };
      store?.notePending(source, input.callId, input.nodeIds, input.pageId);
      store?.ready(source);
      receive({ kind: 'turn.started', ordinal: 1 });
      const call = {
        connectionId: input.connectionId,
        receive(activity: AgentCanvasActivity) {
          if (!closed && !disposed) receive(activity);
        },
        dispose(interrupted = false) {
          if (closed) return;
          closed = true;
          receive(
            interrupted
              ? { kind: 'turn.cancelled' }
              : { kind: 'turn.completed' },
          );
          calls.delete(input.callId);
        },
      };
      calls.set(input.callId, call);
      return call;
    },
    setWork(connectionId: string, work: McpCanvasWorkState) {
      if (disposed) return;
      const connection = connectionFor(connectionId);
      if (connection.retired.has(work.generation)) return;
      if (
        connection.generation === work.generation &&
        work.revision <= connection.revision
      )
        return;
      if (connection.generation !== work.generation) {
        if (connection.generation)
          connection.retired.add(connection.generation);
        while (connection.retired.size > 128)
          connection.retired.delete(connection.retired.values().next().value!);
        connection.generation = work.generation;
      }
      connection.revision = work.revision;
      // A delayed stream result cannot revive indicators after the last call expired.
      if (connection.idle) return;
      const pages = new Set(work.pages.map((page) => page.pageId));
      for (const [pageId, turnId] of connection.pages) {
        if (!pages.has(pageId)) {
          event(connection, turnId, { kind: 'turn.completed' });
          connection.pages.delete(pageId);
        }
      }
      for (const page of work.pages) {
        const turnId = connection.pages.get(page.pageId) ?? crypto.randomUUID();
        connection.pages.set(page.pageId, turnId);
        store?.notePending(
          connection.source,
          turnId,
          page.nodeIds,
          page.pageId,
          { frameWork: true },
        );
      }
      store?.ready(connection.source);
    },
    disconnect,
    dispose() {
      if (disposed) return;
      for (const connectionId of [...sequences.keys()])
        disconnect(connectionId);
      disposed = true;
      sequences.clear();
      calls.clear();
    },
  };
}
