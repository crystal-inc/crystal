/**
 * Runtime Zod schema for the `Operation` discriminated union.
 *
 * Mirrors the types in `./types.ts` 1:1 — every op kind there has a matching
 * variant here. Use this to validate untrusted Operation payloads at trust
 * boundaries (LLM output, network bridges, dev panels, …).
 *
 * The schema validates STRUCTURE, not semantics — e.g. it asserts that an
 * `insertNode` op carries a `parentId` (string | null) and a `node` with a
 * `type` field, but it does not verify that the type is a registered NodeType
 * or that the parent accepts the child. Semantic validation lives in the
 * scene-graph (`canAcceptChild`, etc.).
 */
import { z } from 'zod';

// ── Reusable atoms ─────────────────────────────────────────────
const nodeIdSchema = z.string();

const nodeTypeSchema = z.enum([
  'frame',
  'rect',
  'ellipse',
  'text',
  'line',
  'arrow',
  'image',
  'path',
  'slice',
  'section',
]);

// `node` in InsertNodeInput is `Partial<BaseNode> & { type }` — keep it open
// (passthrough) so callers can pass any subset of node fields. Validate only
// that `type` is present and a known node type.
const nodeInitSchema = z
  .object({ type: nodeTypeSchema })
  .passthrough();

const bindingTargetSchema = z.object({
  kind: z.string(),
  field: z.string().optional(),
});

// ── Per-kind input schemas ─────────────────────────────────────
const insertNodeInputSchema = z.object({
  parentId: nodeIdSchema.nullable(),
  node: nodeInitSchema,
  index: z.number().optional(),
});

const insertNodeAtPointInputSchema = z.object({
  worldX: z.number(),
  worldY: z.number(),
  node: nodeInitSchema,
});

const createPresetFrameInputSchema = z.object({
  preset: z.object({
    name: z.string(),
    width: z.number(),
    height: z.number(),
  }),
  position: z.object({ x: z.number(), y: z.number() }),
});

const moveNodeInputSchema = z.object({
  nodeId: nodeIdSchema,
  newParentId: nodeIdSchema.nullable(),
  index: z.number().optional(),
});

const wrapInContainerInputSchema = z.object({
  nodeIds: z.array(nodeIdSchema).readonly(),
  type: z.enum(['frame', 'section']).optional(),
});

const unwrapContainerInputSchema = z.object({
  nodeIds: z.array(nodeIdSchema).readonly(),
});

const convertNodeTypeInputSchema = z.object({
  nodeIds: z.array(nodeIdSchema).readonly(),
  targetType: nodeTypeSchema,
});

const applyAutoLayoutInputSchema = z.object({
  nodeIds: z.array(nodeIdSchema).readonly(),
  config: z.record(z.unknown()).optional(),
});

const removeAutoLayoutInputSchema = z.object({
  nodeIds: z.array(nodeIdSchema).readonly(),
});

const toggleAutoLayoutInputSchema = z.object({
  nodeIds: z.array(nodeIdSchema).readonly(),
  config: z.record(z.unknown()).optional(),
});

const createComponentInputSchema = z.object({
  nodeIds: z.array(nodeIdSchema).readonly(),
});

const createInstanceInputSchema = z.object({
  componentSetId: nodeIdSchema,
  position: z.object({ x: z.number(), y: z.number() }),
  variantId: nodeIdSchema.optional(),
});

const applyVariableInputSchema = z.object({
  nodeId: nodeIdSchema,
  variablePath: z.string(),
  variableSetId: z.string(),
  target: bindingTargetSchema.optional(),
});

const clearBindingInputSchema = z.object({
  nodeId: nodeIdSchema,
  target: bindingTargetSchema,
});

const nodeLockInputSchema = z.object({
  nodeId: nodeIdSchema,
  parentId: nodeIdSchema,
});

// ── The full operation schema ──────────────────────────────────
export const OperationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('insertNode'), input: insertNodeInputSchema }),
  z.object({ kind: z.literal('insertNodeAtPoint'), input: insertNodeAtPointInputSchema }),
  z.object({ kind: z.literal('createPresetFrame'), input: createPresetFrameInputSchema }),
  z.object({ kind: z.literal('moveNode'), input: moveNodeInputSchema }),
  z.object({ kind: z.literal('wrapInContainer'), input: wrapInContainerInputSchema }),
  z.object({ kind: z.literal('unwrapContainer'), input: unwrapContainerInputSchema }),
  z.object({ kind: z.literal('applyAutoLayout'), input: applyAutoLayoutInputSchema }),
  z.object({ kind: z.literal('removeAutoLayout'), input: removeAutoLayoutInputSchema }),
  z.object({ kind: z.literal('toggleAutoLayout'), input: toggleAutoLayoutInputSchema }),
  z.object({ kind: z.literal('setEscapeLock'), input: nodeLockInputSchema }),
  z.object({ kind: z.literal('setEnterLock'), input: nodeLockInputSchema }),
  z.object({ kind: z.literal('clearLocks'), input: z.object({ nodeId: nodeIdSchema }) }),
  z.object({ kind: z.literal('createComponent'), input: createComponentInputSchema }),
  z.object({ kind: z.literal('addVariant'), input: z.object({ setId: nodeIdSchema }) }),
  z.object({ kind: z.literal('createInstance'), input: createInstanceInputSchema }),
  z.object({ kind: z.literal('detachInstance'), input: z.object({ instanceId: nodeIdSchema }) }),
  z.object({ kind: z.literal('applyVariable'), input: applyVariableInputSchema }),
  z.object({ kind: z.literal('clearVariableBinding'), input: clearBindingInputSchema }),
  z.object({ kind: z.literal('convertNodeType'), input: convertNodeTypeInputSchema }),
]);
