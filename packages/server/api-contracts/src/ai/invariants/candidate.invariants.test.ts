import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  CANDIDATE_LIMITS,
  CandidateAuthorizationSchema,
  CandidateTurnResultSchema,
  GenerateCandidateRequestSchema,
  NativeCandidateProgramSchema,
  createCandidateTurnResultSchema,
} from '../candidate'

const HASH = 'a'.repeat(64)

describe('candidate wire invariants', () => {
  it('canonically roundtrips every valid executor result', () => {
    fc.assert(fc.property(fc.constantFrom(htmlCompleteResult(), nativeCompleteResult()), (input) => {
      const parsed = CandidateTurnResultSchema.parse(input)
      expect(CandidateTurnResultSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed)
    }))
  })

  it('roundtrips valid artifact-bound generation requests', () => {
    fc.assert(fc.property(wireToken(), hash(), hash(), (suffix, artifactHash, planHash) => {
      const input = {
        ...generateRequest(),
        candidateRunId: `candidate-${suffix}`,
        idempotencyKey: `idem-${suffix}`,
        planArtifactHash: artifactHash,
        expectedPlanHash: planHash,
      }
      const parsed = GenerateCandidateRequestSchema.parse(input)
      expect(GenerateCandidateRequestSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed)
    }))
  })

  it('rejects every string and collection immediately past its public bound', () => {
    fc.assert(fc.property(fc.constantFrom('x', 'é'), (character) => {
      const native = nativeCompleteResult()
      const html = htmlCompleteResult()
      const root = html.source.layerTree.root
      expect(NativeCandidateProgramSchema.safeParse({
        ...native.source.program,
        nodes: [{ ...native.source.program.nodes[0], name: character.repeat(CANDIDATE_LIMITS.maxStringLength + 1) }],
      }).success).toBe(false)
      expect(CandidateAuthorizationSchema.safeParse({
        authorizedEvidenceIds: [],
        authorizedMaterialRefs: Array.from({ length: CANDIDATE_LIMITS.maxAuthorizedRefs + 1 }, (_, index) => `material-${index}`),
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, sanitizedDocument: character.repeat(CANDIDATE_LIMITS.maxDocumentLength + 1) },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: {
          ...html.source,
          layerTree: {
            ...html.source.layerTree,
            assets: Array.from({ length: CANDIDATE_LIMITS.maxNodes + 1 }, (_, index) => ({ id: `asset-${index}`, dataUrl: 'data:,' })),
          },
        },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: {
          ...html.source,
          layerTree: {
            ...html.source.layerTree,
            root: {
              ...root,
              fills: Array.from({ length: CANDIDATE_LIMITS.maxPaints + 1 }, () => ({
                type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 },
              })),
              effects: Array.from({ length: CANDIDATE_LIMITS.maxEffects + 1 }, () => ({
                type: 'drop-shadow', color: { r: 0, g: 0, b: 0, a: 1 }, offset: { x: 0, y: 0 }, blur: 1, spread: 0,
              })),
            },
          },
        },
      }).success).toBe(false)
      expect(NativeCandidateProgramSchema.safeParse({
        ...native.source.program,
        nodes: Array.from({ length: CANDIDATE_LIMITS.maxNodes + 1 }, (_, index) => ({
          ...native.source.program.nodes[0], id: `node-${index}`,
        })),
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: {
          ...html.source,
          warnings: Array.from({ length: CANDIDATE_LIMITS.maxWarnings + 1 }, () => ({ code: 'IMPORT_PARTIAL', message: 'warning' })),
        },
      }).success).toBe(false)

      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        decisionManifest: {
          schemaVersion: 1,
          entries: [{
            candidateElementId: 'root',
            evidenceIds: Array.from({ length: CANDIDATE_LIMITS.maxDecisionRefs + 1 }, (_, index) => `evidence-${index}`),
            materialRefs: [],
          }],
        },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: {
          ...html.source,
          sourceMap: {
            schemaVersion: 1,
            entries: [{
              candidateElementId: 'root',
              normalizedPaths: Array.from({ length: CANDIDATE_LIMITS.maxPathsPerElement + 1 }, (_, index) => [index]),
            }],
          },
        },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: {
          ...html.source,
          browserRender: { ...html.source.browserRender, byteLength: CANDIDATE_LIMITS.maxBrowserRenderBytes + 1 },
        },
      }).success).toBe(false)

      const nativeRoot = native.source.program.nodes[0]!
      expect(NativeCandidateProgramSchema.safeParse({
        ...native.source.program,
        nodes: [{
          ...nativeRoot,
          fills: Array.from({ length: CANDIDATE_LIMITS.maxPaints + 1 }, () => ({
            kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 },
          })),
        }],
      }).success).toBe(false)
      expect(NativeCandidateProgramSchema.safeParse({
        ...native.source.program,
        nodes: [{
          ...nativeRoot,
          fills: [{
            kind: 'linear-gradient', angle: 0,
            stops: Array.from({ length: CANDIDATE_LIMITS.maxGradientStops + 1 }, (_, index) => ({
              position: index / CANDIDATE_LIMITS.maxGradientStops,
              color: { r: 0, g: 0, b: 0, a: 1 },
            })),
          }],
        }],
      }).success).toBe(false)
      expect(NativeCandidateProgramSchema.safeParse({
        ...native.source.program,
        nodes: [{
          ...nativeRoot,
          effects: Array.from({ length: CANDIDATE_LIMITS.maxEffects + 1 }, () => ({ kind: 'blur', radius: 1 })),
        }],
      }).success).toBe(false)
      expect(NativeCandidateProgramSchema.safeParse({
        ...native.source.program,
        nodes: [{
          ...nativeRoot,
          variableRefs: Array.from({ length: CANDIDATE_LIMITS.maxVariableRefs + 1 }, (_, index) => ({
            property: `property-${index}`, variableRef: `variable-${index}`,
          })),
        }],
      }).success).toBe(false)
    }), { numRuns: 2 })
  })

  it('bounds every imported layer-tree number, string, node count, and depth', () => {
    fc.assert(fc.property(fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY), (value) => {
      const html = htmlCompleteResult()
      const root = html.source.layerTree.root
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, layerTree: { ...html.source.layerTree, root: { ...root, rect: { ...root.rect, x: value } } } },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: {
          ...html.source,
          layerTree: {
            ...html.source.layerTree,
            root: {
              ...root,
              strokes: [{ color: { r: 0, g: 0, b: 0, a: 1 }, weight: value }],
              effects: [{ type: 'drop-shadow', color: { r: 0, g: 0, b: 0, a: 1 }, offset: { x: 0, y: 0 }, blur: value, spread: 0 }],
            },
          },
        },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, layerTree: { ...html.source.layerTree, root: { ...root, rect: { ...root.rect, x: CANDIDATE_LIMITS.maxGeometryMagnitude + 1 } } } },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, layerTree: { ...html.source.layerTree, root: { ...root, name: 'x'.repeat(CANDIDATE_LIMITS.maxStringLength + 1) } } },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, layerTree: layerTreeWithChildren(CANDIDATE_LIMITS.maxNodes) },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, layerTree: deepLayerTree(CANDIDATE_LIMITS.maxTreeDepth + 1) },
      }).success).toBe(false)
    }))
  })

  it('rejects paths and trees immediately past depth bounds', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 3 }), (offset) => {
      const html = htmlCompleteResult()
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: {
          ...html.source,
          sourceMap: {
            schemaVersion: 1,
            entries: [{ candidateElementId: 'root', normalizedPaths: [Array(CANDIDATE_LIMITS.maxPathDepth + 1 + offset).fill(0)] }],
          },
        },
      }).success).toBe(false)

      const count = CANDIDATE_LIMITS.maxTreeDepth + 1 + offset
      expect(NativeCandidateProgramSchema.safeParse({
        schemaVersion: 1,
        rootId: 'node-0',
        nodes: Array.from({ length: count }, (_, index) => ({
          id: `node-${index}`,
          parentId: index === 0 ? null : `node-${index - 1}`,
          decisionId: `decision-${index}`,
          kind: 'frame',
          name: `Node ${index}`,
          geometry: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
          fixedArtboard: index === 0,
          layout: { kind: 'freeform' },
        })),
      }).success).toBe(false)
    }))
  })

  it('rejects duplicate candidate element IDs in every declared set', () => {
    fc.assert(fc.property(wireToken(), (suffix) => {
      const duplicate = `element-${suffix}`
      const html = htmlCompleteResult()
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: { ...html.source, declaredCandidateElementIds: [duplicate, duplicate] },
      }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({
        ...html,
        source: {
          ...html.source,
          sourceMap: { schemaVersion: 1, entries: [
            { candidateElementId: duplicate, normalizedPaths: [[0]] },
            { candidateElementId: duplicate, normalizedPaths: [[1]] },
          ] },
        },
      }).success).toBe(false)
      const native = nativeCompleteResult()
      expect(NativeCandidateProgramSchema.safeParse({
        ...native.source.program,
        nodes: [native.source.program.nodes[0], native.source.program.nodes[0]],
      }).success).toBe(false)
    }))
  })

  it('rejects every unauthorized evidence or material reference', () => {
    fc.assert(fc.property(wireToken(), fc.boolean(), (suffix, mutateEvidence) => {
      const schema = createCandidateTurnResultSchema({
        authorizedEvidenceIds: ['evidence-1'], authorizedMaterialRefs: ['paint-1'],
      })
      const result = nativeCompleteResult()
      const entry = result.decisionManifest.entries[0]!
      const changed = {
        ...result,
        decisionManifest: { schemaVersion: 1, entries: [{
          ...entry,
          evidenceIds: mutateEvidence ? [`unknown-${suffix}`] : entry.evidenceIds,
          materialRefs: mutateEvidence ? entry.materialRefs : [`unknown-${suffix}`],
        }] },
      }
      expect(schema.safeParse(changed).success).toBe(false)
    }))
  })

  it('rejects every non-finite geometry number', () => {
    fc.assert(fc.property(fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY), fc.constantFrom('x', 'y', 'width', 'height', 'rotation'), (value, field) => {
      const result = nativeCompleteResult()
      expect(NativeCandidateProgramSchema.safeParse({
        ...result.source.program,
        nodes: [{ ...result.source.program.nodes[0]!, geometry: { ...result.source.program.nodes[0]!.geometry, [field]: value } }],
      }).success).toBe(false)
    }))
  })

  it('rejects unknown executor, result, source, and program union members', () => {
    fc.assert(fc.property(wireToken(), (suffix) => {
      const html = htmlCompleteResult()
      const native = nativeCompleteResult()
      expect(CandidateTurnResultSchema.safeParse({ ...html, executorId: `executor-${suffix}` }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({ ...html, kind: `result-${suffix}` }).success).toBe(false)
      expect(CandidateTurnResultSchema.safeParse({ ...html, source: { ...html.source, kind: `source-${suffix}` } }).success).toBe(false)
      expect(NativeCandidateProgramSchema.safeParse({
        ...native.source.program,
        nodes: [{ ...native.source.program.nodes[0], kind: `node-${suffix}` }],
      }).success).toBe(false)
    }))
  })
})

function wireToken() {
  return fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/)
}

function hash() {
  return fc.array(fc.constantFrom(...'0123456789abcdef'), { minLength: 64, maxLength: 64 }).map((value) => value.join(''))
}

function generateRequest() {
  return {
    schemaVersion: 1,
    workspaceId: 'workspace-1',
    runId: 'run-1',
    candidateRunId: 'candidate-run-1',
    idempotencyKey: 'idem-1',
    clientTraceId: 'trace-1',
    planArtifactId: 'artifact-1',
    planArtifactHash: HASH,
    expectedPlanHash: HASH,
  }
}

function htmlCompleteResult() {
  return {
    schemaVersion: 1,
    kind: 'complete' as const,
    executorId: 'html-css-v1' as const,
    source: {
      kind: 'html-css-v1' as const,
      declaredCandidateElementIds: ['root'],
      sanitizedDocument: '<main data-glaze-node-id="root">Hello</main>',
      documentHash: HASH,
      layerTree: {
        root: {
          kind: 'frame' as const,
          name: 'Root',
          rect: { x: 0, y: 0, width: 320, height: 200 },
          opacity: 1,
          fills: [],
          cornerRadius: 0,
          children: [],
        },
        assets: [],
      },
      sourceMap: { schemaVersion: 1, entries: [{ candidateElementId: 'root', normalizedPaths: [[0]] }] },
      browserRender: {
        artifactId: 'render-1', artifactHash: HASH, mimeType: 'image/png' as const,
        byteLength: 128, width: 320, height: 200,
      },
      hydratedRenderInputHash: HASH,
      warnings: [],
    },
    decisionManifest: {
      schemaVersion: 1,
      entries: [{ candidateElementId: 'root', evidenceIds: ['evidence-1'], materialRefs: ['paint-1'] }],
    },
    usage: { schemaVersion: 1, inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    traceId: 'trace-1',
  }
}

function nativeCompleteResult() {
  return {
    schemaVersion: 1,
    kind: 'complete' as const,
    executorId: 'native-dsl-v1' as const,
    source: {
      kind: 'native-dsl-v1' as const,
      program: {
        schemaVersion: 1,
        rootId: 'root',
        nodes: [{
          id: 'root', parentId: null, decisionId: 'decision-root', kind: 'frame' as const, name: 'Root',
          geometry: { x: 0, y: 0, width: 320, height: 200, rotation: 0 },
          fixedArtboard: true,
          layout: { kind: 'freeform' as const },
        }],
      },
      programHash: HASH,
    },
    decisionManifest: {
      schemaVersion: 1,
      entries: [{ candidateElementId: 'root', evidenceIds: ['evidence-1'], materialRefs: ['paint-1'] }],
    },
    usage: { schemaVersion: 1, inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    traceId: 'trace-1',
  }
}

function layerTreeWithChildren(childCount: number) {
  return {
    root: {
      kind: 'frame' as const,
      name: 'Root',
      rect: { x: 0, y: 0, width: 100, height: 100 },
      children: Array.from({ length: childCount }, (_, index) => ({
        kind: 'rect' as const,
        name: `Rect ${index}`,
        rect: { x: 0, y: 0, width: 1, height: 1 },
      })),
    },
    assets: [],
  }
}

function deepLayerTree(depth: number) {
  let node: Record<string, unknown> = {
    kind: 'rect', name: 'Leaf', rect: { x: 0, y: 0, width: 1, height: 1 },
  }
  for (let index = 1; index < depth; index += 1) {
    node = {
      kind: 'frame', name: `Frame ${index}`, rect: { x: 0, y: 0, width: 1, height: 1 }, children: [node],
    }
  }
  return { root: node, assets: [] }
}
