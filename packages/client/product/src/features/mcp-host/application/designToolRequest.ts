import type { AgentCanvasActivity } from '@repo/api-contracts';
import type { DesignToolRequest } from '@repo/api-contracts/mcp-host/design-tools';
import type { McpCanvasWorkState } from '@repo/api-contracts/mcp-host/tool-activity';
import {
  isJsonObject,
  McpToolError,
  type McpToolResult,
} from '@repo/api-contracts/mcp-host/relay';
import { readDesignToolResponse } from './readDesignToolResponse';

/** Where a document's tools run: the server for a hosted file, the on-device helper for a local one. */
export type DesignToolFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

/**
 * Send one design-tool request and read its answer. A refusal comes back as a tool error whose
 * message is the executor's own; a server failure also tells the agent to inspect the
 * document before repeating a write, since the write may have landed.
 */
export async function sendDesignToolRequest(
  fetch: DesignToolFetch,
  origin: string,
  body: DesignToolRequest,
  signal: AbortSignal | undefined,
  observe: {
    onActivity?(activity: AgentCanvasActivity): void;
    onWork?(work: McpCanvasWorkState): void;
  } = {},
): Promise<McpToolResult> {
  const response = await fetch(new URL('/rpc/design-tools/execute', origin), {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const failure: unknown = await response.json();
    const detail = `Crystal tool request failed (${
      isJsonObject(failure) && typeof failure.error === 'string'
        ? failure.error
        : response.status
    }).`;
    throw new McpToolError(
      response.status >= 500
        ? detail + ' Inspect the document before repeating a write.'
        : detail,
    );
  }
  return readDesignToolResponse(
    response,
    (activity) => observe.onActivity?.(activity),
    signal,
    observe.onWork,
  );
}
