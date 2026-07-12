import fc from 'fast-check'

const boundedToken = fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/)
const hash = fc
  .array(fc.constantFrom(...'0123456789abcdef'), { minLength: 64, maxLength: 64 })
  .map((characters) => characters.join(''))

const intentModes = ['continue', 'extend', 'explore', 'break', 'reference-directed'] as const

export const evidenceIdArbitrary = boundedToken.map((value) => `e-${value}`)

export const componentEvidenceArbitrary = fc
  .tuple(evidenceIdArbitrary, hash, fc.boolean(), fc.boolean(), fc.boolean())
  .map(([id, contentHash, swapVariants, swapFirstProperties, swapSecondProperties]) => {
    const variants = [
      {
        id: `variant-a-${id}`,
        name: 'Alpha',
        properties: permutePair(
          [{ name: 'alpha', value: '1' }, { name: 'zeta', value: '2' }],
          swapFirstProperties,
        ),
      },
      {
        id: `variant-z-${id}`,
        name: 'Zeta',
        properties: permutePair(
          [{ name: 'beta', value: '1' }, { name: 'omega', value: '2' }],
          swapSecondProperties,
        ),
      },
    ]
    return {
      id,
      kind: 'local' as const,
      origin: 'project' as const,
      summary: `Component ${id}`,
      resourceId: `resource-${id}`,
      contentHash,
      evidenceType: 'component' as const,
      componentId: `component-${id}`,
      variants: permutePair(variants, swapVariants),
    }
  })

export const forbiddenWireKeyArbitrary = fc
  .tuple(
    fc.constantFrom(
      'provider',
      'model',
      'apiKey',
      'token',
      'credentials',
      'messages',
      'rawRequest',
      'rawResponse',
      'chainOfThought',
      'reasoning',
    ),
    fc.constantFrom('original', 'upper', 'capitalized'),
  )
  .map(([key, casing]) => {
    if (casing === 'upper') return key.toUpperCase()
    if (casing === 'capitalized') return `${key[0]!.toUpperCase()}${key.slice(1)}`
    return key
  })

export const unknownWireKeyArbitrary = fc
  .stringMatching(/^[a-z][a-zA-Z0-9]{0,15}$/)
  .map((suffix) => `unknown_${suffix}`)

export const generationBriefEnvelopeArbitrary = fc
  .tuple(
    boundedToken,
    fc.uniqueArray(evidenceIdArbitrary, { minLength: 1, maxLength: 8 }),
    fc.array(fc.string({ minLength: 1, maxLength: 32 }), { maxLength: 5 }),
    fc.constantFrom(...intentModes),
  )
  .chain(([taskId, evidenceIds, constraints, intentMode]) =>
    fc.tuple(
      fc.constant({ taskId, evidenceIds, constraints, intentMode }),
      fc.array(fc.boolean(), { minLength: evidenceIds.length, maxLength: evidenceIds.length }),
      fc.array(hash, { minLength: evidenceIds.length, maxLength: evidenceIds.length }),
      fc.array(fc.integer({ min: 0, max: 8 }), { minLength: evidenceIds.length, maxLength: evidenceIds.length }),
    ),
  )
  .map(([{ taskId, evidenceIds, constraints, intentMode }, externalFlags, hashes, evidenceTypes]) => ({
    schemaVersion: 1 as const,
    task: {
      schemaVersion: 1 as const,
      id: `task-${taskId}`,
      prompt: `Create ${taskId}`,
      intentMode,
      target: { kind: 'document' as const, id: `target-${taskId}` },
      constraints,
    },
    evidence: evidenceIds.map((id, index) =>
      externalFlags[index]
        ? {
            id,
            kind: 'external' as const,
            origin: 'precedent' as const,
            summary: `External ${id}`,
            externalId: `precedent-${id}`,
            externalHash: hashes[index]!,
            rationale: `Selected for ${id}`,
          }
        : makeLocalEvidence(id, evidenceTypes[index]!, hashes[index]!),
    ),
  }))

export const designIntentGraphArbitrary = fc
  .tuple(fc.uniqueArray(boundedToken, { minLength: 1, maxLength: 7 }), fc.uniqueArray(evidenceIdArbitrary, { maxLength: 7 }))
  .map(([tokens, evidenceIds]) => {
    const nodeIds = tokens.map((token) => `node-${token}`)
    const nodes = nodeIds.map((id, index) => ({
      id,
      role: index === 0 ? 'root' : `item-${index}`,
      parentId: index === 0 ? null : nodeIds[0],
      placement: index === 0 ? ('root' as const) : ('flow' as const),
      layout: index === 0 ? ('flow' as const) : ('none' as const),
      size: { width: { min: 1, max: 1200 }, height: { min: 1, max: 1200 } },
    }))
    const bindingItems = nodeIds.slice(0, evidenceIds.length).map((nodeId, index) => ({
      id: `binding-${index}`,
      nodeId,
      kind: 'paint' as const,
      refId: `paint-${index}`,
    }))
    const citationItems = evidenceIds.map((evidenceId, index) => ({
      id: `citation-${index}`,
      evidenceId,
      decision: `Decision ${index}`,
      subject: bindingItems[index]
        ? { kind: 'binding' as const, id: bindingItems[index].id }
        : { kind: 'node' as const, id: nodeIds[0] },
    }))

    return {
      schemaVersion: 1 as const,
      composition: { schemaVersion: 1 as const, nodes },
      materialBindings: { schemaVersion: 1 as const, items: bindingItems },
      citations: { schemaVersion: 1 as const, items: citationItems },
    }
  })

function makeLocalEvidence(id: string, evidenceType: number, contentHash: string) {
  const common = {
    id,
    kind: 'local' as const,
    origin: 'project' as const,
    summary: `Local ${id}`,
    resourceId: `resource-${id}`,
    contentHash,
  }

  switch (evidenceType) {
    case 0:
      return {
        ...common,
        evidenceType: 'structural-subgraph' as const,
        rootIds: [`node-${id}`],
        nodes: [{
          id: `node-${id}`,
          parentId: null,
          role: 'root',
          nativeType: 'frame' as const,
          dimensions: { width: 320, height: 240 },
        }],
      }
    case 1:
      return {
        ...common,
        evidenceType: 'component' as const,
        componentId: `component-${id}`,
        variants: [
          {
            id: `variant-z-${id}`,
            name: 'Zeta',
            properties: [{ name: 'zeta', value: '2' }, { name: 'alpha', value: '1' }],
          },
          {
            id: `variant-a-${id}`,
            name: 'Alpha',
            properties: [{ name: 'omega', value: '2' }, { name: 'beta', value: '1' }],
          },
        ],
      }
    case 2:
      return {
        ...common,
        evidenceType: 'variable' as const,
        variableId: `variable-${id}`,
        path: `theme.${id}`,
        valueType: 'string' as const,
        serializedValue: 'value',
      }
    case 3:
      return { ...common, evidenceType: 'content' as const, contentId: `content-${id}`, text: `Content ${id}` }
    case 4:
      return {
        ...common,
        evidenceType: 'image' as const,
        assetId: `asset-${id}`,
        mimeType: 'image/png' as const,
        dimensions: { width: 640, height: 480 },
      }
    case 5:
      return { ...common, evidenceType: 'paint' as const, paintId: `paint-${id}`, paintKind: 'solid' as const }
    case 6:
      return {
        ...common,
        evidenceType: 'project-context' as const,
        clusterId: `cluster-${id}`,
        medium: 'web' as const,
        principles: ['Clear hierarchy'],
      }
    case 7:
      return {
        ...common,
        evidenceType: 'taste' as const,
        dimensions: [{ name: 'density', preference: 'balanced', confidence: 0.75 }],
      }
    default:
      return {
        ...common,
        evidenceType: 'quality-gate' as const,
        gateId: `gate-${id}`,
        metric: 'contrast-ratio',
        comparator: 'gte' as const,
        threshold: 4.5,
      }
  }
}

function permutePair<T>(items: readonly [T, T] | readonly T[], swap: boolean): T[] {
  return swap ? [items[1]!, items[0]!] : [items[0]!, items[1]!]
}
