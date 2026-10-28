import { z } from 'zod';
import { AgentLocalFileSchema } from '../local-ai/files';

export const AgentImageAssetRefSchema = z
  .string()
  .regex(/^sha256:[0-9a-f]{64}$/);
export const AgentArtifactIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9:_-]{1,256}$/);

/** Owned results are independent of the tool that produced or inspected them. */
export const AgentArtifactSchema = z.discriminatedUnion('kind', [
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
