import { describe, expect, it } from 'vitest'
import { GenerationBriefEnvelopeSchema, canonicalizeGenerationBriefEnvelope } from './evidence'
import * as evidenceSchemas from './evidence'

const HASH = 'a'.repeat(64)
const INTENT_MODES = ['continue', 'extend', 'explore', 'break', 'reference-directed'] as const
const EXPECTED_MAX_GENERATION_BRIEF_BYTES = 1_000_000

describe('GenerationBriefEnvelopeSchema', () => {
  it('exports bounded pilot caps for aggregate and component payloads', () => {
    expect(evidenceSchemas).toMatchObject({
      MAX_GENERATION_BRIEF_BYTES: EXPECTED_MAX_GENERATION_BRIEF_BYTES,
      MAX_GENERATION_EVIDENCE_ITEMS: 64,
      MAX_COMPONENT_VARIANTS: 16,
      MAX_COMPONENT_PROPERTIES: 16,
      MAX_COMPONENT_PROPERTY_VALUE_LENGTH: 500,
    })
  })

  it('enforces exact evidence, component variant, property, and property-value caps', () => {
    const component = localEvidenceFixtures()[1] as Record<string, unknown>
    const property = { name: 'state', value: 'x'.repeat(500) }
    const variant = (index: number, properties = [property]) => ({
      id: `variant-${index}`,
      name: `Variant ${index}`,
      properties,
    })
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{ ...component, variants: Array.from({ length: 16 }, (_, index) => variant(index)) }])).success).toBe(true)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{ ...component, variants: Array.from({ length: 17 }, (_, index) => variant(index)) }])).success).toBe(false)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{ ...component, variants: [variant(1, Array.from({ length: 16 }, (_, index) => ({ name: `property-${index}`, value: 'x' })))] }])).success).toBe(true)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{ ...component, variants: [variant(1, Array.from({ length: 17 }, (_, index) => ({ name: `property-${index}`, value: 'x' })))] }])).success).toBe(false)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{ ...component, variants: [variant(1, [{ name: 'state', value: 'x'.repeat(501) }])] }])).success).toBe(false)
    const evidence = Array.from({ length: 64 }, (_, index) => ({ ...externalEvidence(`e-${index}`, `precedent-${index}`, HASH) }))
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope(evidence)).success).toBe(true)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([...evidence, externalEvidence('e-64', 'precedent-64', HASH)])).success).toBe(false)
  })

  it('accepts the exact UTF-8 byte boundary and rejects one byte above it', () => {
    const atLimit = envelopeAtUtf8Size(EXPECTED_MAX_GENERATION_BRIEF_BYTES)
    const aboveLimit = envelopeAtUtf8Size(EXPECTED_MAX_GENERATION_BRIEF_BYTES + 1)
    expect(utf8Size(atLimit)).toBe(EXPECTED_MAX_GENERATION_BRIEF_BYTES)
    expect(GenerationBriefEnvelopeSchema.safeParse(atLimit).success).toBe(true)
    const rejected = GenerationBriefEnvelopeSchema.safeParse(aboveLimit)
    expect(rejected.success).toBe(false)
    if (rejected.success) return
    expect(rejected.error.issues).toContainEqual({
      code: 'custom',
      path: [],
      message: 'Generation brief exceeds 1000000 UTF-8 bytes',
    })
  })

  it('counts multibyte Unicode by UTF-8 bytes rather than JavaScript string length', () => {
    const unicode = envelope(Array.from({ length: 60 }, (_, index) => ({
      ...localEvidenceCommon(),
      id: `e-unicode-${index}`,
      resourceId: `resource-unicode-${index}`,
      evidenceType: 'content',
      contentId: `content-unicode-${index}`,
      text: 'é'.repeat(9_000),
    })))
    expect(JSON.stringify(unicode).length).toBeLessThan(EXPECTED_MAX_GENERATION_BRIEF_BYTES)
    expect(utf8Size(unicode)).toBeGreaterThan(EXPECTED_MAX_GENERATION_BRIEF_BYTES)
    expect(GenerationBriefEnvelopeSchema.safeParse(unicode).success).toBe(false)
  })

  it('accepts exactly the five planning intent modes', () => {
    for (const intentMode of INTENT_MODES) {
      expect(GenerationBriefEnvelopeSchema.safeParse(envelope([], intentMode)).success).toBe(true)
    }
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([], 'generate')).success).toBe(false)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([], 'edit')).success).toBe(false)
  })

  it('accepts every strict typed local evidence payload', () => {
    for (const evidence of localEvidenceFixtures()) {
      expect(GenerationBriefEnvelopeSchema.safeParse(envelope([evidence])).success).toBe(true)
    }
  })

  it('rejects duplicate, unresolved, and cyclic structural subgraphs', () => {
    const structural = structuralEvidenceFixture()
    const node = structural.nodes[0]
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{ ...structural, nodes: [node, node] }])).success).toBe(false)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{ ...structural, rootIds: ['missing'] }])).success).toBe(false)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{
      ...structural,
      rootIds: ['a'],
      nodes: [
        { ...node, id: 'a', parentId: 'b' },
        { ...node, id: 'b', parentId: 'a' },
      ],
    }])).success).toBe(false)
  })

  it('accepts exactly the current engine-native structural node vocabulary', () => {
    const nativeTypes = ['frame', 'rect', 'ellipse', 'text', 'line', 'arrow', 'image', 'path', 'slice', 'section']
    const structural = structuralEvidenceFixture()
    for (const nativeType of nativeTypes) {
      expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{
        ...structural,
        nodes: [{ ...structural.nodes[0], nativeType }],
      }])).success).toBe(true)
    }
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{
      ...structural,
      nodes: [{ ...structural.nodes[0], nativeType: 'component' }],
    }])).success).toBe(false)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{
      ...structural,
      nodes: [{ ...structural.nodes[0], nativeType: 'instance' }],
    }])).success).toBe(false)
  })

  it('rejects arbitrary payloads, raw image bytes, and unbounded local fields', () => {
    const image = localEvidenceFixtures()[4]!
    const content = localEvidenceFixtures()[3]!
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{ ...image, dataUri: 'data:image/png;base64,AAAA' }])).success).toBe(false)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{ ...content, text: 'x'.repeat(20_001) }])).success).toBe(false)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{ ...content, payload: { arbitrary: true } }])).success).toBe(false)
  })

  it('canonicalizes every nested ID-bearing set while preserving documented semantic arrays', () => {
    const structural = {
      ...structuralEvidenceFixture(),
      id: 'e-structural',
      resourceId: 'resource-structural',
      rootIds: ['root-z', 'root-a'],
      nodes: [
        { id: 'root-z', parentId: null, role: 'secondary', nativeType: 'section', dimensions: { width: 100, height: 100 } },
        { id: 'child-m', parentId: 'root-a', role: 'child', nativeType: 'text', dimensions: { width: 10, height: 10 } },
        { id: 'root-a', parentId: null, role: 'primary', nativeType: 'frame', dimensions: { width: 200, height: 100 } },
      ],
    }
    const component = {
      ...(localEvidenceFixtures()[1] as Record<string, unknown>),
      id: 'e-component',
      resourceId: 'resource-component',
      variants: [
        { id: 'variant-z', name: 'Z', properties: [{ name: 'zeta', value: '1' }, { name: 'alpha', value: '2' }] },
        { id: 'variant-a', name: 'A', properties: [{ name: 'size', value: 'small' }] },
      ],
    }
    const taste = {
      ...(localEvidenceFixtures()[7] as Record<string, unknown>),
      id: 'e-taste',
      resourceId: 'resource-taste',
      dimensions: [
        { name: 'warmth', preference: 'warm', confidence: 0.7 },
        { name: 'density', preference: 'balanced', confidence: 0.8 },
      ],
    }
    const project = {
      ...(localEvidenceFixtures()[6] as Record<string, unknown>),
      id: 'e-project',
      resourceId: 'resource-project',
      principles: ['Primary principle', 'Secondary principle'],
    }
    const input = envelope([structural, component, taste, project])
    input.task.constraints = ['Z constraint', 'A constraint']
    const parsed = GenerationBriefEnvelopeSchema.parse(input)
    const permutedInput = {
      ...input,
      task: { ...input.task, constraints: [...input.task.constraints].reverse() },
      evidence: [
        project,
        { ...taste, dimensions: [...taste.dimensions].reverse() },
        { ...component, variants: [...component.variants].reverse().map((variant) => ({ ...variant, properties: [...variant.properties].reverse() })) },
        { ...structural, rootIds: [...structural.rootIds].reverse(), nodes: [...structural.nodes].reverse() },
      ],
    }
    const permuted = GenerationBriefEnvelopeSchema.parse(permutedInput)
    expect(permuted).toEqual(parsed)
    expect(
      canonicalizeGenerationBriefEnvelope(
        permutedInput as Parameters<typeof canonicalizeGenerationBriefEnvelope>[0],
      ),
    ).toEqual(parsed)
    const parsedEvidence = parsed.evidence.filter((item) => item.kind === 'local')
    const parsedStructural = parsedEvidence.find((item) => item.evidenceType === 'structural-subgraph')!
    const parsedComponent = parsedEvidence.find((item) => item.evidenceType === 'component')!
    const parsedTaste = parsedEvidence.find((item) => item.evidenceType === 'taste')!
    const parsedProject = parsedEvidence.find((item) => item.evidenceType === 'project-context')!
    expect(parsed.task.constraints).toEqual(['A constraint', 'Z constraint'])
    expect(parsedStructural.rootIds).toEqual(['root-a', 'root-z'])
    expect(parsedStructural.nodes.map(({ id }) => id)).toEqual(['child-m', 'root-a', 'root-z'])
    expect(parsedComponent.variants.map(({ id }) => id)).toEqual(['variant-a', 'variant-z'])
    expect(parsedComponent.variants[1]!.properties.map(({ name }) => name)).toEqual(['alpha', 'zeta'])
    expect(parsedTaste.dimensions.map(({ name }) => name)).toEqual(['density', 'warmth'])
    expect(parsedProject.principles).toEqual(['Primary principle', 'Secondary principle'])
  })

  it('directly canonicalizes raw component variants and properties exactly like schema parse', () => {
    const component = {
      ...localEvidenceCommon(),
      evidenceType: 'component',
      componentId: 'component-raw',
      variants: [
        {
          id: 'variant-middle',
          name: 'Middle',
          properties: [
            { name: 'middle', value: '1' },
            { name: 'zeta', value: '2' },
            { name: 'alpha', value: '3' },
          ],
        },
        {
          id: 'variant-zeta',
          name: 'Zeta',
          properties: [{ name: 'theta', value: '1' }, { name: 'beta', value: '2' }],
        },
        {
          id: 'variant-alpha',
          name: 'Alpha',
          properties: [{ name: 'gamma', value: '1' }, { name: 'delta', value: '2' }],
        },
      ],
    }
    const raw = envelope([component]) as Parameters<typeof canonicalizeGenerationBriefEnvelope>[0]
    const parsed = GenerationBriefEnvelopeSchema.parse(raw)
    const canonical = canonicalizeGenerationBriefEnvelope(raw)
    expect(canonical).toEqual(parsed)
    expect(canonicalizeGenerationBriefEnvelope(canonical)).toEqual(canonical)
    const canonicalComponent = canonical.evidence[0]
    if (!canonicalComponent) throw new Error('Expected canonical component evidence')
    if (canonicalComponent.kind !== 'local') throw new Error('Expected local component evidence')
    if (canonicalComponent.evidenceType !== 'component') throw new Error('Expected component evidence type')
    expect(canonicalComponent.variants.map(({ id }) => id)).toEqual(['variant-alpha', 'variant-middle', 'variant-zeta'])
    expect(canonicalComponent.variants[1]!.properties.map(({ name }) => name)).toEqual(['alpha', 'middle', 'zeta'])
  })

  it('rejects duplicate evidence IDs and duplicate external references', () => {
    const first = externalEvidence('e-1', 'precedent-1', HASH)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([first, { ...first, id: 'e-2' }])).success).toBe(false)
    expect(
      GenerationBriefEnvelopeSchema.safeParse(
        envelope([first, externalEvidence('e-2', 'precedent-1', 'b'.repeat(64))]),
      ).success,
    ).toBe(false)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([first, { ...first }])).success).toBe(false)
  })

  it('rejects incomplete external ID/hash pairs and non-canonical hashes', () => {
    const external = externalEvidence('e-1', 'precedent-1', HASH)
    const { externalHash: _hash, ...withoutHash } = external
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([withoutHash])).success).toBe(false)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{ ...external, externalHash: 'A'.repeat(64) }])).success).toBe(false)
  })

  it('rejects duplicate and colliding local material authorization keys', () => {
    const component = localEvidenceFixtures()[1] as Record<string, unknown>
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([
      { ...component, id: 'e-component-1', resourceId: 'resource-component-1' },
      { ...component, id: 'e-component-2', resourceId: 'resource-component-2' },
    ])).success).toBe(false)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([{
      ...component,
      componentId: 'shared-component-key',
      variants: [{ id: 'shared-component-key', name: 'Default', properties: [] }],
    }])).success).toBe(false)
    expect(GenerationBriefEnvelopeSchema.safeParse(envelope([
      { ...component, id: 'e-component-1', componentId: 'component-1', variants: [{ id: 'shared-variant', name: 'A', properties: [] }] },
      { ...component, id: 'e-component-2', resourceId: 'resource-2', componentId: 'component-2', variants: [{ id: 'shared-variant', name: 'B', properties: [] }] },
    ])).success).toBe(false)

    for (const fixtureIndex of [2, 3, 4, 5]) {
      const material = localEvidenceFixtures()[fixtureIndex] as Record<string, unknown>
      expect(GenerationBriefEnvelopeSchema.safeParse(envelope([
        { ...material, id: `e-${fixtureIndex}-1`, resourceId: `resource-${fixtureIndex}-1` },
        { ...material, id: `e-${fixtureIndex}-2`, resourceId: `resource-${fixtureIndex}-2` },
      ])).success).toBe(false)
    }
  })

})

function envelope(evidence: readonly unknown[], intentMode: string = 'explore') {
  return {
    schemaVersion: 1,
    task: {
      schemaVersion: 1,
      id: 'task-1',
      prompt: 'Create a card',
      intentMode,
      target: { kind: 'document', id: 'document-1' },
      constraints: ['Preserve content'],
    },
    evidence,
  }
}

function localEvidenceFixtures() {
  const common = localEvidenceCommon()
  return [
    structuralEvidenceFixture(),
    {
      ...common,
      evidenceType: 'component',
      componentId: 'component-1',
      variants: [{ id: 'variant-1', name: 'Default', properties: [{ name: 'state', value: 'default' }] }],
    },
    { ...common, evidenceType: 'variable', variableId: 'variable-1', path: 'theme.color', valueType: 'color', serializedValue: '#ffffff' },
    { ...common, evidenceType: 'content', contentId: 'content-1', text: 'Hello' },
    { ...common, evidenceType: 'image', assetId: 'asset-1', mimeType: 'image/png', dimensions: { width: 640, height: 480 } },
    { ...common, evidenceType: 'paint', paintId: 'paint-1', paintKind: 'solid' },
    { ...common, evidenceType: 'project-context', clusterId: 'cluster-1', medium: 'web', principles: ['Clear hierarchy'] },
    { ...common, evidenceType: 'taste', dimensions: [{ name: 'density', preference: 'balanced', confidence: 0.8 }] },
    { ...common, evidenceType: 'quality-gate', gateId: 'gate-1', metric: 'contrast-ratio', comparator: 'gte', threshold: 4.5 },
  ]
}

function localEvidenceCommon() {
  return {
    id: 'e-1',
    kind: 'local',
    origin: 'project',
    summary: 'Local evidence',
    resourceId: 'resource-1',
    contentHash: HASH,
  }
}

function structuralEvidenceFixture() {
  const common = localEvidenceCommon()
  const node = {
    id: 'node-1',
    parentId: null,
    role: 'root',
    nativeType: 'frame',
    dimensions: { width: 320, height: 240 },
  }
  return { ...common, evidenceType: 'structural-subgraph', rootIds: ['node-1'], nodes: [node] }
}

function externalEvidence(id: string, externalId: string, externalHash: string) {
  return {
    id,
    kind: 'external',
    origin: 'precedent',
    summary: 'External evidence',
    externalId,
    externalHash,
    rationale: 'Provides a structural precedent',
  }
}

function envelopeAtUtf8Size(targetBytes: number) {
  const evidence = Array.from({ length: 52 }, (_, index) => ({
    ...localEvidenceCommon(),
    id: `e-sized-${index}`,
    resourceId: `resource-sized-${index}`,
    evidenceType: 'content',
    contentId: `content-sized-${index}`,
    text: '',
  }))
  const result = envelope(evidence)
  let remaining = targetBytes - utf8Size(result)
  for (const item of evidence) {
    const added = Math.min(20_000, remaining)
    item.text = 'x'.repeat(added)
    remaining -= added
  }
  if (remaining !== 0) throw new Error(`Unable to construct ${targetBytes}-byte envelope`)
  return result
}

function utf8Size(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength
}
