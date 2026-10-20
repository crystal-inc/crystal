import {
  BROWSER_TOOL,
  BrowserInputSchema,
  type BrowserExecute,
} from '@repo/api-contracts';
import {
  toolError,
  type McpExecutionPort,
} from '@repo/api-contracts/mcp-host/relay';

export function withBrowserMcpExecution(
  base: McpExecutionPort,
  execute: BrowserExecute | undefined,
): McpExecutionPort {
  if (!execute) return base;
  return {
    ...base,
    async execute(name, input, context) {
      if (name === 'browser') {
        try {
          const { result, image } = await execute(
            BrowserInputSchema.parse(input),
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
        } catch (error) {
          return toolError(
            error instanceof Error
              ? error.message
              : 'browser-failed: browser request failed',
          );
        }
      }
      const result = await base.execute(name, input, context);
      if (
        name !== '__describe' ||
        result.isError ||
        !result.structuredContent ||
        !Array.isArray(result.structuredContent.tools)
      )
        return result;
      return {
        ...result,
        structuredContent: {
          ...result.structuredContent,
          tools: [...result.structuredContent.tools, BROWSER_TOOL],
        },
      };
    },
  };
}
