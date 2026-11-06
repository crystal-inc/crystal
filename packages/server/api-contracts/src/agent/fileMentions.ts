import { z } from 'zod';
import { LocalFilePathSchema } from '../local-ai/files';

/** A short, message-scoped alias; the source retains the file's durable identity. */
export const AgentFileMentionSchema = z
  .object({
    id: z.string().regex(/^F[1-9][0-9]{0,2}$/),
    name: z.string().min(1).max(255),
    kind: z.enum(['image', 'file', 'folder', 'link']),
    source: z.discriminatedUnion('kind', [
      z
        .object({ kind: z.literal('local-file'), path: LocalFilePathSchema })
        .strict(),
      z
        .object({
          kind: z.literal('attachment'),
          attachmentId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
        })
        .strict(),
    ]),
  })
  .strict();
export type AgentFileMention = z.infer<typeof AgentFileMentionSchema>;
