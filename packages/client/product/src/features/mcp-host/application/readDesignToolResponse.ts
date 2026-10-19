import type { AgentCanvasActivity } from '@repo/api-contracts';
import {
  DESIGN_TOOL_ACTIVITY_MEDIA_TYPE,
  parseDesignToolActivityItem,
  type McpCanvasWorkState,
} from '@repo/api-contracts/mcp-host/tool-activity';
import {
  MCP_HOST_MAX_BODY_BYTES,
  McpToolError,
  parseHostResult,
  type McpToolResult,
} from '@repo/api-contracts/mcp-host/relay';

/** One HTTP call owns a bounded progress stream; final tool output stays unchanged. */
export async function readDesignToolResponse(
  response: Response,
  onActivity: (activity: AgentCanvasActivity) => void,
  signal?: AbortSignal,
  onWork?: (work: McpCanvasWorkState) => void,
): Promise<McpToolResult> {
  if (
    !response.headers
      .get('content-type')
      ?.includes(DESIGN_TOOL_ACTIVITY_MEDIA_TYPE)
  )
    return parseHostResult(await response.json());
  if (!response.body) throw new McpToolError('Missing design activity stream.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let bytes = 0;
  let items = 0;
  let result: McpToolResult | undefined;
  const abort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener('abort', abort, { once: true });
  const line = (text: string) => {
    if (!text.trim()) return;
    if (++items > 128 || result)
      throw new McpToolError('Invalid design activity stream.');
    const item = parseDesignToolActivityItem(JSON.parse(text));
    if (item.kind === 'result') result = item.result;
    else if (item.kind === 'work') onWork?.(item.work);
    else {
      try {
        onActivity(item.activity);
      } catch (error) {
        console.error('[MCP canvas activity] observer failed', error);
      }
    }
  };
  try {
    while (true) {
      signal?.throwIfAborted();
      const chunk = await reader.read();
      signal?.throwIfAborted();
      if (chunk.done) {
        buffer += decoder.decode();
        break;
      }
      bytes += chunk.value.byteLength;
      if (bytes > 2 * MCP_HOST_MAX_BODY_BYTES)
        throw new McpToolError(
          'Design activity stream exceeded the byte limit.',
        );
      buffer += decoder.decode(chunk.value, { stream: true });
      let boundary: number;
      while ((boundary = buffer.indexOf('\n')) >= 0) {
        line(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 1);
      }
    }
    if (buffer) line(buffer);
    if (!result)
      throw new McpToolError(
        'The tool result was not delivered. Inspect the document before repeating a write.',
      );
    return result;
  } finally {
    signal?.removeEventListener('abort', abort);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
