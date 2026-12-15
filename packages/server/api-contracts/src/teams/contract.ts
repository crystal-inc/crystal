import { accountEmailSchema } from '../account-email';
import { oc } from '@orpc/contract';
import { z } from 'zod';
import {
  accessLevelSchema,
  idempotencyKeySchema,
  okSchema,
  pageInputSchema,
  pageSchema,
  resourceDescriptionSchema,
  resourceIdSchema,
  resourceNameSchema,
  teamRoleSchema,
} from '../catalog/types';
import {
  AvatarUploadTicketSchema,
  ImageCropSchema,
  PrepareAvatarInputSchema,
} from '../profile/avatar';
import { resourceInviteSchema } from '../sharing/types';
import {
  teamManagementSnapshotSchema,
  teamAvatarOperationStatusSchema,
  teamMemberSchema,
  teamSummarySchema,
} from './types';

export const teamIdInputSchema = z
  .object({ teamId: resourceIdSchema })
  .strict();
export const createTeamSchema = z
  .object({ name: resourceNameSchema, idempotencyKey: idempotencyKeySchema })
  .strict();
export const updateTeamSchema = teamIdInputSchema
  .extend({
    name: resourceNameSchema.optional(),
    description: resourceDescriptionSchema.optional(),
  })
  .refine(
    (input) => input.name !== undefined || input.description !== undefined,
    { message: 'Provide at least one changed field' },
  );
export const TEAM_MEMBER_SEARCH_MAX_LENGTH = 256;
const teamMemberSearchSchema = z
  .string()
  .max(TEAM_MEMBER_SEARCH_MAX_LENGTH)
  .optional();
export const listTeamMembersSchema = teamIdInputSchema.extend({
  page: pageInputSchema,
  search: teamMemberSearchSchema,
});
export const teamManagementInputSchema = teamIdInputSchema.extend({
  members: z
    .object({ page: pageInputSchema, search: teamMemberSearchSchema })
    .strict(),
  blocked: z.object({ page: pageInputSchema }).strict(),
});
export type TeamManagementInput = z.infer<typeof teamManagementInputSchema>;
export const teamMemberInputSchema = teamIdInputSchema.extend({
  memberId: resourceIdSchema,
});
export const updateTeamMemberRoleSchema = teamMemberInputSchema.extend({
  role: teamRoleSchema,
  contentAccess: accessLevelSchema,
});
export const listTeamInvitationsSchema = teamIdInputSchema.extend({
  page: pageInputSchema,
});
export const createTeamInvitationSchema = teamIdInputSchema.extend({
  email: accountEmailSchema,
  role: teamRoleSchema,
  contentAccess: accessLevelSchema,
});
export const teamInvitationInputSchema = teamIdInputSchema.extend({
  invitationId: resourceIdSchema,
});
export const transferTeamOwnershipSchema = teamIdInputSchema.extend({
  successorId: resourceIdSchema,
});
export const prepareTeamAvatarSchema = PrepareAvatarInputSchema.extend({
  teamId: resourceIdSchema,
});
export const teamAvatarOperationInputSchema = teamIdInputSchema.extend({
  operationId: PrepareAvatarInputSchema.shape.operationId,
});
export const finalizeTeamAvatarSchema = teamAvatarOperationInputSchema.extend({
  crop: ImageCropSchema,
});

export const teamsContract = {
  management: {
    get: oc
      .input(teamManagementInputSchema)
      .output(teamManagementSnapshotSchema),
  },
  list: oc.output(z.array(teamSummarySchema).readonly()),
  get: oc.input(teamIdInputSchema).output(teamSummarySchema),
  create: oc.input(createTeamSchema).output(teamSummarySchema),
  update: oc.input(updateTeamSchema).output(teamSummarySchema),
  members: {
    list: oc.input(listTeamMembersSchema).output(pageSchema(teamMemberSchema)),
    updateRole: oc.input(updateTeamMemberRoleSchema).output(teamMemberSchema),
    remove: oc.input(teamMemberInputSchema).output(okSchema),
    block: oc.input(teamMemberInputSchema).output(okSchema),
    unblock: oc.input(teamMemberInputSchema).output(okSchema),
  },
  invitations: {
    list: oc
      .input(listTeamInvitationsSchema)
      .output(pageSchema(resourceInviteSchema)),
    create: oc.input(createTeamInvitationSchema).output(resourceInviteSchema),
    resend: oc.input(teamInvitationInputSchema).output(resourceInviteSchema),
    cancel: oc.input(teamInvitationInputSchema).output(resourceInviteSchema),
  },
  leave: oc.input(teamIdInputSchema).output(okSchema),
  transferOwnership: oc
    .input(transferTeamOwnershipSchema)
    .output(teamSummarySchema),
  trash: oc.input(teamIdInputSchema).output(okSchema),
  restore: oc.input(teamIdInputSchema).output(okSchema),
  avatar: {
    prepare: oc.input(prepareTeamAvatarSchema).output(AvatarUploadTicketSchema),
    finalize: oc
      .input(finalizeTeamAvatarSchema)
      .output(teamAvatarOperationStatusSchema),
    status: oc
      .input(teamAvatarOperationInputSchema)
      .output(teamAvatarOperationStatusSchema),
    cancel: oc
      .input(teamAvatarOperationInputSchema)
      .output(teamAvatarOperationStatusSchema),
  },
};

export type TeamIdInput = z.infer<typeof teamIdInputSchema>;

export type CreateTeamInput = z.infer<typeof createTeamSchema>;

export type UpdateTeamInput = z.infer<typeof updateTeamSchema>;

export type ListTeamMembersInput = z.infer<typeof listTeamMembersSchema>;

export type TeamMemberInput = z.infer<typeof teamMemberInputSchema>;

export type UpdateTeamMemberRoleInput = z.infer<
  typeof updateTeamMemberRoleSchema
>;

export type ListTeamInvitationsInput = z.infer<
  typeof listTeamInvitationsSchema
>;

export type CreateTeamInvitationInput = z.infer<
  typeof createTeamInvitationSchema
>;

export type TeamInvitationInput = z.infer<typeof teamInvitationInputSchema>;

export type TransferTeamOwnershipInput = z.infer<
  typeof transferTeamOwnershipSchema
>;

export type PrepareTeamAvatarInput = z.infer<typeof prepareTeamAvatarSchema>;

export type TeamAvatarOperationInput = z.infer<
  typeof teamAvatarOperationInputSchema
>;

export type FinalizeTeamAvatarInput = z.infer<typeof finalizeTeamAvatarSchema>;
