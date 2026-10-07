import { z } from 'zod';
import {
  accessLevelSchema,
  accessSourceSchema,
  resourceAccessResultSchema,
  resourceIdSchema,
  resourceRefSchema,
  resourceRevisionSchema,
  resourceTimestampSchema,
  teamRoleSchema,
  transferDestinationSchema,
  workspaceLocationSchema,
} from '../catalog/types';

export const resourceGrantSchema = z
  .object({
    id: resourceIdSchema,
    resource: resourceRefSchema,
    userId: resourceIdSchema,
    level: accessLevelSchema,
    revision: resourceRevisionSchema,
  })
  .strict();
export type ResourceGrant = z.infer<typeof resourceGrantSchema>;
export const resourceInviteSchema = z
  .object({
    id: resourceIdSchema,
    resource: resourceRefSchema,
    email: z.string().email(),
    level: accessLevelSchema,
    teamRole: teamRoleSchema.nullable(),
    status: z.enum(['pending', 'accepted', 'canceled', 'expired']),
    expiresAt: resourceTimestampSchema,
    createdAt: resourceTimestampSchema,
    invitedBy: resourceIdSchema,
  })
  .strict();
export type ResourceInvite = z.infer<typeof resourceInviteSchema>;
export const resourceLinkModeSchema = z.enum([
  'restricted',
  'any-authenticated-with-link',
]);
export const resourceLinkSchema = z
  .object({
    resource: resourceRefSchema,
    mode: resourceLinkModeSchema,
    level: accessLevelSchema,
    revision: resourceRevisionSchema,
    url: z.string(),
  })
  .strict();
export type ResourceLink = z.infer<typeof resourceLinkSchema>;
export const accessRequestSchema = z
  .object({
    id: resourceIdSchema,
    resource: resourceRefSchema,
    userId: resourceIdSchema,
    level: accessLevelSchema,
    status: z.enum(['pending', 'approved', 'denied']),
    createdAt: resourceTimestampSchema,
    resolvedAt: resourceTimestampSchema.nullable(),
  })
  .strict();
export type AccessRequest = z.infer<typeof accessRequestSchema>;
export const resourceSharingSnapshotSchema = z
  .object({
    access: resourceAccessResultSchema,
    grants: z.array(resourceGrantSchema).readonly(),
    invitations: z.array(resourceInviteSchema).readonly(),
    link: resourceLinkSchema.nullable(),
    administratorAccess: z
      .object({ teamId: resourceIdSchema, automaticView: z.literal(true) })
      .strict()
      .nullable(),
  })
  .strict();
export type ResourceSharingSnapshot = z.infer<
  typeof resourceSharingSnapshotSchema
>;
export const transferImpactSchema = z
  .object({
    resource: resourceRefSchema,
    from: z.union([
      workspaceLocationSchema,
      z.object({ kind: z.literal('team'), teamId: resourceIdSchema }).strict(),
    ]),
    to: transferDestinationSchema,
    keptGrants: z.array(resourceGrantSchema).readonly(),
    lostSources: z.array(accessSourceSchema).readonly(),
    newAdminTeamId: resourceIdSchema.nullable(),
    authorizationVersion: z.string().min(1),
  })
  .strict()
  .refine(
    (impact) =>
      (impact.resource.kind === 'project' &&
        impact.to.kind === 'team' &&
        impact.from.kind === 'team') ||
      (impact.resource.kind === 'workspace' &&
        impact.to.kind !== 'team' &&
        impact.from.kind !== 'team'),
    { message: 'Transfer destination must match the resource kind' },
  );
export type TransferImpact = z.infer<typeof transferImpactSchema>;
