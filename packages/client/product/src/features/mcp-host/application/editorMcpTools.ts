import { z } from 'zod/v4';
import type { McpToolDescriptor } from '@repo/api-contracts/mcp-host/tool-descriptor';
import {
  McpToolError,
  toolError,
  type JsonObject,
  type McpCallContext,
  type McpExecutionPort,
  type McpToolResult,
} from '@repo/api-contracts/mcp-host/relay';

/**
 * A tool the open editor executes itself, beside the document tools the
 * server (or the on-device helper) executes: it joins the catalog and answers
 * its own calls, and is told when an MCP connection ends.
 */
export interface EditorMcpTool {
  readonly descriptor: McpToolDescriptor;
  /** The error text when a call fails without a message of its own. */
  readonly fallbackError?: string;
  execute(input: JsonObject, context: McpCallContext): Promise<McpToolResult>;
  releaseConnection?(connectionId: string): void;
}

/**
 * Compose editor-side tools over the document tool port. Each present tool is
 * appended to the catalog and handles calls by its name; a thrown error is the
 * call's error result, with its message as the agent's next step.
 */
export function withEditorMcpTools(
  base: McpExecutionPort,
  tools: readonly (EditorMcpTool | undefined)[],
): McpExecutionPort {
  const present = tools.filter((tool): tool is EditorMcpTool => !!tool);
  if (present.length === 0) return base;
  const byName = new Map(present.map((tool) => [tool.descriptor.name, tool]));
  return {
    ...base,
    async execute(name, input, context) {
      const tool = byName.get(name);
      if (tool) {
        try {
          return await tool.execute(input, context);
        } catch (error) {
          return toolError(
            error instanceof Error && error.message
              ? error.message
              : (tool.fallbackError ??
                  `${name}-failed: the ${name} request failed`),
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
          tools: [
            ...result.structuredContent.tools,
            ...present.map((tool) => tool.descriptor),
          ],
        },
      };
    },
    async releaseConnection(connectionId) {
      for (const tool of present) {
        try {
          tool.releaseConnection?.(connectionId);
        } catch {
          // A tool's own bookkeeping never blocks the document port's cleanup.
        }
      }
      await base.releaseConnection?.(connectionId);
    },
  };
}

/** Validate a call's input; a refusal names every problem for the agent to fix. */
export function parseToolInput<Schema extends z.ZodType>(
  schema: Schema,
  input: JsonObject,
): z.infer<Schema> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  throw new McpToolError(`invalid-input: ${z.prettifyError(parsed.error)}`);
}

/** A successful result whose JSON is both the text and the structured content. */
export function jsonResult(
  value: JsonObject,
  extra: McpToolResult['content'] = [],
): McpToolResult {
  return {
    structuredContent: value,
    content: [{ type: 'text', text: JSON.stringify(value) }, ...extra],
  };
}
