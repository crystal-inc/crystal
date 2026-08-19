/**
 * One ACP conversation, driven directly rather than through `useChat`.
 *
 * The chat panel owns plain `{ role, content }` messages, so this module keeps
 * the AI-SDK vocabulary (`UIMessage`, `UIMessageChunk`) contained: a caller sends
 * text and receives the assistant's reply as it streams.
 *
 * The editor link is started with the FIRST session and left running: the agent
 * can call a tool at any point in a turn, and reconnecting per message would race
 * its first call. It is not started at editor boot, so a user who never opens AI
 * chat never opens the socket.
 */

import type { ACPChatTransport } from '@repo/ai/features/llm/acp';
import {
  DEV_MCP_TOKEN,
  MCP_SERVER_NAME,
  devEditorLinkUrl,
  devMcpUrl,
} from '@repo/ai-mcp/devEndpoint';
import { getClientHost } from '@/platform';
import { acpAgentDefForProvider, createACPChatTransport } from './acpTransport';
import { connectMcpEditorLink, type McpEditorLink } from './mcpEditorLink';

// Derived from the transport rather than imported from `ai`: the AI SDK's
// vocabulary is `@repo/ai`'s business, and taking a direct dependency on it here
// would put a second copy of that contract in the product.
type SendRequest = Parameters<ACPChatTransport['sendMessages']>[0];
type ChatMessage = SendRequest['messages'][number];
type MessageChunk = Awaited<
  ReturnType<ACPChatTransport['sendMessages']>
> extends ReadableStream<infer Chunk>
  ? Chunk
  : never;

export interface AcpChatSession {
  /** Send one user turn; `onText` receives the reply as it arrives. */
  send(text: string, onText: (delta: string) => void): Promise<void>;
  /** Stop the agent and drop the conversation. */
  dispose(): void;
}

/** Why a session could not be created — surfaced to the user, not thrown. */
export type AcpUnavailableReason = 'no-agent-host' | 'unknown-provider';

let editorLink: McpEditorLink | null = null;

function ensureEditorLink(): void {
  editorLink ??= connectMcpEditorLink({
    url: devEditorLinkUrl(),
    token: DEV_MCP_TOKEN,
    // A link that never registers is invisible otherwise: the agent still
    // answers in prose while every tool call it makes times out, which reads as
    // "the AI ignores my canvas" rather than "the bridge is down".
    onStatus: (status) => {
      if (status === 'registered') return;
      console.warn(
        `[ai-agent] MCP editor link ${status} — the agent cannot reach the scene until it registers.`,
      );
    },
  });
}

/**
 * Build a session for `providerId`, or the reason it is unavailable. Returning
 * the reason keeps the caller able to explain itself: "ACP needs the desktop
 * app" is a different message from "that provider is not an ACP agent".
 */
export async function createAcpChatSession(
  providerId: string,
): Promise<AcpChatSession | AcpUnavailableReason> {
  const agentDef = acpAgentDefForProvider(providerId);
  if (!agentDef) return 'unknown-provider';

  // Asked BEFORE the transport is built: ACP's `session/new` rejects a relative
  // `cwd`, and only the shell can resolve an absolute one.
  const agentHost = getClientHost().agentProcess;
  if (!agentHost) return 'no-agent-host';
  const cwd = await agentHost.workingDirectory();

  const transport = createACPChatTransport({
    agentDef,
    cwd,
    mcp: {
      url: devMcpUrl(),
      token: DEV_MCP_TOKEN,
      name: MCP_SERVER_NAME,
    },
  });
  if (!transport) return 'no-agent-host';

  ensureEditorLink();

  // The transport reads the last user message off this list, and the agent keeps
  // its own history across a session, so the array exists to carry one turn.
  const messages: ChatMessage[] = [];
  let turn = 0;

  return {
    async send(text, onText) {
      turn += 1;
      messages.push({
        id: `turn-${turn}`,
        role: 'user',
        parts: [{ type: 'text', text }],
      });

      const stream = await transport.sendMessages({
        chatId: 'acp',
        messageId: `turn-${turn}`,
        messages,
        trigger: 'submit-message',
        abortSignal: undefined,
      } as Parameters<typeof transport.sendMessages>[0]);

      const reader = stream.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const delta = textOf(value);
          if (delta) onText(delta);
        }
      } finally {
        reader.releaseLock();
      }
    },
    dispose() {
      void transport.destroy?.();
    },
  };
}

/** The visible text a chunk carries, if any. */
function textOf(chunk: MessageChunk): string {
  if (chunk.type === 'text-delta') {
    return (chunk as { type: 'text-delta'; delta?: string; text?: string }).delta ??
      (chunk as { text?: string }).text ??
      '';
  }
  return '';
}
