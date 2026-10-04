import { z } from 'zod';

const id = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !value.includes('\0'));
const documentScope = {
  tenantId: id,
  documentId: id,
  scopeDigest: z.string().regex(/^[0-9a-f]{64}$/),
};
export const documentDepartureDecisionsSchema = z.array(
  z.discriminatedUnion('action', [
    z.object({ ...documentScope, action: z.literal('leave') }).strict(),
    z
      .object({
        ...documentScope,
        action: z.literal('delete'),
        sharedDeletionConfirmed: z.boolean(),
      })
      .strict(),
  ]),
);
export const teamDepartureDecisionsSchema = z.array(
  z
    .object({
      tenantId: id,
      teamId: id,
      action: z.enum(['leave', 'delete']),
    })
    .strict(),
);
export const accountDeletionRequestSchema = z
  .object({
    action: z.enum(['schedule_deletion', 'delete_now']),
    teams: teamDepartureDecisionsSchema,
    documents: documentDepartureDecisionsSchema,
  })
  .strict();
export const accountDeletionReviewSchema = z.object({
  teams: z.array(
    z.object({
      tenantId: id,
      teamId: id,
      memberCount: z.number().int().positive(),
      requiresTransfer: z.boolean(),
      canDelete: z.boolean(),
    }),
  ),
  documents: z.array(
    z.object({
      ...documentScope,
      memberCount: z.number().int().positive(),
      requiresTransfer: z.boolean(),
      canDelete: z.boolean(),
    }),
  ),
});
export type DocumentDepartureDecision = z.infer<
  typeof documentDepartureDecisionsSchema
>[number];
export type TeamDepartureDecision = z.infer<
  typeof teamDepartureDecisionsSchema
>[number];
export type AccountDeletionReview = z.infer<typeof accountDeletionReviewSchema>;
export type AccountDeletionRequest = z.infer<
  typeof accountDeletionRequestSchema
>;
