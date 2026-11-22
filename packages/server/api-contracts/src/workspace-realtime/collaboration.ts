import { z } from 'zod';

export const COLLABORATION_PROTOCOL_VERSION = 1 as const;
export const MAX_COLLABORATION_STATE_BYTES = 256 * 1024;
export const MAX_COLLABORATION_PARTICIPANTS = 64;
/** How many overrides, ghosts, hides, reparents and reorders one gesture may carry. */
export const MAX_COLLABORATION_PREVIEW_ENTRIES = 4096;
/** How many selected nodes one view may share; a publisher over it shares none. */
export const MAX_COLLABORATION_SELECTED_NODES = 1024;
export const COLLABORATION_LEASE_MS = 45_000;
const id = z.string().regex(/^[A-Za-z0-9_-][A-Za-z0-9._:-]{0,511}$/);
const seq = z.number().int().nonnegative().safe();
const digest = z.string().regex(/^sha256:[0-9a-f]{64}$/);
export type CollaborationJson =
  | null
  | boolean
  | number
  | string
  | CollaborationJson[]
  | { [key: string]: CollaborationJson };

/** A bounded JSON tree; validate iteratively before projection or recursive consumer decoding. */
const json = z
  .unknown()
  .superRefine((value, context) => {
    const pending = [{ value, depth: 0 }];
    let count = 0;
    while (pending.length) {
      const item = pending.pop()!;
      if (++count > 20_000 || item.depth > 16) {
        context.addIssue({
          code: 'custom',
          message: 'Preview JSON exceeds its complexity budget',
        });
        return;
      }
      const current = item.value;
      if (current === null || typeof current === 'boolean') continue;
      if (typeof current === 'number' && Number.isFinite(current)) continue;
      if (typeof current === 'string' && current.length <= 16_384) continue;
      if (Array.isArray(current)) {
        for (const child of current)
          pending.push({ value: child, depth: item.depth + 1 });
        continue;
      }
      if (
        current &&
        typeof current === 'object' &&
        Object.getPrototypeOf(current) === Object.prototype
      ) {
        for (const [key, child] of Object.entries(current)) {
          if (
            key.length > 512 ||
            key === '__proto__' ||
            key === 'constructor' ||
            key === 'prototype'
          ) {
            context.addIssue({
              code: 'custom',
              message: 'Invalid preview key',
            });
            return;
          }
          pending.push({ value: child, depth: item.depth + 1 });
        }
        continue;
      }
      context.addIssue({
        code: 'custom',
        message: 'Preview values must be finite JSON',
      });
      return;
    }
  })
  .transform((value) => value as CollaborationJson);
const components = z.record(z.string().min(1).max(512), json);
export const CollaborationGestureAssociationSchema = z
  .object({ viewId: id, gestureId: id })
  .strict();
export const CollaborationReceiptSchema = z
  .object({
    connectionId: id,
    viewId: id,
    gestureId: id,
    updateId: id,
    generation: seq,
    serverSeq: seq,
    stateHash: digest,
  })
  .strict();
const sceneShape = {
  overrides: z.record(id, components),
  ghosts: z
    .array(
      z
        .object({
          id,
          type: z.string().min(1).max(128),
          name: z.string().max(512),
          parentId: id.nullable(),
          components,
          index: z.string().max(512).optional(),
        })
        .strict(),
    )
    .max(4096)
    .optional(),
  hiddenIds: z.array(id).max(4096).optional(),
  reparents: z
    .array(
      z
        .object({
          nodeId: id,
          parentId: id.nullable(),
          index: z.string().max(512).optional(),
        })
        .strict(),
    )
    .max(4096)
    .optional(),
  reorders: z
    .array(z.object({ nodeId: id, order: z.string().max(512) }).strict())
    .max(4096)
    .optional(),
};
export const CollaborationSceneFrameSchema = z.object(sceneShape).strict();
export const CollaborationGestureSchema = z
  .object({
    id,
    seq,
    kind: z.string().min(1).max(64),
    ...sceneShape,
    /** Parent-local sparse patches can accompany world-space gesture movement. */
    sceneOverrides: z.record(id, components).optional(),
    /** One authored gesture and receipt may cover consumers on several pages. */
    pageScenes: z
      .array(
        z.object({ pageId: id, scene: CollaborationSceneFrameSchema }).strict(),
      )
      .max(64)
      .optional(),
    /** Only the server may attach a durable receipt. */
    finishing: CollaborationReceiptSchema.optional(),
  })
  .strict()
  .superRefine((gesture, context) => {
    const frames = [
      gesture,
      ...(gesture.pageScenes ?? []).map(({ scene }) => scene),
    ];
    const count = frames.reduce(
      (sum, frame) =>
        sum +
        Object.keys(frame.overrides).length +
        (frame.ghosts?.length ?? 0) +
        (frame.hiddenIds?.length ?? 0) +
        (frame.reparents?.length ?? 0) +
        (frame.reorders?.length ?? 0),
      Object.keys(gesture.sceneOverrides ?? {}).length,
    );
    if (count > MAX_COLLABORATION_PREVIEW_ENTRIES)
      context.addIssue({
        code: 'custom',
        message: 'Too many aggregate preview entries',
      });
    const pages = gesture.pageScenes ?? [];
    if (
      gesture.pageScenes &&
      Object.keys(gesture.overrides).length +
        Object.keys(gesture.sceneOverrides ?? {}).length +
        (gesture.ghosts?.length ?? 0) +
        (gesture.hiddenIds?.length ?? 0) +
        (gesture.reparents?.length ?? 0) +
        (gesture.reorders?.length ?? 0) >
        0
    )
      context.addIssue({
        code: 'custom',
        message: 'Addressed scene frames must be the complete authored body',
      });
    if (new Set(pages.map(({ pageId }) => pageId)).size !== pages.length)
      context.addIssue({ code: 'custom', message: 'Duplicate preview page' });
    // A single gesture budget prevents many individually valid trees multiplying work.
    const pending: unknown[] = [
      ...frames.map(({ overrides, ghosts }) => ({ overrides, ghosts })),
      gesture.sceneOverrides,
    ];
    let visited = 0;
    while (pending.length) {
      const value = pending.pop();
      if (++visited > 20_000) {
        context.addIssue({
          code: 'custom',
          message: 'Aggregate preview JSON exceeds its complexity budget',
        });
        break;
      }
      if (Array.isArray(value)) {
        for (const item of value) pending.push(item);
      } else if (value && typeof value === 'object') {
        for (const item of Object.values(value)) pending.push(item);
      }
    }
  });
const relativePositionId = z
  .object({
    client: z.number().int().nonnegative().max(0xffffffff),
    clock: seq,
  })
  .strict();
export const CollaborationRelativePositionSchema = z
  .object({
    type: relativePositionId.optional(),
    tname: z.string().min(1).max(512).optional(),
    item: relativePositionId.optional(),
    assoc: z.number().int().safe().optional(),
  })
  .strict()
  .refine(
    (position) =>
      position.type !== undefined ||
      position.tname !== undefined ||
      position.item !== undefined,
    'Relative position must identify a shared type or item',
  );
export const CollaborationTextSelectionSchema = z
  .object({
    nodeId: id,
    anchor: CollaborationRelativePositionSchema,
    head: CollaborationRelativePositionSchema,
  })
  .strict();
export const CollaborationViewSchema = z
  .object({
    viewId: id,
    pageId: id,
    cursor: z
      .object({ x: z.number().finite(), y: z.number().finite() })
      .strict()
      .nullable(),
    selectedNodeIds: z.array(id).max(MAX_COLLABORATION_SELECTED_NODES),
    textSelection: CollaborationTextSelectionSchema.optional(),
    activity: z.enum(['idle', 'active']),
    gesture: CollaborationGestureSchema.optional(),
    pendingGestures: z
      .array(
        z.object({ pageId: id, gesture: CollaborationGestureSchema }).strict(),
      )
      .max(8)
      .optional(),
  })
  .strict();
export const CollaborationStateSchema = z
  .object({
    seq,
    profile: z
      .object({
        displayName: z.string().trim().min(1).max(100),
        color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      })
      .strict()
      .optional(),
    views: z.array(CollaborationViewSchema).max(16),
  })
  .strict()
  .superRefine((state, context) => {
    if (
      new Set(state.views.map((view) => view.viewId)).size !==
      state.views.length
    )
      context.addIssue({ code: 'custom', message: 'Duplicate view identity' });
    if (
      new TextEncoder().encode(JSON.stringify(state)).byteLength >
      MAX_COLLABORATION_STATE_BYTES
    )
      context.addIssue({
        code: 'custom',
        message: 'Collaboration state too large',
      });
  });
export const CollaborationParticipantSchema = z
  .object({ connectionId: id, userId: id, state: CollaborationStateSchema })
  .strict();
const base = {
  kind: z.literal('collaboration'),
  version: z.literal(COLLABORATION_PROTOCOL_VERSION),
  documentId: id,
};
export const CollaborationClientFrameSchema = z
  .object({ ...base, state: CollaborationStateSchema.nullable() })
  .strict()
  .superRefine((frame, context) => {
    if (
      frame.state?.views.some(
        (view) =>
          view.gesture?.finishing ||
          view.pendingGestures?.some((entry) => entry.gesture.finishing),
      )
    )
      context.addIssue({
        code: 'custom',
        message: 'Client cannot supply a durable receipt',
      });
  });
/** Finish any accepted authored action using its exact durable receipt, including a superseded preview. */
export const CollaborationFinishFrameSchema = z
  .object({
    ...base,
    event: z.literal('finish'),
    viewId: id,
    gestureId: id,
    updateId: id,
    generation: seq,
    serverSeq: seq,
    stateHash: digest,
  })
  .strict();
const ordered = { ...base, epoch: id, clock: seq };
export const CollaborationServerFrameSchema = z.discriminatedUnion('event', [
  z
    .object({
      ...ordered,
      event: z.literal('snapshot'),
      selfConnectionId: id.optional(),
      participants: z
        .array(CollaborationParticipantSchema)
        .max(MAX_COLLABORATION_PARTICIPANTS),
    })
    .strict(),
  z
    .object({
      ...ordered,
      event: z.literal('upsert'),
      participant: CollaborationParticipantSchema,
    })
    .strict(),
  z
    .object({ ...ordered, event: z.literal('leave'), connectionId: id })
    .strict(),
  z
    .object({
      ...ordered,
      event: z.literal('receipt'),
      receipt: CollaborationReceiptSchema,
    })
    .strict(),
]);
export type CollaborationState = z.infer<typeof CollaborationStateSchema>;
export type CollaborationParticipant = z.infer<
  typeof CollaborationParticipantSchema
>;
export type CollaborationGesture = z.infer<typeof CollaborationGestureSchema>;
export type CollaborationView = z.infer<typeof CollaborationViewSchema>;
export type CollaborationClientFrame = z.infer<
  typeof CollaborationClientFrameSchema
>;
export type CollaborationServerFrame = z.infer<
  typeof CollaborationServerFrameSchema
>;
export type CollaborationReceipt = z.infer<typeof CollaborationReceiptSchema>;
export type CollaborationGestureAssociation = z.infer<
  typeof CollaborationGestureAssociationSchema
>;

export type CollaborationTextSelection = z.infer<
  typeof CollaborationTextSelectionSchema
>;
export type CollaborationRelativePosition = z.infer<
  typeof CollaborationRelativePositionSchema
>;

export type CollaborationSceneFrame = z.infer<
  typeof CollaborationSceneFrameSchema
>;
