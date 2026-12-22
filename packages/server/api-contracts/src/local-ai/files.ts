import { z } from 'zod';

export const LocalFilePathSchema = z
  .string()
  // The host checks file grants and binary provenance. Only absolute local
  // paths cross this boundary, never UNC hosts, device names or drive-relative paths.
  .refine(
    (value) =>
      (value.startsWith('/') && !value.startsWith('//')) ||
      /^[a-zA-Z]:[\\/][^:]*$/.test(value),
  )
  .max(4096)
  .refine((value) => !value.includes('\0'));
export const AgentLocalFileSchema = z
  .object({
    deviceId: z.string().min(1).max(512),
    path: LocalFilePathSchema,
    name: z.string().min(1).max(255),
    mediaType: z.string().min(1).max(128),
    byteLength: z.number().int().nonnegative().safe(),
    modifiedAt: z
      .number()
      .finite()
      .min(-8_640_000_000_000_000)
      .max(8_640_000_000_000_000),
  })
  .strict();
export type AgentLocalFile = z.infer<typeof AgentLocalFileSchema>;

/** Local IPC only: registration is admitted by the native picker permission scope. */
export const LocalFileRequestSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('register'),
      path: LocalFilePathSchema,
      kind: z.enum(['file', 'directory']).optional(),
    })
    .strict(),
  z
    .object({
      action: z.enum(['resolve', 'open']),
      path: LocalFilePathSchema,
      workspaceId: z.string().min(1).max(512),
    })
    .strict(),
]);
export type LocalFileRequest = z.infer<typeof LocalFileRequestSchema>;

export const LocalFilePreviewSchema = z
  .object({
    file: AgentLocalFileSchema,
    token: z.string().uuid().optional(),
    canOpenExternally: z.boolean().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.file.mediaType === 'inode/directory') {
      if (value.token !== undefined || value.canOpenExternally === true)
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Directory context has no preview or open authority',
        });
    } else if (value.token === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['token'],
        message: 'File preview token is required',
      });
    }
  });
