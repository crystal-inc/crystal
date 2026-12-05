import { z } from 'zod/v4';

const canvasId = z.string().min(1).max(512);

export const ReadyForDevInputSchema = z.strictObject({
  pageId: canvasId,
  nodeIds: z.array(canvasId).min(1).max(256),
  readyForDev: z.boolean(),
});
export type ReadyForDevInput = z.infer<typeof ReadyForDevInputSchema>;

export const ReadyForDevResultSchema = z.strictObject({
  pageId: canvasId,
  frames: z
    .array(
      z.strictObject({
        nodeId: canvasId,
        name: z.string().max(200),
        readyForDev: z.boolean(),
        changed: z.boolean(),
      }),
    )
    .max(256),
});
export type ReadyForDevResult = z.infer<typeof ReadyForDevResultSchema>;

const codeWorkActivityPrefix = 'code-work:';

export function codeWorkActivityId(toolCallId: string): string {
  return (
    codeWorkActivityPrefix +
    toolCallId.slice(0, 512 - codeWorkActivityPrefix.length)
  );
}

export function isCodeWorkActivityId(activityId: string): boolean {
  return activityId.startsWith(codeWorkActivityPrefix);
}
