import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { designIntentGraphArbitrary } from './_arbitraries'
import * as intentSchemas from './intent'

const { DesignIntentGraphSchema } = intentSchemas
const HASH = 'a'.repeat(64)

describe('DesignIntentGraphSchema', () => {
  it('requires versioned material-binding and citation containers and rejects self-authority fields', () => {
    expect(DesignIntentGraphSchema.safeParse(validIntent()).success).toBe(true)
    expect(DesignIntentGraphSchema.safeParse({
      ...validIntent(),
      materialBindings: validIntent().materialBindings.items,
    }).success).toBe(false)
    expect(DesignIntentGraphSchema.safeParse({
      ...validIntent(),
      citations: validIntent().citations.items,
    }).success).toBe(false)
    expect(DesignIntentGraphSchema.safeParse({ ...validIntent(), evidenceIds: ['invented'] }).success).toBe(false)
  })

  it('roundtrips valid bounded graphs and canonicalizes every collection permutation', () => {
    fc.assert(
      fc.property(designIntentGraphArbitrary, fc.nat(), (intent, offset) => {
        const canonical = DesignIntentGraphSchema.parse(intent)
        const permuted = {
          ...intent,
          composition: { ...intent.composition, nodes: rotate(intent.composition.nodes, offset) },
          materialBindings: {
            ...intent.materialBindings,
            items: rotate(intent.materialBindings.items, offset + 1),
          },
          citations: { ...intent.citations, items: rotate(intent.citations.items, offset + 2) },
        }
        expect(DesignIntentGraphSchema.parse(permuted)).toEqual(canonical)
        expect(DesignIntentGraphSchema.parse(JSON.parse(JSON.stringify(canonical)))).toEqual(canonical)
      }),
    )
  })

  it.each([
    ['duplicate node IDs', (intent: ReturnType<typeof validIntent>) => ({ ...intent, composition: { ...intent.composition, nodes: [...intent.composition.nodes, intent.composition.nodes[0]] } })],
    ['unresolved parents', (intent: ReturnType<typeof validIntent>) => ({ ...intent, composition: { ...intent.composition, nodes: intent.composition.nodes.map((node, index) => index === 1 ? { ...node, parentId: 'missing' } : node) } })],
    ['parent cycles', (intent: ReturnType<typeof validIntent>) => ({ ...intent, composition: { ...intent.composition, nodes: intent.composition.nodes.map((node, index) => index === 0 ? { ...node, parentId: 'child', placement: 'flow' } : { ...node, layout: 'flow' }) } })],
    ['invalid placement/container-layout pairs', (intent: ReturnType<typeof validIntent>) => ({ ...intent, composition: { ...intent.composition, nodes: intent.composition.nodes.map((node, index) => index === 1 ? { ...node, placement: 'grid' } : node) } })],
  ])('rejects %s', (_name, mutate) => {
    expect(DesignIntentGraphSchema.safeParse(mutate(validIntent())).success).toBe(false)
  })

  it('rejects arbitrary model-authored patches', () => {
    expect(DesignIntentGraphSchema.safeParse({ ...validIntent(), patches: [{ op: 'replace', path: '/nodes/0', value: {} }] }).success).toBe(false)
  })

  it('binds citations to the actual envelope instead of a model-authored evidence list', () => {
    const scopedSchema = createScopedSchema(envelope([paintEvidence()]))
    expect(scopedSchema).toBeDefined()
    if (!scopedSchema) return

    const invented = {
      ...validIntent(),
      evidenceIds: ['invented'],
      citations: {
        schemaVersion: 1,
        items: [{ id: 'citation-1', evidenceId: 'invented', decision: 'Invent source', subject: { kind: 'node', id: 'root' } }],
      },
    }
    expect(scopedSchema.safeParse(invented).success).toBe(false)
    expect(scopedSchema.safeParse(validIntent()).success).toBe(true)
  })

  it('rejects nonexistent and evidence-type-mismatched material references', () => {
    const scopedSchema = createScopedSchema(envelope([paintEvidence()]))
    expect(scopedSchema).toBeDefined()
    if (!scopedSchema) return

    expect(scopedSchema.safeParse(withBinding('paint', 'missing')).success).toBe(false)
    expect(scopedSchema.safeParse(withBinding('local-component', 'paint-1')).success).toBe(false)
  })

  it.each([
    ['component', 'local-component', 'component-1'],
    ['variable', 'local-variable', 'variable-1'],
    ['content', 'content', 'content-1'],
    ['image', 'image', 'asset-1'],
    ['paint', 'paint', 'paint-1'],
  ] as const)('maps %s evidence only to %s bindings', (evidenceType, bindingKind, refId) => {
    const scopedSchema = createScopedSchema(envelope([materialEvidence(evidenceType)]))
    expect(scopedSchema).toBeDefined()
    if (!scopedSchema) return
    expect(scopedSchema.safeParse(withBinding(bindingKind, refId, `e-${evidenceType}`)).success).toBe(true)
  })
})

function validIntent() {
  return {
    schemaVersion: 1 as const,
    composition: {
      schemaVersion: 1 as const,
      nodes: [
        { id: 'root', role: 'page', parentId: null, placement: 'root' as const, layout: 'flow' as const, size: { width: { min: 1, max: 1200 }, height: { min: 1, max: 1200 } } },
        { id: 'child', role: 'hero', parentId: 'root', placement: 'flow' as const, layout: 'none' as const, size: { width: { min: 1, max: 1200 }, height: { min: 1, max: 1200 } } },
      ],
    },
    materialBindings: {
      schemaVersion: 1 as const,
      items: [{ id: 'binding-1', nodeId: 'child', kind: 'paint' as const, refId: 'paint-1' }],
    },
    citations: {
      schemaVersion: 1 as const,
      items: [{ id: 'citation-1', evidenceId: 'e-paint', decision: 'Use contrast', subject: { kind: 'binding' as const, id: 'binding-1' } }],
    },
  }
}

function withBinding(
  kind: 'local-component' | 'local-variable' | 'content' | 'image' | 'paint',
  refId: string,
  evidenceId = 'e-paint',
) {
  return {
    ...validIntent(),
    materialBindings: {
      schemaVersion: 1 as const,
      items: [{ id: 'binding-1', nodeId: 'child', kind, refId }],
    },
    citations: {
      schemaVersion: 1 as const,
      items: [{ id: 'citation-1', evidenceId, decision: 'Use material', subject: { kind: 'binding' as const, id: 'binding-1' } }],
    },
  }
}

function envelope(evidence: readonly unknown[]) {
  return {
    schemaVersion: 1,
    task: {
      schemaVersion: 1,
      id: 'task-1',
      prompt: 'Create a card',
      intentMode: 'explore',
      target: { kind: 'document', id: 'document-1' },
      constraints: [],
    },
    evidence,
  }
}

function materialEvidence(evidenceType: 'component' | 'variable' | 'content' | 'image' | 'paint') {
  const common = {
    id: `e-${evidenceType}`,
    kind: 'local',
    origin: 'project',
    summary: `${evidenceType} evidence`,
    resourceId: `resource-${evidenceType}`,
    contentHash: HASH,
  }
  switch (evidenceType) {
    case 'component':
      return { ...common, evidenceType, componentId: 'component-1', variants: [] }
    case 'variable':
      return { ...common, evidenceType, variableId: 'variable-1', path: 'theme.color', valueType: 'color', serializedValue: '#fff' }
    case 'content':
      return { ...common, evidenceType, contentId: 'content-1', text: 'Hello' }
    case 'image':
      return { ...common, evidenceType, assetId: 'asset-1', mimeType: 'image/png', dimensions: { width: 10, height: 10 } }
    case 'paint':
      return { ...common, evidenceType, paintId: 'paint-1', paintKind: 'solid' }
  }
}

function paintEvidence() {
  return materialEvidence('paint')
}

function createScopedSchema(input: unknown): { safeParse(value: unknown): { success: boolean } } | undefined {
  const create = (intentSchemas as unknown as {
    createDesignIntentGraphSchema?: (brief: unknown) => { safeParse(value: unknown): { success: boolean } }
  }).createDesignIntentGraphSchema
  return create?.(input)
}

function rotate<T>(items: readonly T[], offset: number): T[] {
  if (items.length === 0) return []
  const start = offset % items.length
  return [...items.slice(start), ...items.slice(0, start)]
}
