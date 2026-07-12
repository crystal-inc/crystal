import fc from 'fast-check'

const boundedToken = fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/)
const hash = fc
  .array(fc.constantFrom(...'0123456789abcdef'), { minLength: 64, maxLength: 64 })
  .map((characters) => characters.join(''))

export const evidenceIdArbitrary = boundedToken.map((value) => `e-${value}`)

export const generationBriefEnvelopeArbitrary = fc
  .tuple(
    boundedToken,
    fc.uniqueArray(evidenceIdArbitrary, { minLength: 1, maxLength: 8 }),
    fc.array(fc.string({ minLength: 1, maxLength: 32 }), { maxLength: 5 }),
  )
  .chain(([taskId, evidenceIds, constraints]) =>
    fc.tuple(
      fc.constant({ taskId, evidenceIds, constraints }),
      fc.array(fc.boolean(), { minLength: evidenceIds.length, maxLength: evidenceIds.length }),
      fc.array(hash, { minLength: evidenceIds.length, maxLength: evidenceIds.length }),
    ),
  )
  .map(([{ taskId, evidenceIds, constraints }, externalFlags, hashes]) => ({
    schemaVersion: 1 as const,
    task: {
      schemaVersion: 1 as const,
      id: `task-${taskId}`,
      prompt: `Create ${taskId}`,
      intentMode: 'generate' as const,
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
          }
        : {
            id,
            kind: 'local' as const,
            origin: 'project' as const,
            summary: `Local ${id}`,
            resourceId: `node-${id}`,
            contentHash: hashes[index]!,
          },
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
      size: {
        width: { min: 1, max: 1200 },
        height: { min: 1, max: 1200 },
      },
    }))
    const materialBindings = nodeIds.slice(0, evidenceIds.length).map((nodeId, index) => ({
      id: `binding-${index}`,
      nodeId,
      kind: 'paint' as const,
      refId: `paint-${index}`,
    }))
    const citations = evidenceIds.map((evidenceId, index) => ({
      id: `citation-${index}`,
      evidenceId,
      decision: `Decision ${index}`,
      subject: materialBindings[index]
        ? { kind: 'binding' as const, id: materialBindings[index].id }
        : { kind: 'node' as const, id: nodeIds[0] },
    }))

    return {
      schemaVersion: 1 as const,
      evidenceIds,
      composition: { schemaVersion: 1 as const, nodes },
      materialBindings,
      citations,
    }
  })
