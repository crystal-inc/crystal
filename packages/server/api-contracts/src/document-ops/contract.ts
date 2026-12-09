/**
 * Wire schemas of the compact document operation protocol.
 *
 * The model itself — op shapes, ownership rules, `applyOps` — is
 * `@repo/document-ops`; this module is its transport boundary. A client sends a
 * `ClientBatch` (one user action); the server answers the sender with a
 * `BatchResult` (accepted at a `seq`, or rejected with a typed reason) and
 * broadcasts every accepted batch to the room as a `BroadcastBatch`.
 *
 * Bounds come from `DOCUMENT_OPS_LIMITS`, which `applyOps` enforces too, and a
 * property value is checked by the same bounded JSON walk (`checkJsonValue`),
 * so the two boundaries agree on what fits.
 *
 * Carried by realtime protocol v4 (`../workspace-realtime/compact.ts`), mounted
 * on the server behind `DOCUMENT_COMPACT_RUNTIME`.
 *
 * ## Property keys
 *
 * Keys mirror the engine's storage keys (`@repo/engine/scene` `keys.ts`,
 * `@repo/engine/tokens` `keys.ts`). A nested CRDT structure becomes one key per
 * independently mergeable member, so last-writer-wins never clobbers more than
 * one member:
 *
 * | Engine storage                                   | Compact property                                     |
 * | ------------------------------------------------ | ---------------------------------------------------- |
 * | `sys:id`                                         | (the entity is addressed by `(kind, id)`: each kind is its own id space) |
 * | `sys:placement` / legacy `sys:parentId`+`sys:index` | `sys:placement` = `{ parentId, index }`; a ROOT node names its page: `{ parentId: pageId, parentKind: 'page', index }` |
 * | scalar `<component>:<field>`, `cornerRadius`, …  | the same key, same value                             |
 * | `instanceOverrides:entry:*`, `…:rangeAnchor:*`, keyed rows (`layoutGrids:row:*`, …) | the same keys (already one per member) |
 * | legacy `instanceOverrides:properties` blob       | split into `instanceOverrides:entry:<key>` + `instanceOverrides:present` |
 * | `fills` / `strokes` / `effects` (`Y.Array` of rows) | `<collection>:present` + `<collection>:item:<referenceId>` = the row (its `sys:index` inside, `referenceId` in the key) |
 * | `valueSources` / `themeOverrides` / `componentProperties` (`Y.Map`) | `<map>:present` + `<map>:entry:<encodeURIComponent(key)>` |
 * | `text:doc` (`Y.XmlFragment`)                     | no property: the node's TEXT BODY, carried by `text` ops |
 * | page `nodes` map                                 | no property: nodes are entities placed under the page |
 * | token record `{ setId, path, type, value, description }` | entity kind `token`, the same keys (legacy nested Set tokens become flat tokens) |
 * | page group membership (`sys:parentId` on a page) | the page's `sys:placement` parent (kind `pageGroup`) |
 * | `activeThemes[group]`, `tokenSetStatuses[set]` roots | on the `meta` entity: `activeThemes:entry:<group>`, `tokenSetStatuses:entry:<set>` (`encodeURIComponent`) |
 * | deletion                                         | `sys:tombstone` = `true`; undo removes it            |
 *
 * Images, fonts and plugin data stay outside the compact model (resource stores).
 */
import { z } from 'zod';
import {
  checkJsonValue,
  DOCUMENT_OPS_LIMITS,
  ENTITY_KINDS,
  REJECTION_CODES,
  type BatchResult,
  type BroadcastBatch,
  type ClientBatch,
  type DocumentOp,
  type JsonValue,
  type Rejection,
} from '@repo/document-ops';

const id = z.string().min(1).max(DOCUMENT_OPS_LIMITS.maxIdLength);
const key = z.string().min(1).max(DOCUMENT_OPS_LIMITS.maxKeyLength);
const seq = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

/** A bounded JSON value — the same walk `applyOps` runs. */
export const documentOpJsonValueSchema = z.custom<JsonValue>(
  (value) => checkJsonValue(value) === null,
  { message: 'not bounded JSON' },
);

export const documentEntityKindSchema = z.enum(ENTITY_KINDS);

const createOpSchema = z
  .object({
    op: z.literal('create'),
    id,
    kind: documentEntityKindSchema,
    props: z.record(key, documentOpJsonValueSchema),
  })
  .strict();

const setValueOpSchema = z
  .object({
    op: z.literal('set'),
    kind: documentEntityKindSchema,
    id,
    key,
    value: documentOpJsonValueSchema,
  })
  .strict()
  // `z.custom` admits `undefined`; a value-less set is the ABSENT form below.
  .refine((op) => op.value !== undefined, { message: 'value is required' });

const setAbsentOpSchema = z
  .object({
    op: z.literal('set'),
    kind: documentEntityKindSchema,
    id,
    key,
    absent: z.literal(true),
  })
  .strict();

const tombstoneOpSchema = z
  .object({ op: z.literal('tombstone'), kind: documentEntityKindSchema, id })
  .strict();

const textOpSchema = z
  .object({
    op: z.literal('text'),
    id,
    update: z
      .string()
      .min(4)
      .max(DOCUMENT_OPS_LIMITS.maxTextUpdateLength)
      .regex(/^[A-Za-z0-9+/]*={0,2}$/),
  })
  .strict();

export const documentOpSchema: z.ZodType<DocumentOp> = z.union([
  createOpSchema,
  setAbsentOpSchema,
  setValueOpSchema,
  tombstoneOpSchema,
  textOpSchema,
]) as z.ZodType<DocumentOp>;

export const clientBatchSchema: z.ZodType<ClientBatch> = z
  .object({
    opId: id,
    baseSeq: seq,
    ops: z
      .array(documentOpSchema)
      .min(1)
      .max(DOCUMENT_OPS_LIMITS.maxOpsPerBatch),
  })
  .strict();

export const documentOpRejectionSchema: z.ZodType<Rejection> = z
  .object({
    code: z.enum(REJECTION_CODES),
    opIndex: z.number().int().min(-1),
    entityKind: documentEntityKindSchema.optional(),
    entityId: id.optional(),
    key: key.optional(),
    message: z.string().max(4096),
  })
  .strict();

export const batchResultSchema: z.ZodType<BatchResult> = z.discriminatedUnion(
  'status',
  [
    z.object({ status: z.literal('accepted'), opId: id, seq }).strict(),
    z
      .object({
        status: z.literal('rejected'),
        opId: id,
        rejection: documentOpRejectionSchema,
      })
      .strict(),
  ],
);

export const broadcastBatchSchema: z.ZodType<BroadcastBatch> = z
  .object({
    seq,
    opId: id,
    actorId: id,
    ops: z
      .array(documentOpSchema)
      .min(1)
      .max(DOCUMENT_OPS_LIMITS.maxOpsPerBatch),
  })
  .strict();
