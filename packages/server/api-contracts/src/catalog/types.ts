import { z } from 'zod';

export const resourceIdSchema = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[A-Za-z0-9_.:-]+$/);
export const RESOURCE_NAME_MAX_LENGTH = 256;
export const RESOURCE_DESCRIPTION_MAX_LENGTH = 2000;
export const resourceNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(RESOURCE_NAME_MAX_LENGTH);
export const resourceDescriptionSchema = z
  .string()
  .max(RESOURCE_DESCRIPTION_MAX_LENGTH)
  .nullable();
export const resourceTimestampSchema = z
  .number()
  .int()
  .min(0)
  .max(Number.MAX_SAFE_INTEGER);
export const accessLevelSchema = z.enum(['view', 'edit']);
export type AccessLevel = z.infer<typeof accessLevelSchema>;
export const teamRoleSchema = z.enum(['owner', 'admin', 'member']);
export type TeamRole = z.infer<typeof teamRoleSchema>;
export const projectAccessSchema = z.enum(['inherit', 'view', 'invited-only']);
export type ProjectAccess = z.infer<typeof projectAccessSchema>;
export const fileAccessSchema = z.enum([
  'project-default',
  'view',
  'invited-only',
]);
export type FileAccess = z.infer<typeof fileAccessSchema>;
export const resourceRefSchema = z
  .object({
    kind: z.enum(['team', 'project', 'workspace']),
    id: resourceIdSchema,
  })
  .strict();
export type ResourceRef = z.infer<typeof resourceRefSchema>;
export const workspaceLocationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('draft'), userId: resourceIdSchema }).strict(),
  z
    .object({
      kind: z.literal('project'),
      teamId: resourceIdSchema,
      projectId: resourceIdSchema,
    })
    .strict(),
]);
export type WorkspaceLocation = z.infer<typeof workspaceLocationSchema>;
export const resourceActionSchema = z.enum([
  'read',
  'create-child',
  'edit',
  'manage-access',
  'transfer',
  'trash',
  'restore',
  'export',
]);
export type ResourceAction = z.infer<typeof resourceActionSchema>;
export const resourceCapabilitiesSchema = z
  .object({
    canView: z.boolean(),
    canEdit: z.boolean(),
    canCreateChild: z.boolean(),
    canManageAccess: z.boolean(),
    canTransfer: z.boolean(),
    canTrash: z.boolean(),
    canRestore: z.boolean(),
    canExport: z.boolean(),
  })
  .strict();
export type ResourceCapabilities = z.infer<typeof resourceCapabilitiesSchema>;
export const accessSourceSchema = z
  .object({
    kind: z.enum([
      'owner',
      'admin',
      'team-default',
      'project-grant',
      'file-grant',
      'link',
    ]),
    resource: resourceRefSchema,
    level: accessLevelSchema,
  })
  .strict();
export type AccessSource = z.infer<typeof accessSourceSchema>;
export const resourceAccessResultSchema = z
  .object({
    resource: resourceRefSchema,
    capabilities: resourceCapabilitiesSchema,
    sources: z.array(accessSourceSchema).readonly(),
    authorizationVersion: z.string().min(1),
  })
  .strict();
export type ResourceAccessResult = z.infer<typeof resourceAccessResultSchema>;
export const pageInputSchema = z
  .object({
    after: z.string().nullable(),
    limit: z.number().int().min(1).max(100),
  })
  .strict();
export type PageInput = z.infer<typeof pageInputSchema>;
export type Page<T> = { items: readonly T[]; next: string | null };
export function pageSchema<T extends z.ZodType>(item: T) {
  return z
    .object({ items: z.array(item).readonly(), next: z.string().nullable() })
    .strict();
}
export const hostedCatalogBootstrapV2Schema = z
  .object({
    userId: resourceIdSchema,
    selectedTeamId: resourceIdSchema.nullable(),
    capabilities: z
      .object({ catalog: z.literal(2), teamsEnabled: z.boolean() })
      .strict(),
    /**
     * The catalog event feed's position when this bootstrap was read. A
     * client that reads the catalog after it follows `events` from here, so
     * it sees every later change without replaying the tenant's history.
     * Absent from a server that predates it.
     */
    eventSeq: resourceTimestampSchema.optional(),
  })
  .strict();
export type HostedCatalogBootstrapV2 = z.infer<
  typeof hostedCatalogBootstrapV2Schema
>;

export const resourceRevisionSchema = z
  .number()
  .int()
  .positive()
  .max(Number.MAX_SAFE_INTEGER);
export const idempotencyKeySchema = z.string().min(1).max(256);
export const okSchema = z.object({ ok: z.literal(true) }).strict();
export type Ok = z.infer<typeof okSchema>;
export const createLocationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('draft') }).strict(),
  z
    .object({ kind: z.literal('project'), projectId: resourceIdSchema })
    .strict(),
]);
export type CreateLocation = z.infer<typeof createLocationSchema>;
export const workspaceQuerySchema = z.discriminatedUnion('kind', [
  z
    .object({ kind: z.literal('recent'), teamId: resourceIdSchema.nullable() })
    .strict(),
  z
    .object({ kind: z.literal('project'), projectId: resourceIdSchema })
    .strict(),
  z.object({ kind: z.literal('drafts') }).strict(),
  z.object({ kind: z.literal('shared-with-me') }).strict(),
  z.object({ kind: z.literal('favorites') }).strict(),
]);
export type WorkspaceQuery = z.infer<typeof workspaceQuerySchema>;
const auditShape = {
  createdBy: resourceIdSchema,
  updatedBy: resourceIdSchema,
  createdAt: resourceTimestampSchema,
  updatedAt: resourceTimestampSchema,
  trashedAt: resourceTimestampSchema.nullable(),
};
export const projectRecordSchema = z
  .object({
    id: resourceIdSchema,
    teamId: resourceIdSchema,
    name: resourceNameSchema,
    description: resourceDescriptionSchema,
    sortKey: z.string(),
    ...auditShape,
    teamAccess: projectAccessSchema,
    revision: resourceRevisionSchema,
    capabilities: resourceCapabilitiesSchema,
  })
  .strict();
export type ProjectRecord = z.infer<typeof projectRecordSchema>;
export const workspaceRecordSchema = z
  .object({
    id: resourceIdSchema,
    name: resourceNameSchema,
    location: workspaceLocationSchema,
    sortKey: z.string(),
    ...auditShape,
    fileAccess: fileAccessSchema,
    revision: resourceRevisionSchema,
    capabilities: resourceCapabilitiesSchema,
  })
  .strict();
export type WorkspaceRecord = z.infer<typeof workspaceRecordSchema>;
export const workspaceSummarySchema = workspaceRecordSchema.extend({
  lastOpenedAt: resourceTimestampSchema.nullable(),
  thumbnail: z.string().nullable(),
});
export type WorkspaceSummary = z.infer<typeof workspaceSummarySchema>;
export const transferDestinationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('draft') }).strict(),
  z
    .object({ kind: z.literal('project'), projectId: resourceIdSchema })
    .strict(),
  z.object({ kind: z.literal('team'), teamId: resourceIdSchema }).strict(),
]);
export type TransferDestination = z.infer<typeof transferDestinationSchema>;
export const catalogScopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('personal') }).strict(),
  z.object({ kind: z.literal('team'), teamId: resourceIdSchema }).strict(),
]);
export type CatalogScope = z.infer<typeof catalogScopeSchema>;
export const trashEntrySchema = z
  .object({
    resource: resourceRefSchema,
    name: resourceNameSchema,
    trashedAt: resourceTimestampSchema,
    expiresAt: resourceTimestampSchema,
    capabilities: resourceCapabilitiesSchema,
  })
  .strict();
export type TrashEntry = z.infer<typeof trashEntrySchema>;
