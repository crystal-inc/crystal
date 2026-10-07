import { z } from 'zod';
import {
  resourceIdSchema,
  resourceRefSchema,
  resourceTimestampSchema,
} from '../catalog/types';

export const notificationRecordSchema = z
  .object({
    id: resourceIdSchema,
    kind: z.enum([
      'invitation',
      'access-request',
      'access-request-result',
      'membership-changed',
      'sharing-changed',
    ]),
    resource: resourceRefSchema.nullable(),
    invitationId: resourceIdSchema.nullable(),
    readAt: resourceTimestampSchema.nullable(),
    createdAt: resourceTimestampSchema,
  })
  .strict();
export type NotificationRecord = z.infer<typeof notificationRecordSchema>;
export const resourceChangeSchema = z
  .object({
    seq: resourceTimestampSchema,
    kind: z.enum(['changed', 'access-changed', 'removed']),
    resource: resourceRefSchema,
  })
  .strict();
export type ResourceChange = z.infer<typeof resourceChangeSchema>;
export const resourceCatalogEventSchema = z.union([
  resourceChangeSchema,
  z
    .object({
      seq: resourceTimestampSchema,
      kind: z.literal('resync-required'),
    })
    .strict(),
]);
export type ResourceCatalogEvent = z.infer<typeof resourceCatalogEventSchema>;
export const teamActivityEventSchema = z
  .object({
    seq: resourceTimestampSchema,
    kind: z.string(),
    resource: resourceRefSchema,
    actorId: resourceIdSchema.nullable(),
    createdAt: resourceTimestampSchema,
  })
  .strict();
export type TeamActivityEvent = z.infer<typeof teamActivityEventSchema>;
