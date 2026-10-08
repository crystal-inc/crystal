import { z } from 'zod';
import {
  accessLevelSchema,
  resourceCapabilitiesSchema,
  resourceDescriptionSchema,
  resourceIdSchema,
  resourceNameSchema,
  resourceRevisionSchema,
  resourceTimestampSchema,
  teamRoleSchema,
} from '../catalog/types';

export const avatarReferenceSchema = z
  .object({ url: z.string(), revision: z.string() })
  .strict();
export type AvatarReference = z.infer<typeof avatarReferenceSchema>;
export const teamSummarySchema = z
  .object({
    id: resourceIdSchema,
    name: resourceNameSchema,
    description: resourceDescriptionSchema,
    avatar: avatarReferenceSchema.nullable(),
    // Historical creator attribution can be unknown; membership supplies authority.
    createdBy: resourceIdSchema.nullable(),
    createdAt: resourceTimestampSchema,
    updatedAt: resourceTimestampSchema,
    role: teamRoleSchema,
    contentAccess: accessLevelSchema,
    capabilities: resourceCapabilitiesSchema,
    authority: z.literal('hosted'),
    revision: resourceRevisionSchema,
  })
  .strict();
export type TeamSummary = z.infer<typeof teamSummarySchema>;
export const teamMemberSchema = z
  .object({
    userId: resourceIdSchema,
    displayName: z.string().nullable(),
    avatar: avatarReferenceSchema.nullable(),
    email: z.string().email().nullable(),
    role: teamRoleSchema,
    contentAccess: accessLevelSchema,
    joinedAt: resourceTimestampSchema,
  })
  .strict();
export type TeamMember = z.infer<typeof teamMemberSchema>;
export const teamAvatarOperationStatusSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('pending') }).strict(),
  z.object({ state: z.literal('published'), team: teamSummarySchema }).strict(),
  z.object({ state: z.enum(['cancelled', 'expired', 'rejected']) }).strict(),
]);
export type TeamAvatarOperationStatus = z.infer<
  typeof teamAvatarOperationStatusSchema
>;
