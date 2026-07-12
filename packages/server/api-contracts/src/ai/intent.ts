import { z } from 'zod'
import { SchemaVersionSchema, WireIdSchema } from './evidence'

const SizeRangeSchema = z
  .strictObject({ min: z.number().nonnegative(), max: z.number().positive() })
  .refine(({ min, max }) => min <= max, 'Size minimum must not exceed maximum')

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
export const MaterialBindingsSchema = z.array(MaterialBindingSchema).max(512)
export type MaterialBindings = z.infer<typeof MaterialBindingsSchema>

export const DecisionCitationSchema = z.strictObject({
  id: WireIdSchema,
  evidenceId: WireIdSchema,
  decision: z.string().min(1).max(1_000),
  subject: z.strictObject({ kind: z.enum(['node', 'binding']), id: WireIdSchema }),
})
export type DecisionCitation = z.infer<typeof DecisionCitationSchema>
export const DecisionCitationsSchema = z.array(DecisionCitationSchema).max(1_024)
export type DecisionCitations = z.infer<typeof DecisionCitationsSchema>

const DesignIntentGraphWireSchema = z
  .strictObject({
    schemaVersion: SchemaVersionSchema,
    evidenceIds: z.array(WireIdSchema).max(128),
    composition: CompositionGraphSchema,
    materialBindings: MaterialBindingsSchema,
    citations: DecisionCitationsSchema,
  })
  .superRefine(({ evidenceIds, composition, materialBindings, citations }, context) => {
    validateUnique(evidenceIds, context, ['evidenceIds'], 'evidence ID')
    const nodeIds = new Set(composition.nodes.map(({ id }) => id))
    const bindingIds = new Set<string>()
    for (const [index, binding] of materialBindings.entries()) {
      if (bindingIds.has(binding.id)) addIssue(context, ['materialBindings', index, 'id'], `Duplicate binding ID: ${binding.id}`)
      bindingIds.add(binding.id)
      if (!nodeIds.has(binding.nodeId)) addIssue(context, ['materialBindings', index, 'nodeId'], `Unknown node: ${binding.nodeId}`)
    }

    const availableEvidence = new Set(evidenceIds)
    const citationIds = new Set<string>()
    for (const [index, citation] of citations.entries()) {
      if (citationIds.has(citation.id)) addIssue(context, ['citations', index, 'id'], `Duplicate citation ID: ${citation.id}`)
      citationIds.add(citation.id)
      if (!availableEvidence.has(citation.evidenceId)) addIssue(context, ['citations', index, 'evidenceId'], `Unknown evidence: ${citation.evidenceId}`)
      const subjects = citation.subject.kind === 'node' ? nodeIds : bindingIds
      if (!subjects.has(citation.subject.id)) addIssue(context, ['citations', index, 'subject'], `Unknown citation subject: ${citation.subject.id}`)
    }
  })

/** Canonical v1 ordering sorts evidence IDs and every ID-bearing intent collection ascending by ID. */
export const DesignIntentGraphSchema = DesignIntentGraphWireSchema.transform((intent) => ({
  ...intent,
  evidenceIds: [...intent.evidenceIds].sort(compareStrings),
  materialBindings: [...intent.materialBindings].sort((left, right) => compareStrings(left.id, right.id)),
  citations: [...intent.citations].sort((left, right) => compareStrings(left.id, right.id)),
}))
export type DesignIntentGraph = z.infer<typeof DesignIntentGraphSchema>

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
