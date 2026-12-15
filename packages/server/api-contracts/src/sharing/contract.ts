import { accountEmailSchema } from '../account-email';
import { oc } from '@orpc/contract';
import { z } from 'zod';
import {
  accessLevelSchema,
  fileAccessSchema,
  pageInputSchema,
  pageSchema,
  projectAccessSchema,
  resourceAccessResultSchema,
  resourceIdSchema,
  resourceRefSchema,
} from '../catalog/types';
import {
  accessRequestSchema,
  accessRequestAvailabilitySchema,
  resourceSharingDetailsSchema,
  resourceGrantSchema,
  resourceInviteSchema,
  resourceLinkModeSchema,
  resourceLinkSchema,
  resourceSharingSnapshotSchema,
} from './types';

const projectRefSchema = z
  .object({ kind: z.literal('project'), id: resourceIdSchema })
  .strict();
const workspaceRefSchema = z
  .object({ kind: z.literal('workspace'), id: resourceIdSchema })
  .strict();
export const contentResourceRefSchema = z.union([
  projectRefSchema,
  workspaceRefSchema,
]);
export type ContentResourceRef = z.infer<typeof contentResourceRefSchema>;
const contentResourceInputSchema = z
  .object({ resource: contentResourceRefSchema })
  .strict();
export const sharingResourceInputSchema = z
  .object({ resource: resourceRefSchema })
  .strict();
export const grantResourceSchema = contentResourceInputSchema.extend({
  userId: resourceIdSchema,
  level: accessLevelSchema,
});
export const revokeResourceGrantSchema = contentResourceInputSchema.extend({
  grantId: resourceIdSchema,
});
export const updateAudienceSchema = z.union([
  z
    .object({ resource: projectRefSchema, access: projectAccessSchema })
    .strict(),
  z.object({ resource: workspaceRefSchema, access: fileAccessSchema }).strict(),
]);
export const updateResourceLinkSchema = contentResourceInputSchema.extend({
  mode: resourceLinkModeSchema,
  level: accessLevelSchema,
});
export const createResourceInvitationSchema = z
  .object({
    resource: contentResourceRefSchema,
    email: accountEmailSchema,
    level: accessLevelSchema,
  })
  .strict();
export const resourceInvitationInputSchema = contentResourceInputSchema.extend({
  invitationId: resourceIdSchema,
});
export const invitationRecipientSchema = z.union([
  z.object({ token: z.string().min(1).max(256) }).strict(),
  z.object({ invitationId: resourceIdSchema }).strict(),
]);
export const invitationAcceptanceSchema = z
  .object({
    resource: resourceRefSchema,
    status: z.enum(['accepted', 'already-accepted']),
  })
  .strict();
export type InvitationAcceptance = z.infer<typeof invitationAcceptanceSchema>;
export const createAccessRequestSchema = contentResourceInputSchema.extend({
  level: accessLevelSchema,
});
export const listAccessRequestsSchema = contentResourceInputSchema.extend({
  page: pageInputSchema,
});
export const resolveAccessRequestSchema = contentResourceInputSchema.extend({
  requestId: resourceIdSchema,
});

export const sharingContract = {
  details: oc
    .input(contentResourceInputSchema)
    .output(resourceSharingDetailsSchema),
  inspect: oc
    .input(sharingResourceInputSchema)
    .output(resourceSharingSnapshotSchema),
  grant: oc.input(grantResourceSchema).output(resourceGrantSchema),
  revoke: oc
    .input(revokeResourceGrantSchema)
    .output(resourceSharingSnapshotSchema),
  updateAudience: oc
    .input(updateAudienceSchema)
    .output(resourceAccessResultSchema),
  links: {
    update: oc.input(updateResourceLinkSchema).output(resourceLinkSchema),
  },
  invitations: {
    create: oc
      .input(createResourceInvitationSchema)
      .output(resourceInviteSchema),
    resend: oc
      .input(resourceInvitationInputSchema)
      .output(resourceInviteSchema),
    cancel: oc
      .input(resourceInvitationInputSchema)
      .output(resourceInviteSchema),
    inspect: oc.input(invitationRecipientSchema).output(resourceInviteSchema),
    accept: oc
      .input(invitationRecipientSchema)
      .output(invitationAcceptanceSchema),
  },
  accessRequests: {
    availability: oc
      .input(contentResourceInputSchema)
      .output(accessRequestAvailabilitySchema),
    create: oc.input(createAccessRequestSchema).output(accessRequestSchema),
    list: oc
      .input(listAccessRequestsSchema)
      .output(pageSchema(accessRequestSchema)),
    approve: oc.input(resolveAccessRequestSchema).output(accessRequestSchema),
    deny: oc.input(resolveAccessRequestSchema).output(accessRequestSchema),
  },
};

export type SharingResourceInput = z.infer<typeof sharingResourceInputSchema>;

export type GrantResourceInput = z.infer<typeof grantResourceSchema>;

export type RevokeResourceGrantInput = z.infer<
  typeof revokeResourceGrantSchema
>;

export type UpdateAudienceInput = z.infer<typeof updateAudienceSchema>;

export type UpdateResourceLinkInput = z.infer<typeof updateResourceLinkSchema>;

export type CreateResourceInvitationInput = z.infer<
  typeof createResourceInvitationSchema
>;

export type ResourceInvitationInput = z.infer<
  typeof resourceInvitationInputSchema
>;

export type InvitationRecipientInput = z.infer<
  typeof invitationRecipientSchema
>;

export type CreateAccessRequestInput = z.infer<
  typeof createAccessRequestSchema
>;

export type ListAccessRequestsInput = z.infer<typeof listAccessRequestsSchema>;

export type ResolveAccessRequestInput = z.infer<
  typeof resolveAccessRequestSchema
>;

export type ContentResourceInput = z.infer<typeof contentResourceInputSchema>;
