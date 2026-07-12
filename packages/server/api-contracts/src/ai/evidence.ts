import { z } from 'zod'

export const SchemaVersionSchema = z.literal(1)

export const WireIdSchema = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => value.trim() === value, 'IDs must not have surrounding whitespace')

export const Sha256HashSchema = z.string().regex(/^[0-9a-f]{64}$/, 'Expected a lowercase SHA-256 hex digest')

export const TaskDescriptorSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  id: WireIdSchema,
  prompt: z.string().min(1).max(8_000),
  intentMode: z.enum(['generate', 'edit']),
  target: z.strictObject({
    kind: z.enum(['selection', 'frame', 'document']),
    id: WireIdSchema,
  }),
  constraints: z.array(z.string().min(1).max(1_000)).max(64),
})
export type TaskDescriptor = z.infer<typeof TaskDescriptorSchema>

const EvidenceOriginSchema = z.enum(['local-task', 'project', 'taste', 'precedent', 'user'])

export const LocalEvidenceSchema = z.strictObject({
  id: WireIdSchema,
  kind: z.literal('local'),
  origin: EvidenceOriginSchema,
  summary: z.string().min(1).max(2_000),
  resourceId: WireIdSchema,
  contentHash: Sha256HashSchema,
})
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
})
export type ExternalEvidence = z.infer<typeof ExternalEvidenceSchema>

export const GenerationEvidenceSchema = z.discriminatedUnion('kind', [LocalEvidenceSchema, ExternalEvidenceSchema])
export type GenerationEvidence = z.infer<typeof GenerationEvidenceSchema>

const GenerationBriefEnvelopeWireSchema = z
  .strictObject({
    schemaVersion: SchemaVersionSchema,
    task: TaskDescriptorSchema,
    evidence: z.array(GenerationEvidenceSchema).max(128),
  })
  .superRefine(({ evidence }, context) => {
    const ids = new Set<string>()
    for (const item of evidence) {
      if (ids.has(item.id)) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: `Duplicate evidence ID: ${item.id}`, path: ['evidence'] })
      }
      ids.add(item.id)
    }
  })

export type GenerationBriefEnvelope = z.infer<typeof GenerationBriefEnvelopeWireSchema>

/**
 * Canonical v1 ordering: evidence is ascending by stable evidence ID and task constraints are
 * ascending by their exact wire string. Canonicalization never mutates the caller's value.
 */
export function canonicalizeGenerationBriefEnvelope(envelope: GenerationBriefEnvelope): GenerationBriefEnvelope {
  return {
    ...envelope,
    task: { ...envelope.task, constraints: [...envelope.task.constraints].sort(compareStrings) },
    evidence: [...envelope.evidence].sort((left, right) => compareStrings(left.id, right.id)),
  }
}

export const GenerationBriefEnvelopeSchema = GenerationBriefEnvelopeWireSchema.transform(canonicalizeGenerationBriefEnvelope)

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
