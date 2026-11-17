import { z } from 'zod/v4';

const projectId = z.string().min(1).max(200);
const identity = z.string().min(1).max(512);
const node = z.strictObject({
  kind: z.literal('node'),
  pageId: identity,
  nodeId: identity,
});
const token = z.strictObject({ kind: z.literal('token'), tokenId: identity });
export const CodeSyncDesignSchema = z.discriminatedUnion('kind', [node, token]);
export type CodeSyncDesign = z.infer<typeof CodeSyncDesignSchema>;

const agentDesign = z.union([
  node,
  token,
  z.strictObject({ kind: z.literal('token'), setId: identity, path: identity }),
]);
export type AgentCodeSyncDesign = z.infer<typeof agentDesign>;

const forbiddenPathCharacter = /[<>:"\\|?*\u0000-\u001f\u007f]/;
const file = z
  .string()
  .min(1)
  .max(1024)
  .refine(
    (path) =>
      path
        .split('/')
        .every(
          (part) =>
            part.length > 0 &&
            part.length <= 255 &&
            !forbiddenPathCharacter.test(part) &&
            !/[. ]$/.test(part) &&
            part.toLowerCase() !== '.git',
        ),
    'Use a folder-relative file path without dot segments.',
  );
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
const verification = z.enum(['matches', 'differs']);
const comparisonMethod = z.enum([
  'visual_comparison',
  'source_comparison',
  'behavior_check',
]);
const reason = z.string().trim().min(1).max(160).optional();
export const CodeSyncMappingSchema = z.strictObject({
  targetId: z.string().trim().min(1).max(200),
  location: z.string().trim().min(1).max(512),
  files: z
    .array(file)
    .min(1)
    .max(32)
    .refine(
      (files) => new Set(files).size === files.length,
      'Each tracked file must be unique.',
    ),
});
export const CodeSyncTargetSchema = CodeSyncMappingSchema.extend({
  verification: verification.optional(),
  method: z.union([comparisonMethod, z.enum(['agent', 'manual'])]).optional(),
  reason,
});
export type CodeSyncTarget = z.infer<typeof CodeSyncTargetSchema>;

const getSync = z.strictObject({
  action: z.literal('get_sync'),
  projectId,
  design: agentDesign,
});
const saveSync = z.strictObject({
  action: z.literal('save_sync'),
  projectId,
  design: agentDesign,
  ...CodeSyncMappingSchema.shape,
  verification: verification.optional(),
  method: comparisonMethod.optional(),
  reason,
});
const removeSync = z.strictObject({
  action: z.literal('remove_sync'),
  projectId,
  design: agentDesign,
  targetId: CodeSyncTargetSchema.shape.targetId,
});

export const agentCodeSyncActions = [getSync, saveSync, removeSync] as const;
export const codeSyncActions = [
  getSync.extend({
    design: CodeSyncDesignSchema,
    designFingerprint: fingerprint.nullable().optional(),
  }),
  saveSync.extend({
    design: CodeSyncDesignSchema,
    designFingerprint: fingerprint,
  }),
  removeSync.extend({ design: CodeSyncDesignSchema }),
] as const;
export const CodeSyncListInputSchema = z.strictObject({
  action: z.literal('list_sync'),
  projectId,
  reconcile: z.boolean().optional(),
});
const codeSyncDesignObservation = z.strictObject({
  design: CodeSyncDesignSchema,
  designFingerprint: fingerprint.nullable(),
});
export const CodeSyncObserveInputSchema = z.strictObject({
  action: z.literal('observe_sync'),
  projectId,
  observations: z.array(codeSyncDesignObservation).min(1).max(128),
});

export const CodeSyncReasonSchema = z.enum([
  'changed_design',
  'design_missing',
  'changed_code',
  'missing_file',
  'unavailable',
  'differs',
  'unverified',
]);
export type CodeSyncReason = z.infer<typeof CodeSyncReasonSchema>;
const codeSyncResultTarget = CodeSyncTargetSchema.extend({
  reasonCode: CodeSyncReasonSchema.optional(),
});

export const CodeSyncResultSchema = z.strictObject({
  status: z.enum(['in_sync', 'out_of_sync']).nullable(),
  reasonCode: CodeSyncReasonSchema.optional(),
  targets: z.array(codeSyncResultTarget).max(16),
});
export type CodeSyncResult = z.infer<typeof CodeSyncResultSchema>;
export const CodeSyncListResultSchema = z.strictObject({
  sync: z.array(CodeSyncResultSchema.extend({ design: CodeSyncDesignSchema })),
});
export type CodeSyncListResult = z.infer<typeof CodeSyncListResultSchema>;

/** A node retains its identity if it moves to a different page. */
export function codeSyncDesignKey(design: CodeSyncDesign) {
  return design.kind === 'node'
    ? `node:${design.nodeId}`
    : `token:${design.tokenId}`;
}
