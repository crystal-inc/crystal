import {
  BROWSER_TOOL,
  BrowserInputSchema,
  type BrowserExecute,
} from '@repo/api-contracts';
import type { McpExecutionPort } from '@repo/api-contracts/mcp-host/relay';
import {
  parseToolInput,
  withEditorMcpTools,
  type EditorMcpTool,
} from './editorMcpTools';

/** The editor's browser panes, as the `browser` tool. */
export function createBrowserMcpTool(execute: BrowserExecute): EditorMcpTool {
  return {
    descriptor: BROWSER_TOOL,
    fallbackError: 'browser-failed: browser request failed',
    async execute(input, context) {
      const { result, image } = await execute(
        parseToolInput(BrowserInputSchema, input),
        crypto.randomUUID(),
        context.signal,
      );
      return {
        structuredContent: result,
        content: [
          { type: 'text' as const, text: JSON.stringify(result) },
          ...(image
            ? [
                {
                  type: 'image' as const,
                  mimeType: image.mediaType,
                  data: image.base64,
                },
              ]
            : []),
        ],
      };
    },
  };
}

export function withBrowserMcpExecution(
  base: McpExecutionPort,
  execute: BrowserExecute | undefined,
): McpExecutionPort {
  return withEditorMcpTools(base, [
    execute ? createBrowserMcpTool(execute) : undefined,
  ]);
}
