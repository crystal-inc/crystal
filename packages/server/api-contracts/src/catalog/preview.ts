import { oc } from '@orpc/contract';
import { z } from 'zod';
import { resourceIdSchema, resourceTimestampSchema } from './types';

export const workspacePreviewPresetSchema = z.literal('workspace-card-v1');
export type WorkspacePreviewPreset = z.infer<
  typeof workspacePreviewPresetSchema
>;
export const workspacePreviewStatusSchema = z.enum([
  'fresh',
  'stale',
  'generating',
  'failed',
]);
export type WorkspacePreviewStatus = z.infer<
  typeof workspacePreviewStatusSchema
>;
const opaqueReferenceSchema = z.string().min(1);
const previewDimensionSchema = z
  .number()
  .int()
  .positive()
  .max(Number.MAX_SAFE_INTEGER);
export const workspacePreviewLeaseSchema = z
  .object({
    id: opaqueReferenceSchema,
    workspaceId: resourceIdSchema,
    sourceRevision: opaqueReferenceSchema,
    firstPageId: resourceIdSchema.nullable(),
    expiresAt: resourceTimestampSchema,
  })
  .strict();
export type WorkspacePreviewLease = z.infer<typeof workspacePreviewLeaseSchema>;
export const workspacePreviewManifestSchema = z
  .object({
    workspaceId: resourceIdSchema,
    preset: workspacePreviewPresetSchema,
    rendererVersion: opaqueReferenceSchema,
    width: previewDimensionSchema,
    height: previewDimensionSchema,
    targetRevision: opaqueReferenceSchema.nullable(),
    renderedRevision: opaqueReferenceSchema.nullable(),
    firstPageId: resourceIdSchema.nullable(),
    reference: opaqueReferenceSchema.nullable(),
    status: workspacePreviewStatusSchema,
    generatedAt: resourceTimestampSchema.nullable(),
    lastFailureAt: resourceTimestampSchema.nullable(),
    lease: workspacePreviewLeaseSchema.nullable(),
  })
  .strict()
  .refine(
    (manifest) =>
      manifest.lease === null ||
      manifest.lease.workspaceId === manifest.workspaceId,
    {
      message: 'Preview lease must belong to the manifest workspace',
      path: ['lease', 'workspaceId'],
    },
  );
export type WorkspacePreviewManifest = z.infer<
  typeof workspacePreviewManifestSchema
>;
export const WORKSPACE_PREVIEW_MAX_ASSET_BYTES = 1024 * 1024;
// Require canonical padding and zero unused bits, as well as a decoded byte bound.
const previewBase64Schema = z
  .string()
  .max(4 * Math.ceil(WORKSPACE_PREVIEW_MAX_ASSET_BYTES / 3))
  .regex(
    /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/][AQgw]==|[A-Za-z0-9+/]{2}[AEIMQUYcgkosw048]=)?$/,
  )
  .refine(
    (value) =>
      (value.length / 4) * 3 -
        (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0) <=
      WORKSPACE_PREVIEW_MAX_ASSET_BYTES,
  );
export const workspacePreviewAssetSchema = z
  .object({
    bytesBase64: previewBase64Schema,
    mimeType: z.literal('image/jpeg'),
  })
  .strict();
export type WorkspacePreviewAsset = z.infer<typeof workspacePreviewAssetSchema>;
export const getPreviewManifestSchema = z
  .object({ workspaceId: resourceIdSchema, at: resourceTimestampSchema })
  .strict();
export const getPreviewManifestsSchema = z
  .object({
    workspaceIds: z.array(resourceIdSchema).max(100),
    at: resourceTimestampSchema,
  })
  .strict();
export const readPreviewAssetSchema = z
  .object({ reference: opaqueReferenceSchema })
  .strict();
export const markPreviewStaleSchema = z
  .object({
    workspaceId: resourceIdSchema,
    sourceRevision: opaqueReferenceSchema,
    firstPageId: resourceIdSchema.nullable(),
    rendererVersion: opaqueReferenceSchema,
    preset: workspacePreviewPresetSchema,
    width: previewDimensionSchema,
    height: previewDimensionSchema,
    at: resourceTimestampSchema,
  })
  .strict();
export const beginPreviewGenerationSchema = z
  .object({
    workspaceId: resourceIdSchema,
    sourceRevision: opaqueReferenceSchema,
    firstPageId: resourceIdSchema.nullable(),
    at: resourceTimestampSchema,
    leaseMs: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  })
  .strict();
export const failPreviewGenerationSchema = z
  .object({ lease: workspacePreviewLeaseSchema, at: resourceTimestampSchema })
  .strict();
export const commitPreviewGenerationSchema = failPreviewGenerationSchema.extend(
  { asset: workspacePreviewAssetSchema },
);
export const catalogPreviewsContract = {
  getManifest: oc
    .input(getPreviewManifestSchema)
    .output(workspacePreviewManifestSchema.nullable()),
  getManifests: oc
    .input(getPreviewManifestsSchema)
    .output(z.array(workspacePreviewManifestSchema.nullable())),
  readAsset: oc
    .input(readPreviewAssetSchema)
    .output(workspacePreviewAssetSchema.nullable()),
  markStale: oc
    .input(markPreviewStaleSchema)
    .output(workspacePreviewManifestSchema),
  beginGeneration: oc
    .input(beginPreviewGenerationSchema)
    .output(workspacePreviewLeaseSchema.nullable()),
  commitGeneration: oc
    .input(commitPreviewGenerationSchema)
    .output(workspacePreviewManifestSchema.nullable()),
  failGeneration: oc
    .input(failPreviewGenerationSchema)
    .output(workspacePreviewManifestSchema.nullable()),
};

/** The per-page picture a file's page picker shows; rendered by the server, never written by a client. */
export const pagePreviewPresetSchema = z.literal('page-card-v1');
export const PAGE_PREVIEW_RECORDS_MAX = 500;
const pagePreviewPageIdSchema = z.string().min(1).max(256);
export const pagePreviewRecordSchema = z
  .object({
    workspaceId: resourceIdSchema,
    pageId: pagePreviewPageIdSchema,
    preset: pagePreviewPresetSchema,
    fingerprint: opaqueReferenceSchema,
    reference: opaqueReferenceSchema,
    width: z.literal(720),
    height: z.literal(450),
    incomplete: z.boolean(),
    renderedAt: resourceTimestampSchema,
  })
  .strict();
export type PagePreviewRecord = z.infer<typeof pagePreviewRecordSchema>;
export const listPagePreviewsSchema = z
  .object({ workspaceId: resourceIdSchema })
  .strict();
export const catalogPagePreviewsContract = {
  list: oc
    .input(listPagePreviewsSchema)
    .output(z.array(pagePreviewRecordSchema).max(PAGE_PREVIEW_RECORDS_MAX)),
  readAsset: oc
    .input(readPreviewAssetSchema)
    .output(workspacePreviewAssetSchema.nullable()),
};

export type ListPagePreviewsInput = z.infer<typeof listPagePreviewsSchema>;

export type GetPreviewManifestInput = z.infer<typeof getPreviewManifestSchema>;

export type GetPreviewManifestsInput = z.infer<
  typeof getPreviewManifestsSchema
>;

export type ReadPreviewAssetInput = z.infer<typeof readPreviewAssetSchema>;

export type MarkPreviewStaleInput = z.infer<typeof markPreviewStaleSchema>;

export type BeginPreviewGenerationInput = z.infer<
  typeof beginPreviewGenerationSchema
>;

export type FailPreviewGenerationInput = z.infer<
  typeof failPreviewGenerationSchema
>;

export type CommitPreviewGenerationInput = z.infer<
  typeof commitPreviewGenerationSchema
>;
