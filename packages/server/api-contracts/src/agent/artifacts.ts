import { z } from 'zod';
import { PersistedAgentChatComponentSchema } from './compatibility/index';
import { AgentLocalFileSchema } from '../local-ai/files';

export const AgentImageAssetRefSchema = z
  .string()
  .regex(/^sha256:[0-9a-f]{64}$/);
export const AgentArtifactIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9:_-]{1,256}$/);

/** Bridge the tool component's Zod 4 schema into the Zod 3 RPC contract. */
const AgentUiArtifactSchema = z
  .object({
    kind: z.literal('ui'),
    id: AgentArtifactIdSchema,
    references: z.array(z.string().min(1).max(4096)).max(4).readonly(),
  })
  .passthrough()
  .transform(({ kind, id, references, ...component }, context) => {
    // The RPC contract uses Zod 3; tool JSON Schema uses Zod 4.
    // Validate the component with its owner without duplicating its fields.
    const parsed = PersistedAgentChatComponentSchema.safeParse(component);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: issue.path.map((part) =>
            typeof part === 'symbol' ? String(part) : part,
          ),
          message: issue.message,
        });
      }
      return z.NEVER;
    }
    return { kind, id, references, ...parsed.data };
  });

/** Owned results are independent of the tool that produced or inspected them. */
export const AgentArtifactSchema = z.union([
  AgentUiArtifactSchema,
  z
    .object({
      kind: z.literal('file'),
      id: AgentArtifactIdSchema,
      file: AgentLocalFileSchema.pick({ path: true, deviceId: true }),
      references: z.array(z.string().min(1).max(4096)).max(4).readonly(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('image'),
      id: AgentArtifactIdSchema,
      assetRef: AgentImageAssetRefSchema,
      /** Exact references supplied with the result. */
      references: z.array(z.string().min(1).max(4096)).max(4).readonly(),
    })
    .strict(),
]);
export type AgentArtifact = z.infer<typeof AgentArtifactSchema>;

export function agentArtifactUri(id: string): string {
  return `artifact:${id}`;
}
