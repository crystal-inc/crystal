import { z } from 'zod'
import {
  GenerationBriefEnvelopeSchema,
  MAX_PROTOCOL_DIMENSION,
  SchemaVersionSchema,
  WireIdSchema,
  type LocalEvidence,
} from './evidence'

export const SizeRangeSchema = z
  .strictObject({
    min: z.number().finite().nonnegative().max(MAX_PROTOCOL_DIMENSION),
    max: z.number().finite().positive().max(MAX_PROTOCOL_DIMENSION),
  })
  .refine(({ min, max }) => min <= max, 'Size minimum must not exceed maximum')
export type SizeRange = z.infer<typeof SizeRangeSchema>

export const CompositionNodeSchema = z.strictObject({
  id: WireIdSchema,
  role: z.string().min(1).max(128),
  parentId: WireIdSchema.nullable(),
  placement: z.enum(['root', 'flow', 'grid', 'freeform', 'overlay']),
  layout: z.enum(['none', 'flow', 'grid', 'freeform', 'overlay']),
  size: z.strictObject({ width: SizeRangeSchema, height: SizeRangeSchema }),
})
export type CompositionNode = z.infer<typeof CompositionNodeSchema>

const CompositionGraphWireSchema = z
  .strictObject({ schemaVersion: SchemaVersionSchema, nodes: z.array(CompositionNodeSchema).min(1).max(512) })
  .superRefine(({ nodes }, context) => {
    const byId = new Map<string, CompositionNode>()
    for (const [index, node] of nodes.entries()) {
      if (byId.has(node.id)) addIssue(context, ['nodes', index, 'id'], `Duplicate node ID: ${node.id}`)
      byId.set(node.id, node)
      if ((node.parentId === null) !== (node.placement === 'root')) {
        addIssue(context, ['nodes', index, 'placement'], 'Only root nodes may use root placement')
      }
    }

    for (const [index, node] of nodes.entries()) {
      if (node.parentId === null) continue
      const parent = byId.get(node.parentId)
      if (!parent) {
        addIssue(context, ['nodes', index, 'parentId'], `Unresolved parent: ${node.parentId}`)
        continue
      }
      if (parent.layout === 'none' || node.placement !== parent.layout) {
        addIssue(context, ['nodes', index, 'placement'], `Placement ${node.placement} is invalid for parent layout ${parent.layout}`)
      }

      const ancestors = new Set([node.id])
      let cursor: CompositionNode | undefined = parent
      while (cursor) {
        if (ancestors.has(cursor.id)) {
          addIssue(context, ['nodes', index, 'parentId'], 'Composition parents must be acyclic')
          break
        }
        ancestors.add(cursor.id)
        cursor = cursor.parentId === null ? undefined : byId.get(cursor.parentId)
      }
    }
  })

export const CompositionGraphSchema = CompositionGraphWireSchema.transform((graph) => ({
  ...graph,
  nodes: [...graph.nodes].sort((left, right) => compareStrings(left.id, right.id)),
}))
export type CompositionGraph = z.infer<typeof CompositionGraphSchema>

export const MaterialBindingSchema = z.strictObject({
  id: WireIdSchema,
  nodeId: WireIdSchema,
  kind: z.enum(['local-component', 'local-variable', 'content', 'image', 'paint']),
  refId: WireIdSchema,
})
export type MaterialBinding = z.infer<typeof MaterialBindingSchema>

export const MaterialBindingsSchema = z
  .strictObject({
    schemaVersion: SchemaVersionSchema,
    items: z.array(MaterialBindingSchema).max(512),
  })
  .superRefine(({ items }, context) => {
    validateUnique(items.map(({ id }) => id), context, ['items'], 'binding ID')
  })
  .transform((bindings) => ({
    ...bindings,
    items: [...bindings.items].sort((left, right) => compareStrings(left.id, right.id)),
  }))
export type MaterialBindings = z.infer<typeof MaterialBindingsSchema>

export const DecisionCitationSchema = z.strictObject({
  id: WireIdSchema,
  evidenceId: WireIdSchema,
  decision: z.string().min(1).max(1_000),
  subject: z.strictObject({ kind: z.enum(['node', 'binding']), id: WireIdSchema }),
})
export type DecisionCitation = z.infer<typeof DecisionCitationSchema>

export const DecisionCitationsSchema = z
  .strictObject({
    schemaVersion: SchemaVersionSchema,
    items: z.array(DecisionCitationSchema).max(1_024),
  })
  .superRefine(({ items }, context) => {
    validateUnique(items.map(({ id }) => id), context, ['items'], 'citation ID')
  })
  .transform((citations) => ({
    ...citations,
    items: [...citations.items].sort((left, right) => compareStrings(left.id, right.id)),
  }))
export type DecisionCitations = z.infer<typeof DecisionCitationsSchema>

const DesignIntentGraphWireObjectSchema = z
  .strictObject({
    schemaVersion: SchemaVersionSchema,
    composition: CompositionGraphSchema,
    materialBindings: MaterialBindingsSchema,
    citations: DecisionCitationsSchema,
  })
  .superRefine(({ composition, materialBindings, citations }, context) => {
    const nodeIds = new Set(composition.nodes.map(({ id }) => id))
    const bindingIds = new Set(materialBindings.items.map(({ id }) => id))
    for (const [index, binding] of materialBindings.items.entries()) {
      if (!nodeIds.has(binding.nodeId)) addIssue(context, ['materialBindings', 'items', index, 'nodeId'], `Unknown node: ${binding.nodeId}`)
    }
    for (const [index, citation] of citations.items.entries()) {
      const subjects = citation.subject.kind === 'node' ? nodeIds : bindingIds
      if (!subjects.has(citation.subject.id)) {
        addIssue(context, ['citations', 'items', index, 'subject'], `Unknown citation subject: ${citation.subject.id}`)
      }
    }
  })

/**
 * UNTRUSTED wire shape only. This schema validates structure and canonical ordering, but never
 * authorizes provider-authored citations or material references. Server/application code must use
 * createDesignIntentGraphSchema(envelope) before treating provider output as an intent.
 */
export const DesignIntentGraphWireSchema = DesignIntentGraphWireObjectSchema.transform((intent) => intent)
export type DesignIntentGraph = z.infer<typeof DesignIntentGraphWireSchema>

/**
 * Trust-bound validator for server/provider output. The base schema validates only wire shape and
 * graph integrity; it cannot authorize model-authored provenance. This factory derives citation
 * and material authority exclusively from the already validated GenerationBriefEnvelope.
 */
export function createDesignIntentGraphSchema(envelopeInput: unknown) {
  const envelope = GenerationBriefEnvelopeSchema.parse(envelopeInput)
  const evidenceIds = new Set(envelope.evidence.map(({ id }) => id))
  const materialCatalog = new Set<string>()
  for (const evidence of envelope.evidence) {
    if (evidence.kind === 'local') addMaterialEvidence(materialCatalog, evidence)
  }

  return DesignIntentGraphWireSchema.superRefine(({ materialBindings, citations }, context) => {
    for (const [index, citation] of citations.items.entries()) {
      if (!evidenceIds.has(citation.evidenceId)) {
        addIssue(context, ['citations', 'items', index, 'evidenceId'], `Unknown envelope evidence: ${citation.evidenceId}`)
      }
    }
    for (const [index, binding] of materialBindings.items.entries()) {
      if (!materialCatalog.has(`${binding.kind}:${binding.refId}`)) {
        addIssue(context, ['materialBindings', 'items', index, 'refId'], `Material is not authorized by the envelope: ${binding.refId}`)
      }
    }
  }).brand<'EnvelopeAuthorizedDesignIntentGraph'>()
}

export type AuthorizedDesignIntentGraph = z.infer<ReturnType<typeof createDesignIntentGraphSchema>>

function addMaterialEvidence(catalog: Set<string>, evidence: LocalEvidence): void {
  switch (evidence.evidenceType) {
    case 'component':
      catalog.add(`local-component:${evidence.componentId}`)
      for (const variant of evidence.variants) catalog.add(`local-component:${variant.id}`)
      break
    case 'variable':
      catalog.add(`local-variable:${evidence.variableId}`)
      break
    case 'content':
      catalog.add(`content:${evidence.contentId}`)
      break
    case 'image':
      catalog.add(`image:${evidence.assetId}`)
      break
    case 'paint':
      catalog.add(`paint:${evidence.paintId}`)
      break
  }
}

function validateUnique(values: readonly string[], context: z.RefinementCtx, path: (string | number)[], label: string): void {
  const seen = new Set<string>()
  for (const [index, value] of values.entries()) {
    if (seen.has(value)) addIssue(context, [...path, index], `Duplicate ${label}: ${value}`)
    seen.add(value)
  }
}

function addIssue(context: z.RefinementCtx, path: (string | number)[], message: string): void {
  context.addIssue({ code: z.ZodIssueCode.custom, path, message })
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
