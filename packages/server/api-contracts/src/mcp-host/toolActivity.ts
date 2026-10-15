import { z } from 'zod';
import {
  AgentCanvasActivitySchema,
  type AgentCanvasActivity,
} from '../agent/contract';
import { isJsonObject, parseHostResult, type McpToolResult } from './relay';

/** Ephemeral owner state, independent of a model turn and of individual RPCs. */
export const McpCanvasWorkStateSchema = z
  .object({
    generation: z.string().min(1).max(128),
    revision: z.number().int().nonnegative(),
    pages: z
      .array(
        z
          .object({
            pageId: z.string().min(1).max(512),
            nodeIds: z.array(z.string().min(1).max(512)).max(4096),
          })
          .strict(),
      )
      .max(128),
  })
  .strict();
export type McpCanvasWorkState = z.infer<typeof McpCanvasWorkStateSchema>;
export const DESIGN_TOOL_ACTIVITY_MEDIA_TYPE = 'application/x-ndjson';
export type DesignToolActivityItem =
  | Readonly<{ kind: 'activity'; activity: AgentCanvasActivity }>
  | Readonly<{ kind: 'work'; work: McpCanvasWorkState }>
  | Readonly<{ kind: 'result'; result: McpToolResult }>;

export function parseDesignToolActivityItem(
  value: unknown,
): DesignToolActivityItem {
  if (!isJsonObject(value)) throw new Error('Invalid design activity stream');
  if (value.kind === 'activity')
    return {
      kind: 'activity',
      activity: AgentCanvasActivitySchema.parse(value.activity),
    };
  if (value.kind === 'work')
    return { kind: 'work', work: McpCanvasWorkStateSchema.parse(value.work) };
  if (value.kind === 'result')
    return { kind: 'result', result: parseHostResult(value.result) };
  throw new Error('Invalid design activity stream');
}
