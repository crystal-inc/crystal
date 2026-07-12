import { z } from 'zod'

export const MAX_GENERATION_BRIEF_BYTES = 1_000_000
export const MAX_GENERATION_EVIDENCE_ITEMS = 64
export const MAX_STRUCTURAL_EVIDENCE_NODES = 256
export const MAX_COMPONENT_VARIANTS = 16
export const MAX_COMPONENT_PROPERTIES = 16
export const MAX_COMPONENT_PROPERTY_VALUE_LENGTH = 500
export const MAX_LOCAL_CONTENT_TEXT_LENGTH = 20_000
export const MAX_PROTOCOL_DIMENSION = 100_000

export const SchemaVersionSchema = z.literal(1)
export type SchemaVersion = z.infer<typeof SchemaVersionSchema>

export const WireIdSchema = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => value.trim() === value, 'IDs must not have surrounding whitespace')
export type WireId = z.infer<typeof WireIdSchema>

export const Sha256HashSchema = z.string().regex(/^[0-9a-f]{64}$/, 'Expected a lowercase SHA-256 hex digest')
export type Sha256Hash = z.infer<typeof Sha256HashSchema>

export const TaskDescriptorSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  id: WireIdSchema,
  prompt: z.string().min(1).max(8_000),
  intentMode: z.enum(['continue', 'extend', 'explore', 'break', 'reference-directed']),
  target: z.strictObject({
    kind: z.enum(['selection', 'frame', 'document']),
    id: WireIdSchema,
  }),
  constraints: z.array(z.string().min(1).max(1_000)).max(64),
})
export type TaskDescriptor = z.infer<typeof TaskDescriptorSchema>

export const EvidenceOriginSchema = z.enum(['local-task', 'project', 'taste', 'precedent', 'user'])
export type EvidenceOrigin = z.infer<typeof EvidenceOriginSchema>

export const EvidenceDimensionsSchema = z.strictObject({
  width: z.number().finite().positive().max(MAX_PROTOCOL_DIMENSION),
  height: z.number().finite().positive().max(MAX_PROTOCOL_DIMENSION),
})
export type EvidenceDimensions = z.infer<typeof EvidenceDimensionsSchema>

const LocalEvidenceCommonSchema = z.strictObject({
  id: WireIdSchema,
  kind: z.literal('local'),
  origin: EvidenceOriginSchema,
  summary: z.string().min(1).max(2_000),
  resourceId: WireIdSchema,
  contentHash: Sha256HashSchema,
})

export const StructuralEvidenceNodeSchema = z.strictObject({
  id: WireIdSchema,
  parentId: WireIdSchema.nullable(),
  role: z.string().min(1).max(128),
  nativeType: z.enum(['frame', 'rect', 'ellipse', 'text', 'line', 'arrow', 'image', 'path', 'slice', 'section']),
  dimensions: EvidenceDimensionsSchema,
})
export type StructuralEvidenceNode = z.infer<typeof StructuralEvidenceNodeSchema>

const StructuralSubgraphEvidenceObjectSchema = LocalEvidenceCommonSchema.extend({
  evidenceType: z.literal('structural-subgraph'),
  rootIds: z.array(WireIdSchema).min(1).max(64),
  nodes: z.array(StructuralEvidenceNodeSchema).min(1).max(MAX_STRUCTURAL_EVIDENCE_NODES),
})
export const StructuralSubgraphEvidenceSchema = StructuralSubgraphEvidenceObjectSchema
  .superRefine(validateStructuralSubgraph)
  .transform(canonicalizeStructuralSubgraph)
export type StructuralSubgraphEvidence = z.infer<typeof StructuralSubgraphEvidenceSchema>

function validateStructuralSubgraph(
  { rootIds, nodes }: z.infer<typeof StructuralSubgraphEvidenceObjectSchema>,
  context: z.RefinementCtx,
): void {
  const byId = new Map<string, StructuralEvidenceNode>()
  for (const [index, node] of nodes.entries()) {
    if (byId.has(node.id)) addIssue(context, ['nodes', index, 'id'], `Duplicate structural node ID: ${node.id}`)
    byId.set(node.id, node)
  }

  validateUnique(rootIds, context, ['rootIds'], 'structural root ID')
  const roots = new Set(rootIds)
  for (const [index, rootId] of rootIds.entries()) {
    const root = byId.get(rootId)
    if (!root) addIssue(context, ['rootIds', index], `Unresolved structural root: ${rootId}`)
    else if (root.parentId !== null) addIssue(context, ['rootIds', index], `Structural root has a parent: ${rootId}`)
  }

  for (const [index, node] of nodes.entries()) {
    if (node.parentId === null) {
      if (!roots.has(node.id)) addIssue(context, ['nodes', index, 'parentId'], `Undeclared structural root: ${node.id}`)
      continue
    }
    if (!byId.has(node.parentId)) {
      addIssue(context, ['nodes', index, 'parentId'], `Unresolved structural parent: ${node.parentId}`)
      continue
    }
    const ancestors = new Set([node.id])
    let cursor = byId.get(node.parentId)
    while (cursor) {
      if (ancestors.has(cursor.id)) {
        addIssue(context, ['nodes', index, 'parentId'], 'Structural parents must be acyclic')
        break
      }
      ancestors.add(cursor.id)
      cursor = cursor.parentId === null ? undefined : byId.get(cursor.parentId)
    }
  }
}

export const ComponentPropertySchema = z.strictObject({
  name: z.string().min(1).max(128),
  value: z.string().max(MAX_COMPONENT_PROPERTY_VALUE_LENGTH),
})
export type ComponentProperty = z.infer<typeof ComponentPropertySchema>

export const ComponentVariantSchema = z
  .strictObject({
    id: WireIdSchema,
    name: z.string().min(1).max(128),
    properties: z.array(ComponentPropertySchema).max(MAX_COMPONENT_PROPERTIES),
  })
  .superRefine(({ properties }, context) => {
    validateUnique(properties.map(({ name }) => name), context, ['properties'], 'component property name')
  })
  .transform((variant) => ({
    ...variant,
    properties: [...variant.properties].sort((left, right) => compareStrings(left.name, right.name)),
  }))
export type ComponentVariant = z.infer<typeof ComponentVariantSchema>

const ComponentEvidenceObjectSchema = LocalEvidenceCommonSchema.extend({
  evidenceType: z.literal('component'),
  componentId: WireIdSchema,
  variants: z.array(ComponentVariantSchema).max(MAX_COMPONENT_VARIANTS),
})
export const ComponentEvidenceSchema = ComponentEvidenceObjectSchema
  .superRefine(validateComponentEvidence)
  .transform(canonicalizeComponentEvidence)
export type ComponentEvidence = z.infer<typeof ComponentEvidenceSchema>

function validateComponentEvidence(
  { variants }: z.infer<typeof ComponentEvidenceObjectSchema>,
  context: z.RefinementCtx,
): void {
  validateUnique(variants.map(({ id }) => id), context, ['variants'], 'component variant ID')
}

export const VariableEvidenceSchema = LocalEvidenceCommonSchema.extend({
  evidenceType: z.literal('variable'),
  variableId: WireIdSchema,
  path: z.string().min(1).max(512),
  valueType: z.enum(['string', 'number', 'boolean', 'color']),
  serializedValue: z.string().max(10_000),
})
export type VariableEvidence = z.infer<typeof VariableEvidenceSchema>

export const ContentEvidenceSchema = LocalEvidenceCommonSchema.extend({
  evidenceType: z.literal('content'),
  contentId: WireIdSchema,
  text: z.string().max(MAX_LOCAL_CONTENT_TEXT_LENGTH),
})
export type ContentEvidence = z.infer<typeof ContentEvidenceSchema>

export const ImageEvidenceSchema = LocalEvidenceCommonSchema.extend({
  evidenceType: z.literal('image'),
  assetId: WireIdSchema,
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']),
  dimensions: EvidenceDimensionsSchema,
})
export type ImageEvidence = z.infer<typeof ImageEvidenceSchema>

export const PaintEvidenceSchema = LocalEvidenceCommonSchema.extend({
  evidenceType: z.literal('paint'),
  paintId: WireIdSchema,
  paintKind: z.enum(['solid', 'linear-gradient', 'radial-gradient', 'image']),
})
export type PaintEvidence = z.infer<typeof PaintEvidenceSchema>

export const ProjectContextEvidenceSchema = LocalEvidenceCommonSchema.extend({
  evidenceType: z.literal('project-context'),
  clusterId: WireIdSchema,
  medium: z.enum(['web', 'mobile', 'poster', 'presentation', 'document']),
  principles: z.array(z.string().min(1).max(500)).max(32),
})
export type ProjectContextEvidence = z.infer<typeof ProjectContextEvidenceSchema>

export const TasteDimensionSchema = z.strictObject({
  name: z.string().min(1).max(128),
  preference: z.string().min(1).max(500),
  confidence: z.number().min(0).max(1),
})
export type TasteDimension = z.infer<typeof TasteDimensionSchema>

const TasteEvidenceObjectSchema = LocalEvidenceCommonSchema.extend({
  evidenceType: z.literal('taste'),
  dimensions: z.array(TasteDimensionSchema).min(1).max(32),
})
export const TasteEvidenceSchema = TasteEvidenceObjectSchema
  .superRefine(({ dimensions }, context) => {
    validateUnique(dimensions.map(({ name }) => name), context, ['dimensions'], 'taste dimension name')
  })
  .transform(canonicalizeTasteEvidence)
export type TasteEvidence = z.infer<typeof TasteEvidenceSchema>

export const QualityGateEvidenceSchema = LocalEvidenceCommonSchema.extend({
  evidenceType: z.literal('quality-gate'),
  gateId: WireIdSchema,
  metric: z.string().min(1).max(128),
  comparator: z.enum(['gt', 'gte', 'lt', 'lte', 'eq']),
  threshold: z.number().finite(),
})
export type QualityGateEvidence = z.infer<typeof QualityGateEvidenceSchema>

const LocalEvidenceDiscriminatedSchema = z.discriminatedUnion('evidenceType', [
  StructuralSubgraphEvidenceObjectSchema,
  ComponentEvidenceObjectSchema,
  VariableEvidenceSchema,
  ContentEvidenceSchema,
  ImageEvidenceSchema,
  PaintEvidenceSchema,
  ProjectContextEvidenceSchema,
  TasteEvidenceObjectSchema,
  QualityGateEvidenceSchema,
])
export const LocalEvidenceSchema = LocalEvidenceDiscriminatedSchema.superRefine((evidence, context) => {
  if (evidence.evidenceType === 'structural-subgraph') validateStructuralSubgraph(evidence, context)
  if (evidence.evidenceType === 'component') validateComponentEvidence(evidence, context)
  if (evidence.evidenceType === 'taste') {
    validateUnique(evidence.dimensions.map(({ name }) => name), context, ['dimensions'], 'taste dimension name')
  }
}).transform(canonicalizeLocalEvidence)
export type LocalEvidence = z.infer<typeof LocalEvidenceSchema>

export const FrozenPrecedentRefSchema = z.strictObject({
  externalId: WireIdSchema,
  externalHash: Sha256HashSchema,
})
export type FrozenPrecedentRef = z.infer<typeof FrozenPrecedentRefSchema>

export const ExternalEvidenceSchema = FrozenPrecedentRefSchema.extend({
  id: WireIdSchema,
  kind: z.literal('external'),
  origin: EvidenceOriginSchema,
  summary: z.string().min(1).max(2_000),
  rationale: z.string().min(1).max(2_000).optional(),
})
export type ExternalEvidence = z.infer<typeof ExternalEvidenceSchema>

export const GenerationEvidenceSchema = z.union([LocalEvidenceSchema, ExternalEvidenceSchema])
export type GenerationEvidence = z.infer<typeof GenerationEvidenceSchema>

const GenerationBriefEnvelopeWireSchema = z
  .strictObject({
    schemaVersion: SchemaVersionSchema,
    task: TaskDescriptorSchema,
    evidence: z.array(GenerationEvidenceSchema).max(MAX_GENERATION_EVIDENCE_ITEMS),
  })
  .superRefine(({ task, evidence }, context) => {
    validateUnique(evidence.map(({ id }) => id), context, ['evidence'], 'evidence ID')
    const externalIds = evidence.flatMap((item) => item.kind === 'external' ? [item.externalId] : [])
    validateUnique(externalIds, context, ['evidence'], 'external evidence ID')
    const materialKeys = new Set<string>()
    for (const [index, item] of evidence.entries()) {
      if (item.kind !== 'local') continue
      for (const key of getMaterialKeys(item)) {
        if (materialKeys.has(key)) {
          addIssue(context, ['evidence', index], `Duplicate local material authorization: ${key}`)
        }
        materialKeys.add(key)
      }
    }
    const byteLength = new TextEncoder().encode(JSON.stringify({ schemaVersion: 1, task, evidence })).byteLength
    if (byteLength > MAX_GENERATION_BRIEF_BYTES) {
      addIssue(context, [], `Generation brief exceeds ${MAX_GENERATION_BRIEF_BYTES} UTF-8 bytes`)
    }
  })

export type GenerationBriefEnvelope = z.infer<typeof GenerationBriefEnvelopeWireSchema>

/**
 * Canonical v1 set ordering is ascending by exact wire key: evidence and structural nodes/roots by
 * ID, component variants by ID, component properties and taste dimensions by name, and constraints
 * by string. Arrays with semantic priority, including project principles, preserve source order.
 * Canonicalization never mutates the caller's value.
 */
export function canonicalizeGenerationBriefEnvelope(envelope: GenerationBriefEnvelope): GenerationBriefEnvelope {
  return {
    ...envelope,
    task: { ...envelope.task, constraints: [...envelope.task.constraints].sort(compareStrings) },
    evidence: envelope.evidence
      .map((item) => item.kind === 'local' ? canonicalizeLocalEvidence(item) : item)
      .sort((left, right) => compareStrings(left.id, right.id)),
  }
}

export const GenerationBriefEnvelopeSchema = GenerationBriefEnvelopeWireSchema.transform(canonicalizeGenerationBriefEnvelope)

function validateUnique(values: readonly string[], context: z.RefinementCtx, path: (string | number)[], label: string): void {
  const seen = new Set<string>()
  for (const [index, value] of values.entries()) {
    if (seen.has(value)) addIssue(context, [...path, index], `Duplicate ${label}: ${value}`)
    seen.add(value)
  }
}

function canonicalizeStructuralSubgraph(
  evidence: z.infer<typeof StructuralSubgraphEvidenceObjectSchema>,
): z.infer<typeof StructuralSubgraphEvidenceObjectSchema> {
  return {
    ...evidence,
    rootIds: [...evidence.rootIds].sort(compareStrings),
    nodes: [...evidence.nodes].sort((left, right) => compareStrings(left.id, right.id)),
  }
}

function canonicalizeComponentEvidence(
  evidence: z.infer<typeof ComponentEvidenceObjectSchema>,
): z.infer<typeof ComponentEvidenceObjectSchema> {
  return {
    ...evidence,
    variants: evidence.variants
      .map((variant) => ({
        ...variant,
        properties: [...variant.properties].sort((left, right) => compareStrings(left.name, right.name)),
      }))
      .sort((left, right) => compareStrings(left.id, right.id)),
  }
}

function canonicalizeTasteEvidence(
  evidence: z.infer<typeof TasteEvidenceObjectSchema>,
): z.infer<typeof TasteEvidenceObjectSchema> {
  return {
    ...evidence,
    dimensions: [...evidence.dimensions].sort((left, right) => compareStrings(left.name, right.name)),
  }
}

function canonicalizeLocalEvidence(
  evidence: z.infer<typeof LocalEvidenceDiscriminatedSchema>,
): z.infer<typeof LocalEvidenceDiscriminatedSchema> {
  switch (evidence.evidenceType) {
    case 'structural-subgraph':
      return canonicalizeStructuralSubgraph(evidence)
    case 'component':
      return canonicalizeComponentEvidence(evidence)
    case 'taste':
      return canonicalizeTasteEvidence(evidence)
    default:
      return evidence
  }
}

function getMaterialKeys(evidence: LocalEvidence): string[] {
  switch (evidence.evidenceType) {
    case 'component':
      return [
        `local-component:${evidence.componentId}`,
        ...evidence.variants.map(({ id }) => `local-component:${id}`),
      ]
    case 'variable':
      return [`local-variable:${evidence.variableId}`]
    case 'content':
      return [`content:${evidence.contentId}`]
    case 'image':
      return [`image:${evidence.assetId}`]
    case 'paint':
      return [`paint:${evidence.paintId}`]
    default:
      return []
  }
}

function addIssue(context: z.RefinementCtx, path: (string | number)[], message: string): void {
  context.addIssue({ code: z.ZodIssueCode.custom, path, message })
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
