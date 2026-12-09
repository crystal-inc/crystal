import { eventIterator, oc } from '@orpc/contract';
import { z } from 'zod';
import { resourceCatalogEventSchema } from '../notifications/types';
import { transferImpactSchema } from '../sharing/types';
import {
  catalogPagePreviewsContract,
  catalogPreviewsContract,
} from './preview';
import {
  catalogScopeSchema,
  createLocationSchema,
  fileAccessSchema,
  hostedCatalogBootstrapV2Schema,
  idempotencyKeySchema,
  okSchema,
  pageInputSchema,
  pageSchema,
  projectAccessSchema,
  projectRecordSchema,
  resourceDescriptionSchema,
  resourceIdSchema,
  resourceNameSchema,
  resourceRefSchema,
  resourceTimestampSchema,
  transferDestinationSchema,
  trashEntrySchema,
  workspaceQuerySchema,
  workspaceRecordSchema,
  workspaceSummarySchema,
} from './types';

export const catalogPageInputSchema = z
  .object({ page: pageInputSchema })
  .strict();
export const catalogProjectIdInputSchema = z
  .object({ projectId: resourceIdSchema })
  .strict();
export const catalogWorkspaceIdInputSchema = z
  .object({ workspaceId: resourceIdSchema })
  .strict();
export const listCatalogProjectsSchema = z.union([
  catalogPageInputSchema.extend({ teamId: resourceIdSchema }),
  catalogPageInputSchema.extend({ kind: z.literal('shared-with-me') }),
]);
export const createCatalogProjectSchema = z
  .object({
    id: resourceIdSchema,
    name: resourceNameSchema,
    teamId: resourceIdSchema,
    idempotencyKey: idempotencyKeySchema,
  })
  .strict();
export const updateCatalogProjectSchema = catalogProjectIdInputSchema
  .extend({
    name: resourceNameSchema.optional(),
    description: resourceDescriptionSchema.optional(),
    sortKey: z.string().optional(),
    teamAccess: projectAccessSchema.optional(),
  })
  .refine(
    (input) =>
      input.name !== undefined ||
      input.description !== undefined ||
      input.sortKey !== undefined ||
      input.teamAccess !== undefined,
    { message: 'Provide at least one changed field' },
  );
export const listCatalogWorkspacesSchema = catalogPageInputSchema.extend({
  query: workspaceQuerySchema,
});
export const createCatalogWorkspaceSchema = z
  .object({
    id: resourceIdSchema,
    name: resourceNameSchema,
    location: createLocationSchema,
    idempotencyKey: idempotencyKeySchema,
  })
  .strict();
export const renameCatalogWorkspaceSchema =
  catalogWorkspaceIdInputSchema.extend({ name: resourceNameSchema });
export const updateCatalogWorkspaceAccessSchema =
  catalogWorkspaceIdInputSchema.extend({ fileAccess: fileAccessSchema });
export const setWorkspaceFavoriteSchema = catalogWorkspaceIdInputSchema.extend({
  favorite: z.boolean(),
});
export const setCurrentTeamSchema = z
  .object({ teamId: resourceIdSchema.nullable() })
  .strict();
export const recordWorkspaceVisitSchema = catalogWorkspaceIdInputSchema.extend({
  at: resourceTimestampSchema,
});
const transferInputSchema = z
  .object({
    resource: resourceRefSchema,
    destination: transferDestinationSchema,
  })
  .strict();
const validTransfer = (input: z.infer<typeof transferInputSchema>) =>
  (input.resource.kind === 'project' && input.destination.kind === 'team') ||
  (input.resource.kind === 'workspace' && input.destination.kind !== 'team');
export const transferPreviewSchema = transferInputSchema.refine(validTransfer, {
  message: 'Transfer destination must match the resource kind',
});
export const transferCommitSchema = transferInputSchema
  .extend({ expectedVersion: z.string().min(1) })
  .refine(validTransfer, {
    message: 'Transfer destination must match the resource kind',
  });
export const listCatalogTrashSchema = catalogPageInputSchema.extend({
  scope: catalogScopeSchema,
});
export const catalogResourceInputSchema = z
  .object({ resource: resourceRefSchema })
  .strict();
/**
 * `sinceSeq` resumes after a known position. Without it the feed starts at
 * its current position: only changes from now on, for a subscriber that reads
 * current state itself once connected.
 */
export const catalogEventsInputSchema = z
  .object({ sinceSeq: resourceTimestampSchema.optional() })
  .strict();

export const catalogContract = {
  bootstrap: oc.output(hostedCatalogBootstrapV2Schema),
  projects: {
    list: oc
      .input(listCatalogProjectsSchema)
      .output(pageSchema(projectRecordSchema)),
    get: oc.input(catalogProjectIdInputSchema).output(projectRecordSchema),
    create: oc.input(createCatalogProjectSchema).output(projectRecordSchema),
    update: oc.input(updateCatalogProjectSchema).output(projectRecordSchema),
  },
  workspaces: {
    get: oc.input(catalogWorkspaceIdInputSchema).output(workspaceSummarySchema),
    list: oc
      .input(listCatalogWorkspacesSchema)
      .output(pageSchema(workspaceSummarySchema)),
    create: oc
      .input(createCatalogWorkspaceSchema)
      .output(workspaceRecordSchema),
    rename: oc
      .input(renameCatalogWorkspaceSchema)
      .output(workspaceRecordSchema),
    updateAccess: oc
      .input(updateCatalogWorkspaceAccessSchema)
      .output(workspaceRecordSchema),
  },
  drafts: oc
    .input(catalogPageInputSchema)
    .output(pageSchema(workspaceSummarySchema)),
  sharedWithMe: oc
    .input(catalogPageInputSchema)
    .output(pageSchema(workspaceSummarySchema)),
  favorites: {
    list: oc
      .input(catalogPageInputSchema)
      .output(pageSchema(workspaceSummarySchema)),
    set: oc.input(setWorkspaceFavoriteSchema).output(okSchema),
  },
  preferences: {
    setCurrentTeam: oc.input(setCurrentTeamSchema).output(okSchema),
  },
  visits: { record: oc.input(recordWorkspaceVisitSchema).output(okSchema) },
  transfers: {
    preview: oc.input(transferPreviewSchema).output(transferImpactSchema),
    commit: oc
      .input(transferCommitSchema)
      .output(z.union([projectRecordSchema, workspaceRecordSchema])),
  },
  trash: {
    list: oc.input(listCatalogTrashSchema).output(pageSchema(trashEntrySchema)),
    move: oc.input(catalogResourceInputSchema).output(okSchema),
    restore: oc.input(catalogResourceInputSchema).output(okSchema),
  },
  events: oc
    .input(catalogEventsInputSchema)
    .output(eventIterator(resourceCatalogEventSchema)),
  previews: catalogPreviewsContract,
  pagePreviews: catalogPagePreviewsContract,
};

export type CatalogPageInput = z.infer<typeof catalogPageInputSchema>;

export type CatalogProjectIdInput = z.infer<typeof catalogProjectIdInputSchema>;

export type CatalogWorkspaceIdInput = z.infer<
  typeof catalogWorkspaceIdInputSchema
>;

export type ListCatalogProjectsInput = z.infer<
  typeof listCatalogProjectsSchema
>;

export type CreateCatalogProjectInput = z.infer<
  typeof createCatalogProjectSchema
>;

export type UpdateCatalogProjectInput = z.infer<
  typeof updateCatalogProjectSchema
>;

export type ListCatalogWorkspacesInput = z.infer<
  typeof listCatalogWorkspacesSchema
>;

export type CreateCatalogWorkspaceInput = z.infer<
  typeof createCatalogWorkspaceSchema
>;

export type RenameCatalogWorkspaceInput = z.infer<
  typeof renameCatalogWorkspaceSchema
>;

export type UpdateCatalogWorkspaceAccessInput = z.infer<
  typeof updateCatalogWorkspaceAccessSchema
>;

export type SetWorkspaceFavoriteInput = z.infer<
  typeof setWorkspaceFavoriteSchema
>;

export type SetCurrentTeamInput = z.infer<typeof setCurrentTeamSchema>;

export type RecordWorkspaceVisitInput = z.infer<
  typeof recordWorkspaceVisitSchema
>;

export type TransferPreviewInput = z.infer<typeof transferPreviewSchema>;

export type TransferCommitInput = z.infer<typeof transferCommitSchema>;

export type ListCatalogTrashInput = z.infer<typeof listCatalogTrashSchema>;

export type CatalogResourceInput = z.infer<typeof catalogResourceInputSchema>;

export type CatalogEventsInput = z.infer<typeof catalogEventsInputSchema>;
