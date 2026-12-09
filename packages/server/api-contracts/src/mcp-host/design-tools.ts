import { z } from 'zod/v4';

/** Identical execution input for hosted HTTP and the native local helper. */
export const DesignToolRequestSchema = z.strictObject({
  action: z.enum(['describe', 'call', 'release']),
  connectionId: z.string().uuid(),
  documentId: z.string().min(1).max(512),
  editorContext: z.strictObject({
    pageId: z.string().nullable(),
    selectedIds: z.array(z.string()).max(256),
  }),
  name: z.string().max(100).optional(),
  args: z.record(z.string(), z.unknown()).optional(),
  callId: z.string().uuid().optional(),
  activityStream: z.boolean().optional(),
});

export type DesignToolRequest = z.infer<typeof DesignToolRequestSchema>;
