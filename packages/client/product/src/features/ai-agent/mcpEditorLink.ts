/**
 * The editor half of the MCP bridge.
 *
 * An external coding agent (Claude Code over ACP) talks MCP to the `@repo/ai-mcp`
 * server, which does NOT execute anything: it forwards each `{name, args}` over a
 * WebSocket to whichever editor has registered, and that editor runs the real
 * render-agent tool against its live scene. This module is that editor side.
 *
 *   agent CLI ──MCP/HTTP──▶ ai-mcp server ──WS──▶ THIS ──▶ ALL_TOOLS(figma)
 *
 * Without it the agent still discovers the tool list and every call times out,
 * which is exactly the state the ai-mcp README describes as the missing step.
 *
 * The link is deliberately passive: it holds no scene state of its own, resolves
 * the live facade per call, and reconnects on drop so restarting the MCP server
 * does not require restarting the editor.
 */

import { createExecutorHost } from '@repo/ai-mcp/executorHost';
import {
  decodeMessage,
  encodeMessage,
  isToolMessage,
  type ToolMessage,
} from '@repo/ai-mcp/protocol';
import { createFigmaAPI } from '@repo/ai/agent/render-agent';
import {
  createRenderAgentSceneAccess,
  renderAgentCommit,
} from '@/features/editor/core/engine/renderAgentSceneAccess';

export interface McpEditorLinkOptions {
  /** `ws://…/ws` on the MCP server. */
  url: string;
  /** Bearer secret the server's `register` handshake expects. */
  token: string;
  /** ms before a dropped socket is retried. */
  reconnectDelayMs?: number;
  /** Reports link state so a surface can show whether the agent can reach us. */
  onStatus?: (status: McpEditorLinkStatus) => void;
}

export type McpEditorLinkStatus =
  | 'connecting'
  | 'registered'
  | 'unauthorized'
  | 'disconnected';

export interface McpEditorLink {
  /** Close the socket and stop reconnecting. */
  stop: () => void;
}

const DEFAULT_RECONNECT_DELAY_MS = 2_000;

export function connectMcpEditorLink(
  options: McpEditorLinkOptions,
): McpEditorLink {
  const {
    url,
    token,
    reconnectDelayMs = DEFAULT_RECONNECT_DELAY_MS,
    onStatus,
  } = options;

  // The facade is resolved PER CALL, not captured: the active page (and the
  // document behind it) can change between two tool calls in one agent turn.
  const execute = createExecutorHost({
    getFigma: () => createFigmaAPI(createRenderAgentSceneAccess()),
    commit: renderAgentCommit,
  });

  let socket: WebSocket | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  const open = (): void => {
    if (stopped) return;
    onStatus?.('connecting');
    const next = new WebSocket(url);
    socket = next;

    next.addEventListener('open', () => {
      next.send(encodeMessage({ kind: 'register', token }));
    });

    next.addEventListener('message', (event) => {
      const message = decodeMessage(String(event.data));
      if (!message) return;
      if (message.kind === 'registered') {
        onStatus?.('registered');
        return;
      }
      if (message.kind === 'unauthorized') {
        // A wrong secret will not fix itself, so this is the one state the link
        // does not retry out of.
        stopped = true;
        onStatus?.('unauthorized');
        next.close();
        return;
      }
      if (!isToolMessage(message)) return;
      void runTool(next, message);
    });

    const scheduleRetry = (): void => {
      if (stopped || retryTimer !== null) return;
      onStatus?.('disconnected');
      retryTimer = setTimeout(() => {
        retryTimer = null;
        open();
      }, reconnectDelayMs);
    };
    next.addEventListener('close', scheduleRetry);
    next.addEventListener('error', () => next.close());
  };

  /**
   * Run one tool call and answer it. A thrown tool never breaks the link: the
   * MCP side is waiting on this id and would otherwise hang until its timeout.
   */
  const runTool = async (
    live: WebSocket,
    message: ToolMessage,
  ): Promise<void> => {
    try {
      const value = await execute({ name: message.name, args: message.args });
      if (live.readyState === WebSocket.OPEN) {
        live.send(encodeMessage({ kind: 'result', id: message.id, value }));
      }
    } catch (error: unknown) {
      if (live.readyState === WebSocket.OPEN) {
        live.send(
          encodeMessage({
            kind: 'error',
            id: message.id,
            message: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    }
  };

  open();

  return {
    stop: () => {
      stopped = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
      retryTimer = null;
      socket?.close();
      socket = null;
    },
  };
}
